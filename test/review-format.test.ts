import { assert, test } from 'orca/testing'
import { parseReview } from '../src/worker/review-format'

const review = { improvedPrompt: 'Fix {this}:\n```js\nf("}")\n```', ambiguities: [], tips: [], glossaryCandidates: [] }

test('parses bare, fenced and prose-wrapped JSON', () => {
  const json = JSON.stringify(review, null, 2)
  for (const raw of [json, `\`\`\`json\n${json}\n\`\`\``, `Sure {ok}! {"a":1}\n${json}\nHope it helps }`]) {
    assert.deepEqual(parseReview(raw), review)
  }
})

test('drops malformed items and unknown categories', () => {
  const parsed = parseReview(
    JSON.stringify({
      improvedPrompt: 'x',
      ambiguities: 'none',
      tips: [null, { original: 'a' }, { original: 'a', improved: 'b', reason: 'c', category: 'Style' }]
    })
  )
  assert.deepEqual(parsed.ambiguities, [])
  assert.deepEqual(parsed.tips, [{ original: 'a', improved: 'b', reason: 'c', category: 'phrasing' }])
  assert.deepEqual(parsed.glossaryCandidates, [])
})

test('rejects replies without an improved prompt', () => {
  for (const raw of ['', 'I cannot do that', '{"improvedPrompt": ""}', '{"improvedPrompt": "cut']) {
    assert.throws(() => parseReview(raw), /expected JSON/)
  }
})

test('drops tips and glossary terms that change nothing', () => {
  const review = parseReview(
    JSON.stringify({
      improvedPrompt: 'x',
      tips: [{ original: 'same', improved: 'same' }, { original: 'dont', improved: "don't" }],
      glossaryCandidates: [{ source: 'idempotent', target: 'Idempotent' }, { source: 'fila', target: 'queue' }]
    })
  )
  assert.deepEqual(review.tips.map((tip) => tip.improved), ["don't"])
  assert.deepEqual(review.glossaryCandidates.map((term) => term.target), ['queue'])
})
