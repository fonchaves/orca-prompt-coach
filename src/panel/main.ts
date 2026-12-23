import { h } from './dom'
import { coachView } from './views/coach'
import { glossaryView } from './views/glossary'
import { historyView } from './views/history'
import { settingsView } from './views/settings'
import type { View } from './views/view'

const tabList = document.querySelector<HTMLElement>('.tabs')!
const main = document.querySelector('main')!

const coach = coachView()
const views: [name: string, view: View][] = [
  ['Coach', coach],
  [
    'History',
    historyView((draft) => {
      select(0)
      coach.loadDraft(draft)
    })
  ],
  ['Glossary', glossaryView()],
  ['Settings', settingsView()]
]

const tabs = views.map(([name, view], index) => {
  view.element.id = `view-${index}`
  view.element.setAttribute('role', 'tabpanel')
  view.element.setAttribute('aria-labelledby', `tab-${index}`)
  return h(
    'button',
    {
      type: 'button',
      id: `tab-${index}`,
      onclick: () => select(index),
      onkeydown: (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
        if (step) {
          event.preventDefault()
          const next = (index + step + views.length) % views.length
          select(next)
          tabs[next]?.focus()
        }
      },
      aria: { role: 'tab', controls: `view-${index}` }
    },
    name
  )
})

function select(selected: number): void {
  views.forEach(([, view], index) => {
    view.element.hidden = index !== selected
    tabs[index]?.setAttribute('aria-selected', String(index === selected))
    tabs[index]?.setAttribute('tabindex', index === selected ? '0' : '-1')
  })
  views[selected]?.[1].onShow()
}

tabList.append(...tabs)
main.append(...views.map(([, view]) => view.element))
select(0)
