// Auto-copy runs after a review ends, when the panel no longer has the recent click that Orca
// requires for a copy, so the worker does it with the system's own tool.
import { spawn } from 'node:child_process'

const COMMANDS: Partial<Record<NodeJS.Platform, string>> = { darwin: '/usr/bin/pbcopy' }

/** False when this system has no supported tool or it fails; the panel then offers its button. */
export function writeClipboard(text: string): Promise<boolean> {
  const command = COMMANDS[process.platform]
  if (!command) {
    return Promise.resolve(false)
  }
  return new Promise((resolve) => {
    const child = spawn(command, [], {
      // Without a UTF-8 locale pbcopy garbles accented text.
      env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 3_000
    })
    child.on('error', () => resolve(false))
    child.on('close', (code) => resolve(code === 0))
    child.stdin.on('error', () => {})
    child.stdin.end(text)
  })
}
