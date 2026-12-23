#!/usr/bin/env node
// Stands in for the `claude` CLI. FAKE behaviour is chosen by the --model argument.
import { appendFileSync, readdirSync } from 'node:fs'

const args = process.argv.slice(2)
const mode = args[args.indexOf('--model') + 1]
const system = args[args.indexOf('--system-prompt') + 1]
let input = ''
for await (const chunk of process.stdin) {
  input += chunk
}

const reply = (fields) => console.log(JSON.stringify({ type: 'result', is_error: false, ...fields }))
const review = (improvedPrompt) =>
  JSON.stringify({ improvedPrompt, ambiguities: [], tips: [], glossaryCandidates: [] })

if (mode === 'hang' || mode === 'stubborn') {
  if (mode === 'stubborn') {
    process.on('SIGTERM', () => {})
  }
  appendFileSync(process.argv[1].replace(/[^/]+$/, 'pid'), String(process.pid))
  setInterval(() => {}, 1_000)
} else if (mode === 'signed-out') {
  reply({ is_error: true, result: 'Not logged in · Please run /login' })
  process.exitCode = 1
} else if (mode === 'outdated') {
  console.error("error: unknown option '--safe-mode'")
  process.exitCode = 1
} else if (mode === 'drops-tokens') {
  reply({ result: review('Fix the worker.') })
} else if (mode === 'env') {
  reply({ result: review(`key=${process.env.ANTHROPIC_API_KEY ?? 'none'} files=${readdirSync('.').length} cwd=${process.cwd()}`) })
} else if (mode === 'system') {
  reply({ result: review(system) })
} else {
  const draft = input.match(/<draft>\n([\s\S]*)\n<\/draft>/)?.[1] ?? ''
  reply({ result: `Here it is:\n\`\`\`json\n${review(`Improved: ${draft}`)}\n\`\`\`` })
}
