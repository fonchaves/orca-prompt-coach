import { PROVIDER_LABELS } from '../../protocol'
import { button, confirmButton, copyButton, errorMessage, h, notice } from '../dom'
import { history, HISTORY_CAP, type HistoryEntry } from '../storage'
import { ambiguityCard, tokenWarning } from './review-result'
import type { View } from './view'

export function historyView(onLoadDraft: (draft: string) => void): View {
  let entries: HistoryEntry[] = []
  const dates = new Intl.DateTimeFormat(orca.locale, { dateStyle: 'medium', timeStyle: 'short' })
  const search = h('input', {
    type: 'search',
    placeholder: 'Search past prompts',
    oninput: () => renderList(),
    aria: { label: 'Search history' }
  })
  const message = h('div')
  const list = h('ul', { className: 'items' })
  const clear = confirmButton('Clear history', async () => {
    await history.clear()
    await load()
  })
  const footer = h('div', { className: 'row between' }, h('span', { className: 'muted' }, `Keeps the last ${HISTORY_CAP} reviews.`), clear)

  function renderList(): void {
    const query = search.value.trim().toLowerCase()
    const shown = entries.filter(({ draft, result }) =>
      `${draft}\n${result.review.improvedPrompt}`.toLowerCase().includes(query)
    )
    search.hidden = footer.hidden = entries.length === 0
    list.hidden = shown.length === 0
    const empty = entries.length === 0 ? 'Your reviews will be listed here.' : 'No review matches.'
    message.replaceChildren(...(shown.length === 0 ? [h('p', { className: 'muted' }, empty)] : []))
    list.replaceChildren(...shown.map(item))
  }

  /** Built when first opened: 200 full reviews at once would be slow to draw. */
  function details({ draft, result: { review, tokenCheck } }: HistoryEntry): HTMLElement {
    const text = (title: string, value: string): HTMLElement =>
      h('div', { className: 'section' }, h('h2', {}, title), h('pre', { className: 'prompt', tabIndex: 0 }, value))
    return h(
      'div',
      { className: 'stack' },
      text('Draft', draft),
      text('Improved prompt', review.improvedPrompt),
      ambiguityCard(review.ambiguities),
      tokenWarning(tokenCheck),
      review.tips.length > 0 &&
        h(
          'div',
          { className: 'section' },
          h('h2', {}, 'English tips'),
          h(
            'ul',
            { className: 'items' },
            ...review.tips.map(({ original, improved, reason }) =>
              h(
                'li',
                {},
                h('div', {}, h('span', { className: 'before' }, original), ' → ', h('span', { className: 'after' }, improved)),
                h('span', { className: 'muted' }, reason)
              )
            )
          )
        )
    )
  }

  function item(entry: HistoryEntry): HTMLElement {
    const { review, meta, tokenCheck } = entry.result
    const body = h('div', { hidden: true })
    const toggle = h(
      'button',
      {
        type: 'button',
        className: 'disclosure',
        onclick: () => {
          if (body.childElementCount === 0) {
            body.append(details(entry))
          }
          body.hidden = !body.hidden
          toggle.setAttribute('aria-expanded', String(!body.hidden))
          toggle.title = body.hidden ? 'Show details' : 'Hide details'
        },
        title: 'Show details',
        aria: { expanded: 'false' }
      },
      h('span', {}, review.improvedPrompt)
    )
    return h(
      'li',
      {},
      toggle,
      h(
        'div',
        { className: 'row muted' },
        `${dates.format(entry.createdAt)} · ${PROVIDER_LABELS[meta.provider]}`,
        review.ambiguities.length > 0 && h('span', { className: 'badge warning' }, 'Ambiguous'),
        tokenCheck.missing.length > 0 && h('span', { className: 'badge warning' }, 'Tokens changed')
      ),
      body,
      h(
        'div',
        { className: 'row' },
        button('Load into draft', () => onLoadDraft(entry.draft), 'small'),
        copyButton(() => review.improvedPrompt, 'Copy improved'),
        button(
          'Delete',
          async () => {
            await history.delete(entry.id)
            await load()
          },
          'small'
        )
      )
    )
  }

  async function load(): Promise<void> {
    try {
      entries = await history.list()
      renderList()
    } catch (error) {
      message.replaceChildren(notice('error', 'History could not be read', h('p', {}, errorMessage(error))))
    }
  }

  return {
    element: h('div', { className: 'view' }, search, message, list, footer),
    onShow: () => void load()
  }
}
