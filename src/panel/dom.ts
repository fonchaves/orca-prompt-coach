type Child = Node | string | null | undefined | false
type Props<K extends keyof HTMLElementTagNameMap> = Partial<
  Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>
> & { aria?: Record<string, string> }

/** Builds an element. Text always goes in as text nodes, so model output is never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  const { aria, ...rest } = props
  Object.assign(element, rest)
  for (const [name, value] of Object.entries(aria ?? {})) {
    element.setAttribute(name === 'role' ? name : `aria-${name}`, value)
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)))
  return element
}

export function button(
  label: string,
  onclick: (event: MouseEvent) => unknown,
  className = ''
): HTMLButtonElement {
  return h('button', { type: 'button', className: `button ${className}`.trim(), onclick }, label)
}

/** Shows `message` on a button for a moment, then restores its label. */
export function flash(target: HTMLButtonElement, message: string): void {
  const label = (target.dataset.label ??= target.textContent ?? '')
  target.textContent = message
  setTimeout(() => {
    target.textContent = label
  }, 1_400)
}

/** Dialogs are disabled in plugin frames, so a destructive button asks for a second press. */
export function confirmButton(label: string, action: () => unknown): HTMLButtonElement {
  let armed = false
  const control = button(
    label,
    () => {
      if (armed) {
        void action()
        return
      }
      armed = true
      control.textContent = 'Press again to confirm'
      setTimeout(() => {
        armed = false
        control.textContent = label
      }, 3_000)
    },
    'small danger'
  )
  return control
}

/** Replaces a field's text as an edit, so Cmd/Ctrl+Z brings the old text back. */
export function replaceText(field: HTMLTextAreaElement, text: string): void {
  field.focus()
  field.select()
  if (!document.execCommand('insertText', false, text)) {
    field.value = text
    field.dispatchEvent(new Event('input'))
  }
}

/** The async clipboard is denied in plugin frames; `execCommand` works inside a press. */
export function copyText(text: string): boolean {
  const previous = document.activeElement
  const area = h('textarea', { value: text, readOnly: true })
  area.style.cssText = 'position:fixed;top:0;left:-9999px'
  document.body.append(area)
  area.select()
  const copied = document.execCommand('copy')
  area.remove()
  if (previous instanceof HTMLElement) {
    previous.focus()
  }
  return copied
}

/** `text` is read at the press, so an edited field copies what it holds now. */
export function copyButton(text: () => string, label: string, className = 'small'): HTMLButtonElement {
  const control = button(
    label,
    () => flash(control, copyText(text()) ? 'Copied!' : 'Copy failed'),
    className
  )
  return control
}

export function notice(kind: 'warning' | 'error' | 'info', title: string, ...body: Child[]): HTMLElement {
  return h(
    'div',
    { className: `notice ${kind}`, aria: { role: kind === 'error' ? 'alert' : 'status' } },
    h('strong', {}, title),
    ...body
  )
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('label', { className: 'field' }, h('span', {}, label), control, hint && h('span', { className: 'muted' }, hint))
}

export const textInput = (value: string): HTMLInputElement =>
  h('input', { type: 'text', value, spellcheck: false, autocomplete: 'off' })

/** A "?" that explains a control on hover, keyboard focus or press. `id` is for `aria-describedby`. */
export function helpTip(id: string, label: string, ...body: Child[]): HTMLElement {
  return h(
    'span',
    { className: 'help' },
    h('button', { type: 'button', className: 'help-button', aria: { label, describedby: id } }, '?'),
    h('span', { id, className: 'help-text', aria: { role: 'tooltip' } }, ...body)
  )
}
