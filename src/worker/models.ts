// Which CLIs and models can be picked: Orca already knows for the agents, the APIs list their own.
import {
  CLI_PROVIDER_IDS,
  ORCA_AGENT_IDS,
  type CliProviderId,
  type ModelList,
  type ModelOption,
  type ProviderId
} from '../protocol'
import { ProviderError, redact, toFailure } from './errors'
import { ANTHROPIC_BASE_URL, anthropicHeaders } from './providers/anthropic-api'
import { GEMINI_MODELS_URL } from './providers/gemini-api'
import { requestJson } from './providers/http'
import { baseUrlProblem, bearer, endpoint } from './providers/openai-compatible'
import { run } from './providers/process'
import type { SettingsStore } from './settings'

/** The first listing can be slow: Orca may have to ask the agent. */
const LIST_TIMEOUT_MS = 30_000

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((row) => typeof row === 'object' && row !== null) : []

function toOptions(list: Row[], idKey: string, labelKey: string): ModelOption[] {
  return list.flatMap((row) => {
    const id = row[idKey]
    const label = row[labelKey]
    return typeof id === 'string' && id ? [{ id, label: typeof label === 'string' && label ? label : id }] : []
  })
}

/** Linux calls it `orca-ide`: there, `orca` is the GNOME screen reader. */
const ORCA_COMMAND = process.platform === 'linux' ? 'orca-ide' : 'orca'

async function askOrca(args: string[], signal: AbortSignal): Promise<Row> {
  const { stdout } = await run(ORCA_COMMAND, [...args, '--json'], '', signal)
  const reply = JSON.parse(stdout) as { ok?: unknown; result?: Row }
  if (reply.ok !== true || !reply.result) {
    throw new Error('Orca did not answer.')
  }
  return reply.result
}

export async function installedClis(signal: AbortSignal): Promise<CliProviderId[] | null> {
  try {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(LIST_TIMEOUT_MS)])
    const { agents } = await askOrca(['agent', 'installed'], limit)
    const found = new Set(rows(agents).map((agent) => agent.id))
    return CLI_PROVIDER_IDS.filter((id) => found.has(ORCA_AGENT_IDS[id]))
  } catch {
    return null
  }
}

async function fetchModels(store: SettingsStore, provider: ProviderId, signal: AbortSignal): Promise<ModelOption[]> {
  const needKey = (key: string | null): string => {
    if (!key) {
      throw new ProviderError('not_configured', 'Save an API key to list the models.')
    }
    return key
  }
  switch (provider) {
    case 'anthropic-api': {
      const headers = anthropicHeaders(needKey((await store.keys())[provider]))
      const { data } = (await requestJson('Anthropic API', `${ANTHROPIC_BASE_URL}/models?limit=100`, headers, undefined, signal)) as Row
      return toOptions(rows(data), 'id', 'display_name')
    }
    case 'gemini-api': {
      const headers = { 'x-goog-api-key': needKey((await store.keys())[provider]) }
      const { models } = (await requestJson('Gemini API', `${GEMINI_MODELS_URL}?pageSize=200`, headers, undefined, signal)) as Row
      const usable = rows(models).filter((row) => {
        const methods = row.supportedGenerationMethods
        return Array.isArray(methods) && methods.includes('generateContent')
      })
      return toOptions(usable, 'name', 'displayName').map(({ id, label }) => ({ id: id.replace(/^models\//, ''), label }))
    }
    case 'openai-compatible': {
      const [{ openaiBaseUrl }, keys] = await Promise.all([store.load(), store.keys()])
      const key = keys[provider]
      const problem = baseUrlProblem(openaiBaseUrl, key)
      if (problem) {
        throw new ProviderError('not_configured', problem)
      }
      // A server on this computer or network may need no key; a hosted one would only refuse.
      if (openaiBaseUrl.startsWith('https:')) {
        needKey(key)
      }
      const { data } = (await requestJson('The API', endpoint(openaiBaseUrl, 'models'), bearer(key), undefined, signal)) as Row
      return toOptions(rows(data), 'id', 'id').sort((a, b) => a.id.localeCompare(b.id))
    }
    default: {
      const { models } = await askOrca(['agent', 'models', '--agent', ORCA_AGENT_IDS[provider]], signal)
      return toOptions(rows(models), 'id', 'label')
    }
  }
}

export async function listModels(store: SettingsStore, provider: ProviderId, signal: AbortSignal): Promise<ModelList> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(LIST_TIMEOUT_MS)])
  try {
    const models = await fetchModels(store, provider, limit)
    return { models, error: models.length > 0 ? null : 'No model list is available. Type a model id.' }
  } catch (error) {
    const known = error instanceof ProviderError
    const message = known ? toFailure(error).message : 'The model list could not be read. Type a model id.'
    return { models: [], error: redact(message, Object.values(await store.keys())) }
  }
}
