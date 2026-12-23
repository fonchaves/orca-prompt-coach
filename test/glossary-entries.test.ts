import { assert, test } from 'orca/testing'
import { createEntry, entriesFromReview, findSimilar, sortEntries, toJson, toMarkdown } from '../src/panel/glossary-entries'
import type { Review } from '../src/protocol'

const entry = (source: string, target: string, count = 1, lastSeenAt = 1) => ({
  ...createEntry({ source, target, note: '' }, false, lastSeenAt),
  count
})
const review = (fields: Partial<Review>): Review => ({ improvedPrompt: 'x', ambiguities: [], tips: [], glossaryCandidates: [], ...fields })

test('matches phrases that differ only in case, accents, articles or punctuation', () => {
  const known = [entry('condição de corrida', 'race condition')]
  assert.equal(findSimilar(known, { source: 'A condicao de corrida!', target: 'x' }), known[0])
  assert.equal(findSimilar(known, { source: 'x', target: 'the Race Condition' }), known[0])
  assert.equal(findSimilar(known, { source: 'corrida', target: 'race' }), undefined)
  assert.equal(findSimilar([entry('...', '!')], { source: '?', target: '-' }), undefined)
})

test('a review adds new candidates and counts known ones once', () => {
  const known = [entry('cair', 'go down', 2)]
  const changed = entriesFromReview(
    known,
    review({
      glossaryCandidates: [
        { source: 'Cair', target: 'go down', note: '' },
        { source: 'fila', target: 'queue', note: 'n' }
      ],
      tips: [
        { original: 'cair', improved: 'go down', reason: '', category: 'vocabulary' },
        { original: 'two times', improved: 'twice', reason: '', category: 'phrasing' }
      ]
    }),
    9
  )
  assert.deepEqual(changed.map(({ source, count, lastSeenAt }) => [source, count, lastSeenAt]), [['cair', 3, 9], ['fila', 1, 9]])
})

test('sorts by frequency or by date', () => {
  const entries = [entry('a', 'a', 1, 3), entry('b', 'b', 5, 1), entry('c', 'c', 5, 2)]
  assert.deepEqual(sortEntries(entries, 'frequent').map(({ source }) => source), ['c', 'b', 'a'])
  assert.deepEqual(sortEntries(entries, 'recent').map(({ source }) => source), ['a', 'c', 'b'])
})

test('exports valid Markdown cells and JSON', () => {
  const entries = [entry('a | b\nc', 'd')]
  assert.match(toMarkdown(entries), /\| a \\\| b c \| d \|  \| 1 \|/)
  assert.equal(JSON.parse(toJson(entries))[0].source, 'a | b\nc')
})
