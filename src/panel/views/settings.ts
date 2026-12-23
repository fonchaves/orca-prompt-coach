import {
  API_PROVIDER_IDS,
  CLI_PROVIDER_IDS,
  PROVIDER_IDS,
  PROVIDER_LABELS,
  TIMEOUT_SECONDS,
  type ProviderId,
  type SaveSettingsInput,
  type SettingsView as SettingsData
} from '../../protocol'
import { button, errorMessage, field, h, helpTip, notice } from '../dom'
import { providerSection, type ProviderSection } from './provider-section'
import type { View } from './view'

const NO_FALLBACK = 'none'

function providerSelect(value: string, ...first: HTMLElement[]): HTMLSelectElement {
  const options = (ids: readonly ProviderId[]): HTMLElement[] =>
    ids.map((id) => h('option', { value: id }, PROVIDER_LABELS[id]))
  const select = h(
    'select',
    {},
    ...first,
    h('optgroup', { label: 'Your subscriptions' }, ...options(CLI_PROVIDER_IDS)),
    h('optgroup', { label: 'APIs' }, ...options(API_PROVIDER_IDS))
  )
  select.value = value
  return select
}

/** One value per id, with the ids checked by the compiler. */
const collect = <K extends string, V>(ids: readonly K[], read: (id: K) => V): Record<K, V> =>
  Object.fromEntries(ids.map((id) => [id, read(id)])) as Record<K, V>

export function settingsView(): View {
  const element = h('div', { className: 'view' })
  /** Unsaved edits survive switching tabs, so the form is built once and after each save. */
  let loaded = false

  function render(data: SettingsData): void {
    const { settings } = data
    const primary = providerSelect(settings.primary)
    const fallback = providerSelect(
      settings.fallbackEnabled && settings.fallback !== settings.primary ? settings.fallback : NO_FALLBACK,
      h('option', { value: NO_FALLBACK }, 'None')
    )
    const hints = h('input', { type: 'checkbox', checked: settings.attachWorkspaceContext })
    const timeout = h('input', {
      type: 'number',
      min: String(TIMEOUT_SECONDS.min),
      max: String(TIMEOUT_SECONDS.max),
      value: String(settings.timeoutSeconds)
    })
    const status = h('div', { aria: { live: 'polite' } })
    /** Only the chosen providers are on screen; the others keep their values. */
    const primarySlot = h('div')
    const fallbackSlot = h('div')
    const commands = h('div', { className: 'stack' })

    /** Only the keys that were typed: Orca refuses a request that holds an `undefined`. */
    const typedKeys = (): SaveSettingsInput['keys'] =>
      Object.fromEntries(API_PROVIDER_IDS.flatMap((id) => {
        const key = sections[id].key()
        return key ? [[id, key]] : []
      }))

    const save = async (keys: SaveSettingsInput['keys'] = {}): Promise<void> => {
      const saved = await orca.plugin.request('saveSettings', {
        settings: {
          primary: primary.value as ProviderId,
          fallbackEnabled: fallback.value !== NO_FALLBACK,
          fallback: fallback.value === NO_FALLBACK ? settings.fallback : (fallback.value as ProviderId),
          models: collect(PROVIDER_IDS, (id) => sections[id].model()),
          commands: collect(CLI_PROVIDER_IDS, (id) => sections[id].command()),
          openaiBaseUrl: sections['openai-compatible'].baseUrl(),
          attachWorkspaceContext: hints.checked,
          timeoutSeconds: Number(timeout.value)
        },
        keys: { ...typedKeys(), ...keys }
      })
      timeout.value = String(saved.settings.timeoutSeconds)
      for (const id of PROVIDER_IDS) {
        sections[id].sync(saved)
      }
      showChosen()
    }

    const saveAndReport = async (keys?: SaveSettingsInput['keys']): Promise<void> => {
      try {
        await save(keys)
        status.replaceChildren(h('span', { className: 'muted' }, 'Settings saved.'))
      } catch (error) {
        status.replaceChildren(notice('error', 'Settings were not saved', h('p', {}, errorMessage(error))))
      }
    }

    const sections: Record<ProviderId, ProviderSection> = collect(PROVIDER_IDS, (id) =>
      providerSection(id, data, { save: () => save(), removeKey: (provider) => saveAndReport({ [provider]: null }) })
    )

    function showChosen(): void {
      for (const option of fallback.options) {
        option.disabled = option.value === primary.value
      }
      if (fallback.value === primary.value) {
        fallback.value = NO_FALLBACK
      }
      const main = sections[primary.value as ProviderId]
      const second = fallback.value === NO_FALLBACK ? null : sections[fallback.value as ProviderId]
      const chosen = second ? [main, second] : [main]
      primarySlot.replaceChildren(main.element)
      fallbackSlot.replaceChildren(...(second ? [second.element] : []))
      fallbackSlot.hidden = !second
      commands.replaceChildren(...chosen.flatMap(({ commandField }) => commandField ?? []))
      commands.hidden = commands.childElementCount === 0
      for (const section of chosen) {
        section.shown()
      }
    }
    primary.onchange = fallback.onchange = showChosen
    showChosen()
    void orca.plugin.request('getInstalledClis', undefined, { timeoutMs: 40_000 }).then(
      ({ installed }) => {
        for (const id of installed ? CLI_PROVIDER_IDS : []) {
          sections[id].setMissing(!installed?.includes(id))
        }
      },
      () => {}
    )

    element.replaceChildren(
      h(
        'form',
        {
          className: 'stack',
          noValidate: true,
          onsubmit: (event: SubmitEvent) => {
            event.preventDefault()
            void saveAndReport()
          }
        },
        data.canStoreKeys
          ? null
          : notice('warning', 'API keys cannot be saved', h('p', {}, 'This computer offers no secure key store to Orca. Your subscriptions still work.')),
        h('fieldset', { aria: { label: 'Provider' } }, field('Provider', primary), primarySlot),
        h('fieldset', { aria: { label: 'Fallback' } }, field('Fallback, if the provider fails', fallback), fallbackSlot),
        h(
          'fieldset',
          { aria: { label: 'Options' } },
          h(
            'div',
            { className: 'with-help hint-option' },
            h('label', { className: 'check' }, hints, h('span', {}, 'Send project hints')),
            helpTip(
              'hints-option-help',
              'About project hints',
              h('p', {}, 'Workspace, project and branch names, detected stack, and names of changed files. They help the model leave project terms as they are.'),
              h('p', {}, 'File contents are never sent.')
            )
          ),
          h(
            'details',
            {},
            h('summary', {}, 'Advanced'),
            h('div', { className: 'stack' }, field(`Timeout per provider, ${TIMEOUT_SECONDS.min} to ${TIMEOUT_SECONDS.max} seconds`, timeout), commands)
          )
        ),
        h('div', { className: 'section' }, h('div', { className: 'row' }, h('button', { type: 'submit', className: 'button primary' }, 'Save settings')), status)
      )
    )
  }

  async function load(): Promise<void> {
    if (loaded) {
      return
    }
    try {
      render(await orca.plugin.request('getSettings'))
      loaded = true
    } catch (error) {
      element.replaceChildren(
        notice('error', 'Settings could not be loaded', h('p', {}, errorMessage(error)), button('Try again', () => void load(), 'small'))
      )
    }
  }

  return { element, onShow: () => void load() }
}
