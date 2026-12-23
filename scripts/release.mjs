// Releases a new version: npm run release -- <X.Y.Z> [notes.md] [--dry-run]
// Nothing is committed or sent before the confirmation; stopping earlier restores the version files.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'

const root = resolve(import.meta.dirname, '..')
const versionFiles = ['orca-plugin.json', 'package.json', 'package-lock.json']

function fail(message) {
  console.error(`\nRelease stopped: ${message}`)
  process.exit(1)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', stdio: 'inherit', ...options })
  return { ok: result.status === 0, out: (result.stdout ?? '').trim(), err: result.stderr ?? result.error?.message ?? '' }
}

function read(command, ...args) {
  const result = run(command, args, { stdio: 'pipe' })
  if (!result.ok) fail(`\`${command} ${args.join(' ')}\` failed.\n${result.err}`)
  return result.out
}

function isNewer(next, current) {
  const [a, b] = [next, current].map((version) => version.split('.').map(Number))
  const index = a.findIndex((part, i) => part !== b[i])
  return index !== -1 && a[index] > b[index]
}

function setVersion(file, version) {
  const path = resolve(root, file)
  const json = JSON.parse(readFileSync(path, 'utf8'))
  json.version = version
  if (json.packages?.['']) json.packages[''].version = version
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`)
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'dry-run': { type: 'boolean', default: false } },
})
const [version, notesFile] = positionals
const dryRun = values['dry-run']
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? '')) {
  fail('usage: npm run release -- <X.Y.Z> [notes.md] [--dry-run]')
}
const tag = `v${version}`

const current = JSON.parse(readFileSync(resolve(root, 'orca-plugin.json'), 'utf8')).version
if (!isNewer(version, current)) fail(`${version} is not newer than the current version, ${current}.`)
if (read('git', 'branch', '--show-current') !== 'main') fail('switch to main first.')
if (read('git', 'status', '--porcelain')) fail('the working tree has uncommitted or untracked files.')
read('git', 'fetch', '--tags', 'origin', 'main')
if (read('git', 'rev-parse', 'HEAD') !== read('git', 'rev-parse', 'FETCH_HEAD')) {
  fail('main and origin/main differ. Pull or push first.')
}
if (read('git', 'tag', '--list', tag)) fail(`tag ${tag} already exists.`)
read('gh', 'auth', 'status')

// npm runs this script from the project root, so INIT_CWD is where the person typed the command.
const notes = notesFile
  ? readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), notesFile), 'utf8').trim()
  : read('git', 'log', '--no-merges', '--reverse', '--format=- %s', `v${current}..HEAD`)
if (!notes) fail(`there are no release notes and no commits since v${current}.`)

let restoreOnExit = true
process.on('exit', () => {
  if (restoreOnExit) run('git', ['restore', '--', ...versionFiles])
})
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1))

for (const file of versionFiles) setVersion(file, version)
if (!run('npm', ['run', 'verify']).ok) fail('`npm run verify` failed.')

console.log(`\nPrompt Coach ${current} -> ${version}\n\n${notes}\n`)
if (dryRun) {
  console.log('Dry run: nothing was committed or sent.')
  process.exit(0)
}

const prompt = createInterface({ input: process.stdin, output: process.stdout })
const answer = await prompt.question(`Commit, push ${tag} and create the GitHub release? A listed version cannot be changed. [y/N] `)
prompt.close()
if (!/^y(es)?$/i.test(answer.trim())) fail('not confirmed. Nothing was committed or sent.')

if (!run('git', ['commit', '-m', `chore: release ${tag}`, '--', ...versionFiles]).ok) fail('the commit failed.')
restoreOnExit = false
if (!run('git', ['tag', '-a', tag, '-m', `Prompt Coach ${version}`]).ok) {
  fail(`the tag failed. The release commit is only on this computer; undo it with: git reset --keep HEAD~1`)
}
// Atomic: the commit and the tag reach GitHub together or not at all.
if (!run('git', ['push', '--atomic', 'origin', 'main', tag]).ok) {
  fail(`the push failed. The commit and tag are only on this computer.
Try again: git push --atomic origin main ${tag}
Or undo:   git tag -d ${tag} && git reset --keep HEAD~1`)
}
const release = ['release', 'create', tag, '--verify-tag', '--title', `Prompt Coach ${version}`, '--notes-file', '-']
if (!run('gh', release, { input: notes, stdio: ['pipe', 'inherit', 'inherit'] }).ok) {
  fail(`${tag} is on GitHub, but its release page was not created. Create it with:
gh release create ${tag} --verify-tag --title "Prompt Coach ${version}" --notes "..."`)
}
console.log(`\nReleased ${tag}. Orca checks it before listing it.`)
