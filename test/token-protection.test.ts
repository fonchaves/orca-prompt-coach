import { assert, test } from 'orca/testing'
import { checkProtectedTokens, extractProtectedTokens } from '../src/worker/token-protection'

const texts = (source: string): string[] => extractProtectedTokens(source).map(({ text }) => text)
const missing = (draft: string, improved: string): string[] =>
  checkProtectedTokens(draft, improved).missing.map(({ text }) => text)

test('finds each kind of protected token', () => {
  assert.deepEqual(
    texts(
      'Use `não mexer` in @src/worker.ts and (@workspace), see https://x.dev/a?b=1. ' +
        'Match **/*.tsx, src/app/[id]/page.tsx, ./run and package.json with --dry-run, ' +
        'API_KEY, user_id and getUser.'
    ).sort(),
    [
      '`não mexer`', '@src/worker.ts', '@workspace', 'https://x.dev/a?b=1', '**/*.tsx',
      'src/app/[id]/page.tsx', './run', 'package.json', '--dry-run', 'API_KEY', 'user_id', 'getUser'
    ].sort()
  )
})

test('ignores prose that only looks like a token', () => {
  assert.deepEqual(texts('The client/server and/or TCP/IP part, 24/7 - mail me at a@b.com, e.g. now.'), [])
})

test('keeps fenced blocks whole, inner tokens included', () => {
  const fence = '```ts\n// não traduzir\nconst a_b = `x`\n```'
  assert.deepEqual(texts(`Fix:\n${fence}\nthanks`), [fence])
  assert.deepEqual(missing(`Fix:\n${fence}`, `Fix this:\n${fence}`), [])
  assert.deepEqual(missing(`Fix:\n${fence}`, `Fix:\n${fence.replace('não traduzir', 'do not translate')}`), [fence])
})

test('reports dropped and mutated tokens', () => {
  assert.deepEqual(missing('Fix `foo` in @src/a.ts', 'Fix `bar` in @src/a.tsx'), ['`foo`', '@src/a.ts'])
  assert.deepEqual(missing('Run with --dry', 'Run with --dry-run'), ['--dry'])
  assert.deepEqual(missing('Edit src/a.ts', 'Edit lib/src/a.ts'), ['src/a.ts'])
})

test('accepts tokens that moved, gained backticks or end a sentence', () => {
  assert.deepEqual(missing('no @src/a.ts, use API_KEY e src/b.ts', 'Use `API_KEY` and `src/b.ts` in @src/a.ts.'), [])
})

test('an unchanged draft never raises a warning', () => {
  const draft =
    'See @src/a.ts:42, (src/b.ts) and userService.getUser(user_id)! `a``b` ``c ` d`` ~/x/y.md, ' +
    '../up/*, @types/node, --flag=v; https://x.dev/(a). /api/users/:id\r\n```\r\ncode\r\n```\r\n'
  assert.deepEqual(missing(draft, draft), [])
  assert.deepEqual(missing(draft, draft.trim()), [])
})
