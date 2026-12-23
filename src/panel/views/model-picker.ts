import type { ModelList, ProviderId } from '../../protocol'
import { errorMessage, h } from '../dom'

const OTHER = ' other'

export type ModelPicker = {
  element: HTMLElement
  value(): string
  set(model: string): void
  /** Asks the worker for the provider's models; the choice stays as it is. */
  load(): Promise<void>
}

/** A list of the provider's models, with a text field for ids the list does not have. */
export function modelPicker(provider: ProviderId, label: string, initial: string): ModelPicker {
  const select = h('select', { aria: { label: `${label} model` } })
  const input = h('input', {
    type: 'text',
    value: initial,
    spellcheck: false,
    autocomplete: 'off',
    placeholder: 'Model id',
    aria: { label: `${label} model id` }
  })
  const hint = h('span', { className: 'muted', aria: { live: 'polite' } })
  let list: ModelList = { models: [], error: null }
  let latestLoad = 0

  function show(model: string): void {
    const listed = list.models.some(({ id }) => id === model)
    input.value = model
    select.hidden = list.models.length === 0
    select.replaceChildren(
      ...list.models.map(({ id, label: name }) => h('option', { value: id }, name === id ? id : `${name} (${id})`)),
      h('option', { value: OTHER }, 'Other model…')
    )
    select.value = listed ? model : OTHER
    input.hidden = listed
    hint.textContent = list.error ?? ''
    hint.hidden = !list.error
  }

  select.onchange = () => {
    const other = select.value === OTHER
    input.hidden = !other
    if (other) {
      input.focus()
      input.select()
    } else {
      input.value = select.value
    }
  }
  show(initial)

  return {
    element: h('div', { className: 'field' }, h('span', {}, 'Model'), select, input, hint),
    value: () => input.value,
    set: show,
    async load() {
      const load = ++latestLoad
      hint.hidden = false
      hint.textContent = 'Loading models…'
      let loaded: ModelList
      try {
        loaded = await orca.plugin.request('listModels', { provider }, { timeoutMs: 40_000 })
      } catch (error) {
        loaded = { models: [], error: errorMessage(error) }
      }
      // A slow answer for an old key or address must not replace the current one.
      if (load === latestLoad) {
        list = loaded
        show(input.value)
      }
    }
  }
}
