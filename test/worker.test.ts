import { access, chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, beforeEach, hostError, mockHost, mountWorker, test, type MockHostOptions, type TestWorker } from 'orca/testing'
import { DEFAULT_SETTINGS, type ReviewResult, type ReviewSuccess, type Settings } from '../src/protocol'
import * as main from '../src/worker/main'

const realFetch = globalThis.fetch
let folder = ''
let cliPath = ''
let worker: TestWorker | null = null

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'prompt-coach-')))
  cliPath = join(folder, 'claude.mjs')
  await copyFile(fileURLToPath(new URL('./fake-claude.mjs', import.meta.url)), cliPath)
  await chmod(cliPath, 0o755)
})

afterEach(async () => {
  globalThis.fetch = realFetch
  await worker?.deactivate()
  worker = null
  await rm(folder, { recursive: true, force: true })
})

async function start(settings: Partial<Settings> = {}, options: MockHostOptions = {}): Promise<TestWorker> {
  const commands = { ...DEFAULT_SETTINGS.commands, 'claude-cli': cliPath }
  const stored = { ...DEFAULT_SETTINGS, commands, attachWorkspaceContext: false, ...settings }
  worker = await mountWorker(main, { host: mockHost({ storage: { settings: stored }, ...options }) })
  return worker
}

/** The fake CLI picks its behaviour from the model name. */
const claude = (model: string): Settings['models'] => ({ ...DEFAULT_SETTINGS.models, 'claude-cli': model })

const review = (target: TestWorker, draft: string, requestId = 'r1'): Promise<ReviewResult> =>
  target.request('reviewPrompt', { requestId, text: draft })

function expectSuccess(result: ReviewResult): ReviewSuccess {
  assert(result.ok, JSON.stringify(result))
  return result
}

type Call = { url: string; headers: Record<string, string>; body: Record<string, any> }
function stubFetch(status: number, body: unknown): Call[] {
  const calls: Call[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : {} })
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return calls
}

const reviewJson = JSON.stringify({ improvedPrompt: 'From API', ambiguities: [], tips: [], glossaryCandidates: [] })
const geminiReply = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: reviewJson }] } }] }

async function pidOf(path: string): Promise<number> {
  for (let tries = 0; tries < 200; tries += 1) {
    const pid = Number(await readFile(path, 'utf8').catch(() => ''))
    if (pid) {
      return pid
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('The fake CLI did not start')
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('reviews with the CLI and unwraps a fenced reply', async () => {
  const result = expectSuccess(await review(await start(), 'Fix `a` in @src/a.ts'))
  assert.equal(result.review.improvedPrompt, 'Improved: Fix `a` in @src/a.ts')
  assert.deepEqual(result.tokenCheck, { checked: 2, missing: [] })
  assert.equal(result.meta.provider, 'claude-cli')
  assert.equal(result.meta.fallbackUsed, false)
})

test('reports tokens the model dropped', async () => {
  const result = expectSuccess(await review(await start({ models: claude('drops-tokens') }), 'Fix @src/a.ts'))
  assert.deepEqual(result.tokenCheck.missing, [{ kind: 'mention', text: '@src/a.ts' }])
})

test('runs the CLI in an empty folder that is removed after, and without an API key', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-from-env'
  try {
    const { review: answer } = expectSuccess(await review(await start({ models: claude('env') }), 'x'))
    const [, cwd = ''] = answer.improvedPrompt.match(/^key=none files=0 cwd=(.+)$/) ?? []
    assert(cwd.startsWith(join(await realpath(tmpdir()), 'prompt-coach-')), answer.improvedPrompt)
    await assert.rejects(access(cwd))
  } finally {
    delete process.env.ANTHROPIC_API_KEY
  }
})

test('explains a missing, signed-out or outdated CLI', async () => {
  const cases = [
    [{ commands: { ...DEFAULT_SETTINGS.commands, 'claude-cli': join(folder, 'nope') } }, 'cli_missing'],
    [{ models: claude('signed-out') }, 'unauthenticated'],
    [{ models: claude('outdated') }, 'cli_outdated']
  ] as const
  for (const [settings, code] of cases) {
    const target = await start(settings)
    const result = await review(target, 'x')
    assert.equal(!result.ok && result.error.code, code)
    await target.deactivate()
  }
})

test('falls back to Gemini and says so', async () => {
  const calls = stubFetch(200, geminiReply)
  const target = await start({ models: claude('signed-out') }, { secrets: { geminiApiKey: 'g-key' } })
  const result = expectSuccess(await review(target, 'x'))
  assert.equal(result.meta.provider, 'gemini-api')
  assert.equal(result.meta.fallbackUsed, true)
  assert.equal(result.meta.failedAttempts[0]?.code, 'unauthenticated')
  assert.equal(calls[0]?.headers['x-goog-api-key'], 'g-key')
  assert(!calls[0]?.url.includes('g-key'))
})

test('does not call the fallback when it is off', async () => {
  const calls = stubFetch(200, geminiReply)
  const target = await start(
    { models: claude('signed-out'), fallbackEnabled: false },
    { secrets: { geminiApiKey: 'g-key' } }
  )
  assert.equal((await review(target, 'x')).ok, false)
  assert.equal(calls.length, 0)
})

test('calls the Messages API and skips thinking blocks', async () => {
  const calls = stubFetch(200, {
    stop_reason: 'end_turn',
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: reviewJson }]
  })
  const target = await start({ primary: 'anthropic-api' }, { secrets: { anthropicApiKey: 'a-key' } })
  assert.equal(expectSuccess(await review(target, 'x')).review.improvedPrompt, 'From API')
  assert.equal(calls[0]?.headers['x-api-key'], 'a-key')
  assert.equal(calls[0]?.body.model, 'claude-haiku-5-5')
  assert.equal(calls[0]?.body.output_config.format.type, 'json_schema')
})

test('never shows or logs a key a provider echoes back', async () => {
  stubFetch(401, { error: { message: 'Bad key a-key' } })
  const target = await start({ primary: 'anthropic-api' }, { secrets: { anthropicApiKey: 'a-key' } })
  const result = await review(target, 'x')
  assert.equal(!result.ok && result.error.code, 'unauthenticated')
  assert(!JSON.stringify([result, target.logs]).includes('a-key'))
})

test('cancelling kills the CLI and does not fall back', async () => {
  const calls = stubFetch(200, geminiReply)
  const target = await start({ models: claude('hang') }, { secrets: { geminiApiKey: 'g-key' } })
  const pending = review(target, 'x', 'to-cancel')
  const pid = await pidOf(join(folder, 'pid'))
  assert.deepEqual(await target.request('cancelReview', { requestId: 'to-cancel' }), { cancelled: true })
  const result = await pending
  assert.equal(!result.ok && result.error.code, 'cancelled')
  assert.equal(isAlive(pid), false)
  assert.equal(calls.length, 0)
})

test('deactivate kills even a CLI that ignores SIGTERM', async () => {
  const target = await start({ models: claude('stubborn') })
  const pending = review(target, 'x')
  const pid = await pidOf(join(folder, 'pid'))
  await target.deactivate()
  worker = null
  assert.equal(isAlive(pid), false)
  await pending
})

test('a slow provider times out', async () => {
  const result = await review(await start({ models: claude('hang'), timeoutSeconds: 5 }), 'x')
  assert.equal(!result.ok && result.error.code, 'timeout')
})

test('saves settings, keeps keys secret and corrects bad values', async () => {
  const target = await start()
  const view = await target.request('saveSettings', {
    settings: { ...DEFAULT_SETTINGS, timeoutSeconds: 999, models: claude('--evil') },
    keys: { 'anthropic-api': ' a-key ' }
  })
  assert.equal(view.settings.timeoutSeconds, 55)
  assert.equal(view.settings.models['claude-cli'], 'claude-haiku-5-5')
  assert.deepEqual(view.storedKeys, ['anthropic-api'])
  assert(!JSON.stringify([view, target.host.data().storage, target.logs]).includes('a-key'))
  assert.equal(target.host.data().secrets.anthropicApiKey, 'a-key')

  const kept = await target.request('saveSettings', { settings: view.settings })
  assert.deepEqual(kept.storedKeys, ['anthropic-api'])
  const removed = await target.request('saveSettings', { settings: view.settings, keys: { 'anthropic-api': null } })
  assert.deepEqual(removed.storedKeys, [])
})

test('sends names of the stack and changed files, and no contents', async () => {
  const project = join(folder, 'shop')
  await mkdir(project)
  await writeFile(join(project, 'package.json'), '{"dependencies":{"react":"1"},"description":"private-text"}')
  await writeFile(join(project, 'tsconfig.json'), '{}')
  const focused = { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [{ id: 't', title: 'secret title' }] }
  const row = { id: 'w1', kind: 'folder', name: 'shop', project: 'Shop', path: project, branch: 'main', hostId: 'local' }
  const target = await start(
    { models: claude('system'), attachWorkspaceContext: true },
    { results: { 'workspace.readContext': focused, 'workspace.list': { workspaces: [row], truncated: false } } }
  )
  const { context } = await target.request('getWorkspaceContext')
  assert.deepEqual(context, { name: 'shop', branch: 'main', project: 'Shop', stack: ['Node.js', 'TypeScript', 'React'], activeFiles: [] })
  const result = expectSuccess(await review(target, 'x'))
  assert.equal(result.meta.workspace, 'shop')
  assert.match(result.review.improvedPrompt, /"stack":\["Node.js","TypeScript","React"\]/)
  assert(!/private-text|secret title/.test(result.review.improvedPrompt))
  assert.deepEqual(target.refusals, [])
})

test('reviews without context when reading it fails', async () => {
  const target = await start(
    { attachWorkspaceContext: true },
    { results: { 'workspace.readContext': () => { throw hostError('unavailable') } } }
  )
  assert.equal(expectSuccess(await review(target, 'x')).meta.workspace, null)
})

const FAKE_AGENTS = {
  // Progress notes come first; only the last message is the answer.
  'codex-cli': `
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Looking…' } }))
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: answer } }))
    console.log(JSON.stringify({ type: 'turn.completed' }))`,
  'antigravity-cli': `
    if (args.includes('--effort')) {
      console.log(JSON.stringify({ status: 'ERROR', response: '', error: '--effort is not supported for model "x"' }))
      process.exit(1)
    }
    console.log(JSON.stringify({ status: 'SUCCESS', response: answer }))`,
  'copilot-cli': `console.log('Here you go.' + answer)`
} as const

async function fakeAgent(id: keyof typeof FAKE_AGENTS, body: string = FAKE_AGENTS[id]): Promise<Partial<Settings>> {
  const path = join(folder, `${id}.mjs`)
  await writeFile(
    path,
    `#!/usr/bin/env node
    const args = process.argv.slice(2)
    let input = ''
    for await (const chunk of process.stdin) input += chunk
    const seen = { draft: input.includes('my draft'), inArguments: args.join(' ').includes('my draft') }
    const answer = JSON.stringify({ improvedPrompt: JSON.stringify(seen) })
    ${body}`
  )
  await chmod(path, 0o755)
  return { primary: id, fallbackEnabled: false, commands: { ...DEFAULT_SETTINGS.commands, [id]: path } }
}

for (const id of Object.keys(FAKE_AGENTS) as (keyof typeof FAKE_AGENTS)[]) {
  test(`reviews with ${id}, sending the draft through stdin only`, async () => {
    const result = expectSuccess(await review(await start(await fakeAgent(id)), 'my draft'))
    assert.deepEqual(JSON.parse(result.review.improvedPrompt), { draft: true, inArguments: false })
    assert.equal(result.meta.provider, id)
  })
}

test('reports the error Codex gives in its event stream', async () => {
  const event = { type: 'turn.failed', error: { message: 'You hit your usage limit.' } }
  const settings = await fakeAgent('codex-cli', `console.log(${JSON.stringify(JSON.stringify(event))})`)
  const result = await review(await start(settings), 'x')
  assert.deepEqual(!result.ok && result.error, { code: 'rate_limited', message: 'You hit your usage limit.' })
})

const chatReply = { choices: [{ finish_reason: 'stop', message: { content: reviewJson } }] }
const openai = (openaiBaseUrl: string): Partial<Settings> => ({
  primary: 'openai-compatible',
  fallbackEnabled: false,
  openaiBaseUrl,
  models: { ...DEFAULT_SETTINGS.models, 'openai-compatible': 'some-model' }
})

test('calls an OpenAI-compatible API and drops the schema when it is rejected', async () => {
  const calls = stubFetch(400, { error: { message: 'response_format is not supported' } })
  const target = await start(openai('https://llm.example/v1/'), { secrets: { openaiApiKey: 'o-key' } })
  assert.equal((await review(target, 'x')).ok, false)
  assert.deepEqual(calls.map(({ body }) => 'response_format' in body), [true, false])
  assert.equal(calls[0]?.url, 'https://llm.example/v1/chat/completions')
  assert.equal(calls[0]?.headers.authorization, 'Bearer o-key')

  stubFetch(200, chatReply)
  assert.equal(expectSuccess(await review(target, 'x')).review.improvedPrompt, 'From API')
})

test('never sends a key over plain http, except to this computer', async () => {
  const calls = stubFetch(200, chatReply)
  const secrets = { openaiApiKey: 'o-key' }
  const remote = await review(await start(openai('http://llm.example/v1'), { secrets }), 'x')
  assert.equal(!remote.ok && remote.error.code, 'not_configured')
  assert.equal(calls.length, 0)
  expectSuccess(await review(await start(openai('http://localhost:11434/v1'), { secrets }), 'x'))
})

test('lists the models an API offers, and says why when it cannot', async () => {
  const target = await start({}, { secrets: { geminiApiKey: 'g-key' } })
  const calls = stubFetch(200, {
    models: [
      { name: 'models/gemini-x', displayName: 'Gemini X', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embedder', displayName: 'Embedder', supportedGenerationMethods: ['embedContent'] }
    ]
  })
  assert.deepEqual(await target.request('listModels', { provider: 'gemini-api' }), {
    models: [{ id: 'gemini-x', label: 'Gemini X' }],
    error: null
  })
  assert(!calls[0]?.url.includes('g-key'))
  const noKey = await target.request('listModels', { provider: 'anthropic-api' })
  assert.deepEqual(noKey, { models: [], error: 'Save an API key to list the models.' })
  const before = calls.length
  assert.deepEqual(await target.request('listModels', { provider: 'openai-compatible' }), noKey)
  assert.equal(calls.length, before)
})
