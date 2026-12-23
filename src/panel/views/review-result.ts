import {
  PROVIDER_LABELS,
  type Ambiguity,
  type FailedAttempt,
  type GlossaryCandidate,
  type ReviewMeta,
  type ReviewSuccess,
  type TokenCheck
} from '../../protocol'
import { copyButton, h, notice } from '../dom'
import { pinButton } from './pin'

export function attemptList(attempts: FailedAttempt[]): HTMLElement {
  return h(
    'ul',
    {},
    ...attempts.map(({ provider, message }) => h('li', {}, `${PROVIDER_LABELS[provider]}: ${message}`))
  )
}

export function ambiguityCard(ambiguities: Ambiguity[]): HTMLElement | null {
  if (ambiguities.length === 0) {
    return null
  }
  return notice(
    'warning',
    ambiguities.length === 1 ? '1 technical ambiguity' : `${ambiguities.length} technical ambiguities`,
    h(
      'ul',
      { className: 'items' },
      ...ambiguities.map(({ snippet, issue, suggestion }) =>
        h(
          'li',
          {},
          snippet && h('span', { className: 'quote' }, `“${snippet}”`),
          h('span', {}, issue),
          suggestion && h('span', {}, h('b', {}, 'Try: '), suggestion)
        )
      )
    )
  )
}

export function tokenWarning({ missing }: TokenCheck): HTMLElement | null {
  if (missing.length === 0) {
    return null
  }
  return notice(
    'warning',
    'Missing or changed in the improved prompt',
    h('ul', {}, ...missing.map(({ text }) => h('li', {}, h('code', {}, text))))
  )
}

function metaLine(meta: ReviewMeta): HTMLElement {
  const model = meta.fallbackUsed ? `${meta.model} (Fallback)` : meta.model
  const context = meta.workspace ? `context: ${meta.workspace}` : 'no context'
  return h('p', { className: 'muted' }, [PROVIDER_LABELS[meta.provider], model, `${meta.durationMs} ms`, context].join(' · '))
}

/** `copyStatus` is where auto-copy reports, right below the text it copied. */
export function reviewResult(
  { review, meta, tokenCheck }: ReviewSuccess,
  edited: string,
  copyStatus: HTMLElement,
  onEdit: (text: string) => void
): HTMLElement {
  const output = h('textarea', {
    id: 'improved',
    value: edited,
    oninput: () => onEdit(output.value)
  })
  // The warnings come after the prompt, so its heading says that there are some.
  const warnings = review.ambiguities.length + tokenCheck.missing.length
  const phrases: GlossaryCandidate[] = review.tips.map(({ original, improved, reason }) => ({
    source: original,
    target: improved,
    note: reason
  }))
  const terms = review.glossaryCandidates.filter(
    ({ target }) => !phrases.some((phrase) => phrase.target.toLowerCase() === target.toLowerCase())
  )
  const cards = (items: GlossaryCandidate[]): HTMLElement =>
    h(
      'ul',
      { className: 'items' },
      ...items.map((item) =>
        h(
          'li',
          { className: 'with-pin' },
          h(
            'div',
            {},
            h('span', { className: 'before' }, item.source),
            ' → ',
            h('span', { className: 'after' }, item.target),
            item.note && h('p', { className: 'muted' }, item.note)
          ),
          pinButton(item)
        )
      )
    )
  return h(
    'div',
    { className: 'stack' },
    h(
      'section',
      { className: 'section' },
      h(
        'div',
        { className: 'row between' },
        h(
          'div',
          { className: 'row' },
          h('label', { htmlFor: 'improved' }, 'Improved prompt'),
          warnings > 0 && h('span', { className: 'badge warning' }, `${warnings} to check below`)
        ),
        copyButton(() => output.value, 'Copy', 'primary small')
      ),
      output,
      copyStatus
    ),
    ambiguityCard(review.ambiguities),
    tokenWarning(tokenCheck),
    phrases.length > 0 && h('section', { className: 'section' }, h('h2', {}, 'English tips'), cards(phrases)),
    terms.length > 0 && h('section', { className: 'section' }, h('h2', {}, 'Added to your glossary'), cards(terms)),
    h(
      'footer',
      { className: 'section' },
      metaLine(meta),
      meta.fallbackUsed &&
        h('details', { className: 'muted' }, h('summary', {}, 'Why the fallback ran'), attemptList(meta.failedAttempts))
    )
  )
}
