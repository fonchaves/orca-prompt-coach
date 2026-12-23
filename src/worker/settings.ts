import type { OrcaWorkerApi } from 'orca/worker'
import {
  API_PROVIDER_IDS,
  CLI_PROVIDER_IDS,
  DEFAULT_SETTINGS,
  PROVIDER_IDS,
  TIMEOUT_SECONDS,
  type ApiProviderId,
  type ProviderId,
  type SaveSettingsInput,
  type Settings,
  type SettingsView
} from '../protocol'

const SETTINGS_KEY = 'settings'
const SECRET_NAMES: Record<ApiProviderId, string> = {
  'anthropic-api': 'anthropicApiKey',
  'gemini-api': 'geminiApiKey',
  'openai-compatible': 'openaiApiKey'
}

export type ApiKeys = Record<ApiProviderId, string | null>

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** A leading dash would reach a CLI as an option. */
function cleanText(value: unknown, fallback: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed && trimmed.length <= 500 && !trimmed.startsWith('-') ? trimmed : fallback
}

function cleanTexts<K extends string>(ids: readonly K[], value: unknown, defaults: Record<K, string>): Record<K, string> {
  const input = record(value)
  return Object.fromEntries(ids.map((id) => [id, cleanText(input[id], defaults[id])])) as Record<K, string>
}

/** Rebuilds settings field by field, so stored or posted junk falls back to a default. */
export function normalizeSettings(value: unknown): Settings {
  const input = record(value)
  const provider = (key: 'primary' | 'fallback'): ProviderId =>
    PROVIDER_IDS.find((id) => id === input[key]) ?? DEFAULT_SETTINGS[key]
  const flag = (key: 'fallbackEnabled' | 'attachWorkspaceContext'): boolean =>
    typeof input[key] === 'boolean' ? input[key] : DEFAULT_SETTINGS[key]
  const seconds = Number(input.timeoutSeconds)
  return {
    primary: provider('primary'),
    fallbackEnabled: flag('fallbackEnabled'),
    fallback: provider('fallback'),
    models: cleanTexts(PROVIDER_IDS, input.models, DEFAULT_SETTINGS.models),
    commands: cleanTexts(CLI_PROVIDER_IDS, input.commands, DEFAULT_SETTINGS.commands),
    openaiBaseUrl: cleanText(input.openaiBaseUrl, DEFAULT_SETTINGS.openaiBaseUrl),
    attachWorkspaceContext: flag('attachWorkspaceContext'),
    timeoutSeconds: seconds > 0
      ? Math.min(TIMEOUT_SECONDS.max, Math.max(TIMEOUT_SECONDS.min, Math.round(seconds)))
      : DEFAULT_SETTINGS.timeoutSeconds
  }
}

export class SettingsStore {
  private readonly orca: OrcaWorkerApi
  private writes: Promise<unknown> = Promise.resolve()

  constructor(orca: OrcaWorkerApi) {
    this.orca = orca
  }

  async load(): Promise<Settings> {
    return normalizeSettings(await this.orca.storage.get(SETTINGS_KEY))
  }

  async keys(): Promise<ApiKeys> {
    const entries = await Promise.all(
      API_PROVIDER_IDS.map(async (id) => [id, await this.orca.secrets.get(SECRET_NAMES[id])] as const)
    )
    return Object.fromEntries(entries) as ApiKeys
  }

  async view(): Promise<SettingsView> {
    const [settings, keys, canStoreKeys] = await Promise.all([
      this.load(),
      this.keys(),
      this.canStoreKeys()
    ])
    return {
      settings,
      storedKeys: API_PROVIDER_IDS.filter((id) => keys[id]),
      canStoreKeys
    }
  }

  /** Saves run one at a time, so two quick saves cannot interleave. */
  save(input: SaveSettingsInput): Promise<SettingsView> {
    const write = this.writes.then(async () => {
      for (const id of API_PROVIDER_IDS) {
        await this.saveKey(SECRET_NAMES[id], input?.keys?.[id])
      }
      await this.orca.storage.set(SETTINGS_KEY, normalizeSettings(input?.settings))
      return this.view()
    })
    this.writes = write.catch(() => {})
    return write
  }

  /** Resolves when no save is in flight; never rejects. */
  async flush(): Promise<void> {
    await this.writes
  }

  private async saveKey(name: string, value: string | null | undefined): Promise<void> {
    if (value === null) {
      await this.orca.secrets.delete(name)
    } else if (typeof value === 'string' && value.trim()) {
      await this.orca.secrets.set(name, value.trim())
    }
  }

  private async canStoreKeys(): Promise<boolean> {
    if (!this.orca.host.has('secrets.protection')) {
      return true
    }
    try {
      return (await this.orca.host.call('secrets.protection', {})).status !== 'unavailable'
    } catch {
      return true
    }
  }
}
