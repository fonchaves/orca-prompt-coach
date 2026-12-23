import { randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { PROVIDER_IDS } from '../protocol'
import { writeClipboard } from './clipboard'
import { installedClis, listModels } from './models'
import { reviewDraft, testProvider } from './review-service'
import { SettingsStore } from './settings'
import { readWorkspaceContext } from './workspace-context'

/** Below Orca's 2 s limit for `deactivate`, and above the CLI's kill grace period. */
const SHUTDOWN_LIMIT_MS = 1_800

type Runtime = {
  store: SettingsStore
  shutdown: AbortController
  running: Set<Promise<unknown>>
}
let runtime: Runtime | null = null

function invalidParams(message: string): Error {
  return Object.assign(new Error(message), { code: 'invalid_params' })
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const store = new SettingsStore(orca)
  const shutdown = new AbortController()
  const running = new Set<Promise<unknown>>()
  const reviews = new Map<string, AbortController>()
  runtime = { store, shutdown, running }

  /** Lets `deactivate` wait for work in flight, such as a child process being killed. */
  const track = <T>(work: Promise<T>): Promise<T> => {
    const settled = work.then(
      () => {},
      () => {}
    )
    running.add(settled)
    void settled.then(() => running.delete(settled))
    return work
  }

  orca.panels.handle('reviewPrompt', async (input, { signal }) => {
    if (typeof input?.text !== 'string') {
      throw invalidParams('reviewPrompt needs a text.')
    }
    const { text, requestId = randomUUID() } = input
    const cancel = new AbortController()
    reviews.set(requestId, cancel)
    try {
      const stop = AbortSignal.any([signal, cancel.signal, shutdown.signal])
      return await track(reviewDraft(orca, store, text, stop))
    } finally {
      reviews.delete(requestId)
    }
  })

  orca.panels.handle('cancelReview', (input) => {
    const review = reviews.get(input?.requestId)
    review?.abort()
    return { cancelled: review !== undefined }
  })

  orca.panels.handle('copyToClipboard', async (input) => {
    if (typeof input?.text !== 'string') {
      throw invalidParams('copyToClipboard needs a text.')
    }
    return { copied: await track(writeClipboard(input.text)) }
  })

  orca.panels.handle('getSettings', () => store.view())

  orca.panels.handle('saveSettings', (input) => track(store.save(input)))

  orca.panels.handle('testConnection', (input, { signal }) => {
    if (!PROVIDER_IDS.includes(input?.provider)) {
      throw invalidParams('testConnection needs a known provider.')
    }
    return track(testProvider(store, input.provider, AbortSignal.any([signal, shutdown.signal])))
  })

  orca.panels.handle('listModels', (input, { signal }) => {
    if (!PROVIDER_IDS.includes(input?.provider)) {
      throw invalidParams('listModels needs a known provider.')
    }
    return track(listModels(store, input.provider, AbortSignal.any([signal, shutdown.signal])))
  })

  orca.panels.handle('getInstalledClis', async (_input, { signal }) => ({
    installed: await track(installedClis(AbortSignal.any([signal, shutdown.signal])))
  }))

  orca.panels.handle('getWorkspaceContext', async (_input, { signal }) => {
    const { attachWorkspaceContext } = await store.load()
    return { context: attachWorkspaceContext ? await readWorkspaceContext(orca, signal) : null }
  })
}

/** Runs even after Orca crashed, when every host call rejects with `unavailable`: nothing here throws. */
export async function deactivate(): Promise<void> {
  const current = runtime
  runtime = null
  if (!current) {
    return
  }
  current.shutdown.abort()
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, SHUTDOWN_LIMIT_MS)
  })
  await Promise.race([Promise.all([current.store.flush(), ...current.running]), limit])
  clearTimeout(timer)
}
