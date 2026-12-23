// The panel <-> worker contract. Both sides import it, so requests are typed end to end.

/** Agent CLIs run on the person's own sign-in or subscription. */
export const CLI_PROVIDER_IDS = ['claude-cli', 'codex-cli', 'antigravity-cli', 'copilot-cli'] as const
export type CliProviderId = (typeof CLI_PROVIDER_IDS)[number]

/** HTTP APIs billed to a key; `openai-compatible` also covers local servers that need none. */
export const API_PROVIDER_IDS = ['anthropic-api', 'gemini-api', 'openai-compatible'] as const
export type ApiProviderId = (typeof API_PROVIDER_IDS)[number]

export const PROVIDER_IDS = [...CLI_PROVIDER_IDS, ...API_PROVIDER_IDS] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  'claude-cli': 'Claude CLI',
  'codex-cli': 'Codex CLI',
  'antigravity-cli': 'Antigravity CLI',
  'copilot-cli': 'GitHub Copilot CLI',
  'anthropic-api': 'Anthropic API',
  'gemini-api': 'Gemini API',
  'openai-compatible': 'OpenAI-compatible API'
}

/** The ids Orca uses for the same agents in `orca agent installed` and `orca agent models`. */
export const ORCA_AGENT_IDS: Record<CliProviderId, string> = {
  'claude-cli': 'claude',
  'codex-cli': 'codex',
  'antigravity-cli': 'antigravity',
  'copilot-cli': 'copilot'
}

export const TIP_CATEGORIES = ['vocabulary', 'grammar', 'clarity', 'phrasing'] as const
export type TipCategory = (typeof TIP_CATEGORIES)[number]

export type Ambiguity = { snippet: string; issue: string; suggestion: string }
export type Tip = { original: string; improved: string; reason: string; category: TipCategory }
export type GlossaryCandidate = { source: string; target: string; note: string }

export type Review = {
  improvedPrompt: string
  ambiguities: Ambiguity[]
  tips: Tip[]
  glossaryCandidates: GlossaryCandidate[]
}

export type TokenKind = 'code-block' | 'code' | 'mention' | 'url' | 'path' | 'flag' | 'identifier'
export type ProtectedToken = { kind: TokenKind; text: string }
/** `missing` holds the draft's tokens that `improvedPrompt` dropped or changed. */
export type TokenCheck = { checked: number; missing: ProtectedToken[] }

export type ErrorCode =
  | 'cancelled'
  | 'timeout'
  | 'not_configured'
  | 'cli_missing'
  | 'cli_outdated'
  | 'unauthenticated'
  | 'rate_limited'
  | 'network'
  | 'refused'
  | 'bad_response'
  | 'provider_error'

export type Failure = { code: ErrorCode; message: string }
export type FailedAttempt = Failure & { provider: ProviderId }

export type ReviewMeta = {
  provider: ProviderId
  model: string
  fallbackUsed: boolean
  durationMs: number
  /** Providers that failed before the one that answered. */
  failedAttempts: FailedAttempt[]
  /** Workspace name sent as context, or null when none was attached. */
  workspace: string | null
}

export type ReviewSuccess = { ok: true; review: Review; meta: ReviewMeta; tokenCheck: TokenCheck }
export type ReviewFailure = { ok: false; error: Failure; attempts: FailedAttempt[] }
export type ReviewResult = ReviewSuccess | ReviewFailure

export type Settings = {
  primary: ProviderId
  fallbackEnabled: boolean
  fallback: ProviderId
  models: Record<ProviderId, string>
  /** Command name or full path of each CLI. */
  commands: Record<CliProviderId, string>
  /** Base URL of the OpenAI-compatible API, without `/chat/completions`. */
  openaiBaseUrl: string
  attachWorkspaceContext: boolean
  timeoutSeconds: number
}

/** What the panel may see: whether a key is stored, never the key. */
export type SettingsView = {
  settings: Settings
  storedKeys: ApiProviderId[]
  /** False when the OS offers no key store, where Orca refuses to save secrets. */
  canStoreKeys: boolean
}

/** A key left out stays as it is; `null` deletes it. */
export type SaveSettingsInput = {
  settings: Settings
  keys?: Partial<Record<ApiProviderId, string | null>>
}

export type ModelOption = { id: string; label: string }
/** `error` says why the list is empty; a model id can still be typed. */
export type ModelList = { models: ModelOption[]; error: string | null }

export type WorkspaceContext = {
  name: string
  branch: string | null
  project: string | null
  stack: string[]
  /** Files with uncommitted changes: Orca has no API for the files open in the editor. */
  activeFiles: string[]
}

export type ConnectionResult =
  | { ok: true; provider: ProviderId; model: string; durationMs: number }
  | { ok: false; provider: ProviderId; error: Failure }

export const DEFAULT_SETTINGS: Settings = {
  primary: 'claude-cli',
  fallbackEnabled: true,
  fallback: 'gemini-api',
  models: {
    'claude-cli': 'claude-haiku-5-5',
    'codex-cli': 'gpt-6-luna',
    'antigravity-cli': 'gemini-helium',
    'copilot-cli': 'auto',
    'anthropic-api': 'claude-haiku-5-5',
    'gemini-api': 'gemini-3.8-flash',
    'openai-compatible': ''
  },
  commands: {
    'claude-cli': 'claude',
    'codex-cli': 'codex',
    'antigravity-cli': 'agy',
    'copilot-cli': 'copilot'
  },
  openaiBaseUrl: 'https://api.openai.com/v1',
  attachWorkspaceContext: true,
  timeoutSeconds: 30
}

/** Two attempts plus overhead must fit in the 120 s Orca allows one panel request. */
export const TIMEOUT_SECONDS = { min: 5, max: 55 } as const
export const REQUEST_TIMEOUT_MS = 120_000
/** Orca caps a request's JSON input at 64 KiB; this leaves room for the envelope. */
export const MAX_DRAFT_BYTES = 60_000

declare module 'orca' {
  interface PluginRequests {
    reviewPrompt: { input: { text: string; requestId?: string }; output: ReviewResult }
    /** Stops the review with this id, on top of the request's own AbortSignal. */
    cancelReview: { input: { requestId: string }; output: { cancelled: boolean } }
    /** `copied` is false where the worker cannot reach the clipboard. */
    copyToClipboard: { input: { text: string }; output: { copied: boolean } }
    getSettings: { output: SettingsView }
    saveSettings: { input: SaveSettingsInput; output: SettingsView }
    testConnection: { input: { provider: ProviderId }; output: ConnectionResult }
    /** From Orca for the CLIs, from the provider itself for the APIs. */
    listModels: { input: { provider: ProviderId }; output: ModelList }
    /** CLI providers Orca found on this computer, or null when Orca could not say. */
    getInstalledClis: { output: { installed: CliProviderId[] | null } }
    getWorkspaceContext: { output: { context: WorkspaceContext | null } }
  }
}
