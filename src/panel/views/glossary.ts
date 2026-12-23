import type { GlossaryCandidate } from '../../protocol'
import { button, confirmButton, copyButton, copyText, errorMessage, h, notice } from '../dom'
import {
  createEntry,
  findSimilar,
  sortEntries,
  toJson,
  toMarkdown,
  type GlossaryEntry,
  type GlossarySort
} from '../glossary-entries'
import { glossary } from '../storage'
import type { View } from './view'

/** Add and inline edit share this form. */
function entryForm(
  initial: GlossaryCandidate,
  onSave: (value: GlossaryCandidate) => Promise<void>,
  onCancel: () => void
): HTMLElement {
  const input = (label: string, value: string, required: boolean): HTMLInputElement =>
    h('input', { type: 'text', value, placeholder: label, required, aria: { label } })
  const source = input('Original phrase (English or Portuguese)', initial.source, true)
  const target = input('Better English', initial.target, true)
  const note = input('Note (optional)', initial.note, false)
  const form = h(
    'form',
    {
      className: 'section',
      onsubmit: (event: SubmitEvent) => {
        event.preventDefault()
        void onSave({ source: source.value.trim(), target: target.value.trim(), note: note.value.trim() })
      },
      onkeydown: (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          onCancel()
        }
      }
    },
    source,
    target,
    note,
    h('div', { className: 'row' }, h('button', { type: 'submit', className: 'button small primary' }, 'Save'), button('Cancel', onCancel, 'small'))
  )
  // Spaces alone satisfy `required`, so they are refused here.
  for (const field of [source, target]) {
    field.pattern = '.*\\S.*'
    field.title = 'Fill this in'
  }
  queueMicrotask(() => source.focus())
  return form
}

export function glossaryView(): View {
  let entries: GlossaryEntry[] = []
  const search = h('input', {
    type: 'search',
    placeholder: 'Search terms',
    oninput: () => renderList(),
    aria: { label: 'Search the glossary' }
  })
  const sort = h(
    'select',
    { onchange: () => renderList(), aria: { label: 'Sort by' } },
    h('option', { value: 'frequent' }, 'Most frequent'),
    h('option', { value: 'recent' }, 'Most recent')
  )
  const list = h('ul', { className: 'items' })
  const message = h('div', { aria: { live: 'polite' } })
  const adding = h('div')
  const addButton = button('Add entry', () => {
    adding.replaceChildren(
      entryForm(
        { source: '', target: '', note: '' },
        async (value) => {
          const existing = findSimilar(entries, value)
          const saved = await save(existing ? { ...existing, ...value, pinned: true } : createEntry(value, true, Date.now()))
          if (saved) {
            adding.replaceChildren()
          }
        },
        () => adding.replaceChildren()
      )
    )
  }, 'small')
  const clear = confirmButton('Clear glossary', async () => {
    await glossary.clear()
    await load()
  })
  const tools = h(
    'div',
    { className: 'row' },
    button('Export Markdown', () => void exportAs('md'), 'small'),
    button('Export JSON', () => void exportAs('json'), 'small'),
    clear
  )
  const exportStatus = h('p', { className: 'muted', aria: { live: 'polite' } })

  const sorted = (): GlossaryEntry[] => sortEntries(entries, sort.value as GlossarySort)

  async function exportAs(format: 'md' | 'json'): Promise<void> {
    const data = format === 'md' ? toMarkdown(sorted()) : toJson(sorted())
    if (!orca.files) {
      exportStatus.textContent = copyText(data) ? 'Copied to the clipboard.' : 'The glossary could not be exported.'
      return
    }
    try {
      const { status } = await orca.files.saveAs({
        suggestedName: `prompt-coach-glossary.${format}`,
        mimeType: format === 'md' ? 'text/markdown' : 'application/json',
        data
      })
      exportStatus.textContent = status === 'saved' ? 'Glossary exported.' : ''
    } catch (error) {
      exportStatus.textContent = `The glossary could not be exported: ${errorMessage(error)}`
    }
  }

  async function save(entry: GlossaryEntry): Promise<boolean> {
    try {
      await glossary.put(entry)
      await load()
      return true
    } catch (error) {
      message.replaceChildren(notice('error', 'The entry was not saved', h('p', {}, errorMessage(error))))
      return false
    }
  }

  function item(entry: GlossaryEntry): HTMLElement {
    const row = h('li')
    const edit = (): void =>
      row.replaceChildren(
        entryForm(entry, async (value) => void (await save({ ...entry, ...value })), () => row.replaceChildren(...content))
      )
    const content = [
      h('div', {}, h('span', { className: 'before' }, entry.source), ' → ', h('span', { className: 'after' }, entry.target)),
      ...(entry.note ? [h('span', { className: 'muted' }, entry.note)] : []),
      h(
        'div',
        { className: 'row' },
        h('span', { className: 'badge' }, entry.count === 1 ? 'Seen once' : `Seen ${entry.count} times`),
        entry.pinned && h('span', { className: 'badge' }, 'Pinned'),
        copyButton(() => entry.target, 'Copy'),
        button('Edit', edit, 'small'),
        button(
          'Delete',
          async () => {
            await glossary.delete(entry.id)
            await load()
          },
          'small'
        )
      )
    ]
    row.append(...content)
    return row
  }

  function renderList(): void {
    const query = search.value.trim().toLowerCase()
    const shown = sorted().filter(({ source, target, note }) =>
      `${source}\n${target}\n${note}`.toLowerCase().includes(query)
    )
    search.hidden = sort.hidden = tools.hidden = entries.length === 0
    list.hidden = shown.length === 0
    const empty = entries.length === 0 ? 'Phrases from your reviews are added here.' : 'No term matches.'
    message.replaceChildren(...(shown.length === 0 ? [h('p', { className: 'muted' }, empty)] : []))
    list.replaceChildren(...shown.map(item))
  }

  async function load(): Promise<void> {
    try {
      entries = await glossary.list()
      renderList()
    } catch (error) {
      message.replaceChildren(notice('error', 'The glossary could not be read', h('p', {}, errorMessage(error))))
    }
  }

  return {
    element: h(
      'div',
      { className: 'view' },
      h('div', { className: 'section' }, search, sort),
      h('div', { className: 'section' }, h('div', { className: 'row' }, addButton), adding),
      message,
      list,
      h('div', { className: 'section' }, tools, exportStatus)
    ),
    onShow: () => {
      exportStatus.textContent = ''
      void load()
    }
  }
}
