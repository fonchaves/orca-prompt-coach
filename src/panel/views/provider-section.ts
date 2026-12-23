import {
  API_PROVIDER_IDS,
  CLI_PROVIDER_IDS,
  PROVIDER_LABELS,
  REQUEST_TIMEOUT_MS,
  type ApiProviderId,
  type CliProviderId,
  type ProviderId,
  type SettingsView as SettingsData
} from '../../protocol'
import { button, confirmButton, errorMessage, field, h, notice, textInput } from '../dom'
import { modelPicker } from './model-picker'

/** Only what a person cannot guess from the provider's name. */
const NOTES: Partial<Record<ProviderId, string>> = {
  'antigravity-cli': 'Antigravity keeps each review in its own history.',
  'openai-compatible': 'OpenAI, OpenRouter, Groq, or a local server such as Ollama, which needs no key.'
}

const BASE_URLS = [
  'https://api.openai.com/v1',
  'https://openrouter.ai/api/v1',
  'https://api.groq.com/openai/v1',
  'http://localhost:11434/v1',
  'http://localhost:1234/v1'
]

const isCli = (id: ProviderId): id is CliProviderId => (CLI_PROVIDER_IDS as readonly string[]).includes(id)
const isApi = (id: ProviderId): id is ApiProviderId => (API_PROVIDER_IDS as readonly string[]).includes(id)

export type ProviderSection = {
  element: HTMLElement
  /** Shown under Advanced; null for an API. */
  commandField: HTMLElement | null
  model(): string
  command(): string
  baseUrl(): string
  /** The typed key, or undefined to keep the stored one. */
  key(): string | undefined
  /** Call when the section is put on screen: loads its models the first time. */
  shown(): void
  setMissing(missing: boolean): void
  /** Shows what the worker kept, and drops a typed key from the page. */
  sync(data: SettingsData): void
}

type Actions = {
  /** Saves the whole form; rejects when that fails. */
  save(): Promise<unknown>
  removeKey(provider: ApiProviderId): Promise<unknown>
}

export function providerSection(id: ProviderId, data: SettingsData, { save, removeKey }: Actions): ProviderSection {
  const label = PROVIDER_LABELS[id]
  const model = modelPicker(id, label, data.settings.models[id])
  const command = textInput(isCli(id) ? data.settings.commands[id] : '')
  const baseUrl = textInput(data.settings.openaiBaseUrl)
  const key = h('input', { type: 'password', autocomplete: 'off', disabled: !data.canStoreKeys })
  const missing = h('p', { className: 'muted', hidden: true }, `${label} was not found on this computer. Install it, or set its path under Advanced.`)
  const outcome = h('div', { aria: { live: 'polite' } })
  const remove = confirmButton('Remove key', () => (isApi(id) ? removeKey(id) : undefined))
  let modelsLoaded = false
  let listedUrl = data.settings.openaiBaseUrl

  const showKeyState = ({ storedKeys }: SettingsData): void => {
    const stored = isApi(id) && storedKeys.includes(id)
    key.placeholder = stored ? 'Saved. Leave empty to keep it.' : 'Not set'
    remove.hidden = !stored
  }
  showKeyState(data)

  const test = button(
    'Test connection',
    async () => {
      test.disabled = true
      outcome.replaceChildren(h('span', { className: 'muted' }, 'Saving and testing…'))
      try {
        await save()
        const result = await orca.plugin.request('testConnection', { provider: id }, { timeoutMs: REQUEST_TIMEOUT_MS })
        outcome.replaceChildren(
          result.ok
            ? h('span', { className: 'muted' }, `Connected: ${result.model} answered in ${(result.durationMs / 1_000).toFixed(1)} s.`)
            : notice('error', 'Connection failed', h('p', {}, result.error.message))
        )
      } catch (error) {
        outcome.replaceChildren(notice('error', 'Connection failed', h('p', {}, errorMessage(error))))
      } finally {
        test.disabled = false
      }
    },
    'small'
  )
  test.setAttribute('aria-label', `Test connection to ${label}`)
  baseUrl.setAttribute('list', 'base-urls')

  return {
    element: h(
      'div',
      { className: 'stack' },
      NOTES[id] && h('p', { className: 'muted' }, NOTES[id]),
      missing,
      id === 'openai-compatible' && field('Base URL', baseUrl),
      id === 'openai-compatible' && h('datalist', { id: 'base-urls' }, ...BASE_URLS.map((value) => h('option', { value }))),
      isApi(id) && field('API key', key),
      model.element,
      h('div', { className: 'section' }, h('div', { className: 'row' }, test, remove), outcome)
    ),
    commandField: isCli(id) ? field(`${label} command or full path`, command) : null,
    model: model.value,
    command: () => command.value,
    baseUrl: () => baseUrl.value,
    key: () => key.value.trim() || undefined,
    shown() {
      if (!modelsLoaded) {
        modelsLoaded = true
        void model.load()
      }
    },
    setMissing(value) {
      missing.hidden = !value
    },
    sync(saved) {
      // An API lists its models only with a saved key and address, so a new one asks again.
      if (key.value.trim() || (id === 'openai-compatible' && baseUrl.value !== listedUrl)) {
        listedUrl = baseUrl.value
        modelsLoaded = false
      }
      model.set(saved.settings.models[id])
      command.value = isCli(id) ? saved.settings.commands[id] : ''
      baseUrl.value = saved.settings.openaiBaseUrl
      key.value = ''
      showKeyState(saved)
    }
  }
}
