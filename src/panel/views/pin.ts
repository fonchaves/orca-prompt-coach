import type { GlossaryCandidate } from '../../protocol'
import { errorMessage, h } from '../dom'
import { createEntry, findSimilar } from '../glossary-entries'
import { glossary } from '../storage'

const SVG = 'http://www.w3.org/2000/svg'

function bookmarkIcon(): SVGElement {
  const icon = document.createElementNS(SVG, 'svg')
  const shape = document.createElementNS(SVG, 'path')
  shape.setAttribute('d', 'M4 2.5h8v11L8 10.5l-4 3z')
  for (const [name, value] of Object.entries({
    width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.3', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
  })) {
    icon.setAttribute(name, value)
  }
  icon.append(shape)
  return icon
}

/** Pins the phrase in the glossary; pressing again unpins it but keeps the entry. */
export function pinButton(candidate: GlossaryCandidate): HTMLButtonElement {
  const control = h('button', {
    type: 'button',
    className: 'pin',
    onclick: () => void toggle(),
    aria: { label: `Pin “${candidate.target}” in the glossary` }
  }, bookmarkIcon())
  const show = (pinned: boolean): void => {
    control.setAttribute('aria-pressed', String(pinned))
    control.title = pinned ? 'Pinned in the glossary' : 'Pin in the glossary'
  }
  show(false)

  async function toggle(): Promise<void> {
    const pinned = control.getAttribute('aria-pressed') !== 'true'
    try {
      const existing = findSimilar(await glossary.list(), candidate)
      await glossary.put(existing ? { ...existing, pinned } : createEntry(candidate, pinned, Date.now()))
      show(pinned)
    } catch (error) {
      console.error('Could not update the glossary:', errorMessage(error))
      control.title = 'The glossary could not be updated'
    }
  }

  glossary.list().then(
    (entries) => show(findSimilar(entries, candidate)?.pinned === true),
    () => {}
  )
  return control
}
