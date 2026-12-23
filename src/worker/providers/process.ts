// Runs a command-line tool to completion: no shell, bounded output, and killed when aborted.
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const KILL_GRACE_MS = 1_000
const MAX_OUTPUT_CHARS = 5_000_000

/** Keys here would move a CLI from the person's subscription to API billing. */
const API_KEY_VARIABLES = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY'
]

/** Orca started from the Dock may not have the shell's PATH, so common install folders are added. */
function childEnvironment(): NodeJS.ProcessEnv {
  const home = homedir()
  const extra = [
    join(home, '.local/bin'),
    join(home, '.claude/local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(process.platform === 'darwin' ? ['/Applications/Orca.app/Contents/Resources/bin'] : [])
  ]
  const env: NodeJS.ProcessEnv = { ...process.env }
  env.PATH = [env.PATH, ...extra].filter(Boolean).join(delimiter)
  for (const name of API_KEY_VARIABLES) {
    delete env[name]
  }
  return env
}

export type Output = { stdout: string; stderr: string; exitCode: number | null }

/** Rejects with the spawn error when the command cannot start, or with the abort reason. */
export async function run(command: string, args: string[], stdin: string, signal: AbortSignal): Promise<Output> {
  // New, empty and private: agent CLIs read instruction files such as AGENTS.md from their
  // folder, and other people can write to a shared temp folder.
  const folder = await mkdtemp(join(tmpdir(), 'prompt-coach-'))
  try {
    return await runIn(folder, command, args, stdin, signal)
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}

function runIn(folder: string, command: string, args: string[], stdin: string, signal: AbortSignal): Promise<Output> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    // No shell, so nothing in the arguments is interpreted.
    const child = spawn(command.replace(/^~(?=[/\\])/, homedir()), args, {
      cwd: folder,
      env: childEnvironment(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    let stdout = ''
    let stderr = ''
    let killTimer: NodeJS.Timeout | undefined

    const stop = (): void => {
      child.kill('SIGTERM')
      killTimer ??= setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
    }
    signal.addEventListener('abort', stop, { once: true })
    const cleanUp = (): void => {
      clearTimeout(killTimer)
      signal.removeEventListener('abort', stop)
    }

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > MAX_OUTPUT_CHARS) {
        stop()
      }
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-10_000)
    })
    // The tool may exit before reading its input; its exit is what gets reported.
    child.stdin.on('error', () => {})
    child.on('error', (error) => {
      cleanUp()
      reject(error)
    })
    // `close` rather than `exit`: an aborted run settles only once the process is gone.
    child.on('close', (exitCode) => {
      cleanUp()
      if (signal.aborted) {
        reject(signal.reason)
        return
      }
      resolve({ stdout, stderr, exitCode })
    })
    child.stdin.end(stdin)
  })
}

export function isMissingCommand(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'EACCES'
}
