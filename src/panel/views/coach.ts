import { MAX_DRAFT_BYTES, REQUEST_TIMEOUT_MS, type ReviewSuccess } from '../../protocol'
import { button, copyText, errorMessage, h, helpTip, notice, replaceText } from '../dom'
import { entriesFromReview } from '../glossary-entries'
import { copyModeSlot, draftSlot, glossary, history, lastResultSlot } from '../storage'
import { attemptList, reviewResult } from './review-result'
import type { View } from './view'

const byteLength = (text: string): number => new TextEncoder().encode(JSON.stringify(text)).length

export type CoachView = View & { loadDraft(text: string): void }

type Running = { requestId: string; controller: AbortController }

export function coachView(): CoachView {
  let running = null as Running | null

  const status = h('span', { className: 'muted', aria: { live: 'polite' } })
  const hints = h('span')
  /** Only the latest request may write the hints: worktrees can change faster than they are read. */
  let hintsRequest = 0
  let focusedWorkspace = ''
  const output = h('div', { className: 'stack' })
  const reviewButton = button('Review', () => void review(), 'primary')
  const cancelButton = button('Cancel', cancel)
  cancelButton.hidden = true
  const draft = h('textarea', {
    id: 'draft',
    value: draftSlot.read(),
    placeholder: 'Write your prompt in English. Use your own language where the words are missing.',
    spellcheck: true,
    oninput: draftChanged,
    onkeydown: (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
        event.preventDefault()
        void review()
      }
    }
  })
  const copyMode = h(
    'select',
    {
      id: 'copy-mode',
      onchange: () => {
        copyModeSlot.write(copyMode.value === 'auto' ? 'auto' : 'manual')
      },
      aria: { label: 'After a review', describedby: 'copy-mode-help' }
    },
    h('option', { value: 'manual' }, 'Manual copy'),
    h('option', { value: 'auto' }, 'Auto-copy')
  )
  copyMode.value = copyModeSlot.read() === 'auto' ? 'auto' : 'manual'

  const isCurrent = (candidate: Running): boolean => running === candidate

  function updateButtons(): void {
    reviewButton.disabled = draft.value.trim() === ''
    reviewButton.hidden = running !== null
    cancelButton.hidden = running === null
  }

  function draftChanged(): void {
    const saved = draftSlot.write(draft.value)
    if (!running) {
      status.textContent = saved ? '' : 'This draft could not be saved.'
    }
    updateButtons()
  }

  function setRunning(value: Running | null): void {
    running = value
    output.setAttribute('aria-busy', String(value !== null))
    updateButtons()
  }

  function cancel(): void {
    if (!running) {
      return
    }
    const { requestId, controller } = running
    // Tells the worker by name too, so the CLI process stops at once.
    orca.plugin.request('cancelReview', { requestId }).catch(() => {})
    controller.abort()
    setRunning(null)
    status.textContent = 'Review cancelled.'
  }

  function show(result: ReviewSuccess, edited = result.review.improvedPrompt): HTMLElement {
    const copyStatus = h('div', { aria: { live: 'polite' } })
    output.replaceChildren(
      reviewResult(result, edited, copyStatus, (text) => lastResultSlot.write({ result, edited: text }))
    )
    updateButtons()
    return copyStatus
  }

  async function copyAutomatically({ review: { improvedPrompt, ambiguities } }: ReviewSuccess, copyStatus: HTMLElement): Promise<void> {
    const report = (text: string): void => copyStatus.replaceChildren(h('span', { className: 'muted' }, text))
    if (ambiguities.length > 0) {
      const copyAnyway = button(
        'Copy anyway',
        () => {
          const current = output.querySelector<HTMLTextAreaElement>('#improved')?.value ?? improvedPrompt
          report(copyText(current) ? 'Copied!' : 'Copy failed. Use the Copy button.')
        },
        'small'
      )
      copyStatus.replaceChildren(
        notice('warning', 'Ambiguity detected: review before pasting', h('div', { className: 'row' }, copyAnyway))
      )
      return
    }
    const { copied } = await orca.plugin
      .request('copyToClipboard', { text: improvedPrompt })
      .catch(() => ({ copied: false }))
    report(copied ? 'Copied to the clipboard.' : 'Auto-copy is not available here. Use the Copy button.')
  }

  /** The review is on screen already, so a storage problem is only reported. */
  async function remember(text: string, result: ReviewSuccess): Promise<void> {
    const now = Date.now()
    lastResultSlot.write({ result, edited: result.review.improvedPrompt })
    try {
      await history.put({ id: crypto.randomUUID(), createdAt: now, draft: text, result })
      for (const entry of entriesFromReview(await glossary.list(), result.review, now)) {
        await glossary.put(entry)
      }
    } catch (error) {
      console.error('Could not save the review:', errorMessage(error))
      status.textContent = 'This review could not be saved to History and Glossary.'
    }
  }

  function fail(...details: HTMLElement[]): void {
    output.replaceChildren(
      notice(
        'error',
        'The review failed',
        ...details,
        h('div', { className: 'row' }, button('Try again', () => void review(), 'small'))
      )
    )
    updateButtons()
  }

  async function review(): Promise<void> {
    const text = draft.value
    if (!text.trim()) {
      return
    }
    // A new request replaces the one in flight.
    cancel()
    if (byteLength(text) > MAX_DRAFT_BYTES) {
      fail(h('p', {}, 'This draft is too long. Review it in parts of up to about 60 KB.'))
      return
    }
    const current: Running = { requestId: crypto.randomUUID(), controller: new AbortController() }
    setRunning(current)
    const startedAt = Date.now()
    status.textContent = 'Reviewing…'
    const timer = setInterval(() => {
      if (isCurrent(current)) {
        status.textContent = `Reviewing… ${Math.round((Date.now() - startedAt) / 1_000)} s`
      }
    }, 1_000)
    try {
      const result = await orca.plugin.request(
        'reviewPrompt',
        { requestId: current.requestId, text },
        { signal: current.controller.signal, timeoutMs: REQUEST_TIMEOUT_MS }
      )
      if (!isCurrent(current)) {
        return
      }
      // Over before anything is saved, so the timer cannot write over the final status.
      clearInterval(timer)
      setRunning(null)
      status.textContent = ''
      if (!result.ok) {
        fail(result.attempts.length > 1 ? attemptList(result.attempts) : h('p', {}, result.error.message))
        return
      }
      const copyStatus = show(result)
      if (copyMode.value === 'auto') {
        void copyAutomatically(result, copyStatus)
      }
      await remember(text, result)
    } catch (error) {
      if (isCurrent(current)) {
        status.textContent = ''
        fail(h('p', {}, errorMessage(error)))
      }
    } finally {
      clearInterval(timer)
      if (isCurrent(current)) {
        setRunning(null)
      }
    }
  }

  async function refreshHints(): Promise<void> {
    const request = ++hintsRequest
    let text = ''
    try {
      const { context } = await orca.plugin.request('getWorkspaceContext')
      text = context
        ? `Project hints sent: ${[context.name, ...context.stack].join(' · ')}`
        : 'No project hints sent.'
    } catch {
      // The hints are optional; a review reports its own errors.
    }
    if (request === hintsRequest) {
      hints.textContent = text
    }
  }

  // Orca also sends this when a terminal opens or is renamed, which changes no hint.
  orca.on('workspace.changed', ({ context }) => {
    const focused = JSON.stringify([context?.workspaceId, context?.displayName, context?.branch])
    if (focused !== focusedWorkspace) {
      focusedWorkspace = focused
      void refreshHints()
    }
  })

  const last = lastResultSlot.read()
  if (last) {
    show(last.result, last.edited)
  }
  draftChanged()

  const shortcut = /mac/i.test(navigator.userAgent) ? '⌘↵' : 'Ctrl+Enter'
  reviewButton.title = `Review (${shortcut})`
  return {
    element: h(
      'div',
      { className: 'view' },
      h(
        'div',
        { className: 'section' },
        h('label', { htmlFor: 'draft' }, 'Your draft'),
        draft,
        h(
          'div',
          { className: 'row between' },
          h('div', { className: 'row' }, reviewButton, cancelButton, h('span', { className: 'muted' }, shortcut)),
          h(
            'div',
            { className: 'with-help copy-mode' },
            copyMode,
            helpTip(
              'copy-mode-help',
              'About copy modes',
              h('p', {}, h('strong', {}, 'Manual copy: '), 'you press Copy when the prompt is ready.'),
              h('p', {}, h('strong', {}, 'Auto-copy: '), 'the improved prompt goes to your clipboard when the review ends. If it finds an ambiguity, it waits for you. macOS only.')
            )
          )
        ),
        status
      ),
      output,
      h(
        'div',
        { className: 'with-help hints muted' },
        hints,
        helpTip(
          'hints-help',
          'About project hints',
          h('p', {}, 'Sent with your draft so the model recognizes project terms and leaves them as they are: workspace, project and branch names, detected stack, and names of changed files.'),
          h('p', {}, 'File contents are never sent. You can turn this off in Settings.')
        )
      )
    ),
    onShow: () => void refreshHints(),
    loadDraft(text) {
      cancel()
      replaceText(draft, text)
      draftChanged()
    }
  }
}
