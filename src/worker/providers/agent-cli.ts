// Runs a locally signed-in agent CLI as a plain text completion, so reviews use the person's own
// subscription. Each one is told to use no tools, and drafts go through stdin, never arguments.
import { PROVIDER_LABELS, type CliProviderId } from '../../protocol'
import { ProviderError } from '../errors'
import { isMissingCommand, run, type Output } from './process'
import type { Provider } from './types'

type Prompt = { system: string; user: string }
/** `error` is what the CLI said went wrong, even when it exited with 0. */
type Reply = { text: string; error?: string; status?: unknown }

type AgentCli = {
  signIn: string
  update: string
  args(model: string, prompt: Prompt): string[]
  /** Defaults to the instructions followed by the draft, for CLIs without a system prompt option. */
  stdin?(prompt: Prompt): string
  parse(stdout: string): Reply
  /** Arguments for a second try when the first failed for a reason that is known to be harmless. */
  retry?(args: string[], error: string): string[] | null
}

function parseObject(json: string): Record<string, any> | null {
  try {
    const value: unknown = JSON.parse(json)
    return typeof value === 'object' && value !== null ? value : null
  } catch {
    return null
  }
}

const string = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Deny rules outrank the person's own allow rules, for this run only. */
const ANTIGRAVITY_SETTINGS = JSON.stringify({
  permissions: {
    deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)']
  }
})

const AGENT_CLIS: Record<CliProviderId, AgentCli> = {
  'claude-cli': {
    signIn: 'claude auth login',
    update: 'claude update',
    args: (model, { system }) => [
      '-p',
      '--model', model,
      '--output-format', 'json',
      '--effort', 'low',
      // No tools, hooks, MCP servers, CLAUDE.md or saved session.
      '--safe-mode',
      '--tools', '',
      '--no-session-persistence',
      '--system-prompt', system
    ],
    stdin: ({ user }) => user,
    parse(stdout) {
      const envelope = parseObject(stdout)
      // An unexpected envelope is passed on as text; the review parser decides.
      const text = string(envelope?.result) || stdout
      return envelope?.is_error === true ? { text, error: text, status: envelope.api_error_status } : { text }
    }
  },
  'codex-cli': {
    signIn: 'codex login',
    update: 'codex update',
    args: (model) => [
      'exec',
      '--model', model,
      '--json',
      '--effort', 'low',
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--no-read-memories',
      '--no-subagents',
      '--web-search', 'disabled',
      '--sandbox', 'read-only',
      ...['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks'].flatMap((feature) => ['--disable', feature]),
      '-'
    ],
    parse(stdout) {
      const reply: Reply = { text: '' }
      for (const line of stdout.split('\n')) {
        const event = parseObject(line)
        if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
          // Earlier messages are progress notes; the last one is the answer.
          reply.text = string(event.item.text)
        } else if (event?.type === 'turn.failed') {
          reply.error = string(event.error?.message)
        }
      }
      return reply
    }
  },
  'antigravity-cli': {
    signIn: 'agy login',
    update: 'agy update',
    args: (model) => [
      '--model', model,
      '--output-format', 'json',
      '--sandbox',
      '--disable-slash-commands',
      '--settings', ANTIGRAVITY_SETTINGS,
      '--effort', 'low'
    ],
    parse(stdout) {
      const envelope = parseObject(stdout)
      const text = string(envelope?.response)
      return envelope?.status === 'SUCCESS' ? { text } : { text, error: string(envelope?.error) }
    },
    // Some of its models have a fixed effort and reject the option before doing any work.
    retry: (args, error) => (/--effort is not supported/i.test(error) ? args.slice(0, -2) : null)
  },
  'copilot-cli': {
    signIn: 'copilot login',
    update: 'copilot update',
    args: (model) => [
      '--silent',
      '--model', model,
      '--available-tools=',
      '--no-custom-instructions',
      '--disable-builtin-mcps',
      '--no-ask-user',
      '--no-auto-update'
    ],
    parse: (stdout) => ({ text: stdout })
  }
}

function toError(id: CliProviderId, detail: string, status: unknown): ProviderError {
  const { signIn, update } = AGENT_CLIS[id]
  const label = PROVIDER_LABELS[id]
  const message = detail.trim().slice(0, 400) || `${label} failed without a message.`
  if (/unknown option|unexpected argument|unknown feature|flag provided but not defined/i.test(detail)) {
    return new ProviderError('cli_outdated', `This ${label} version lacks an option the review needs. Try \`${update}\`. (${message})`)
  }
  if (
    status === 401 ||
    status === 403 ||
    /not (?:logged|signed) in|\/login|unauthorized|authentication|invalid api key/i.test(detail)
  ) {
    return new ProviderError('unauthenticated', `${label} is not signed in. Run \`${signIn}\` in a terminal, or switch provider in Settings. (${message})`)
  }
  if (
    status === 429 ||
    status === 529 ||
    /(?:usage|rate|quota).?limit|hit your .*limit|quota (?:exceeded|exhausted)|resource.exhausted|overloaded/i.test(detail)
  ) {
    return new ProviderError('rate_limited', message)
  }
  return new ProviderError('provider_error', message)
}

export function agentCli(id: CliProviderId, command: string, model: string): Provider {
  const cli = AGENT_CLIS[id]
  const label = PROVIDER_LABELS[id]

  async function start(args: string[], stdin: string, signal: AbortSignal): Promise<Output> {
    try {
      return await run(command, args, stdin, signal)
    } catch (error) {
      signal.throwIfAborted()
      throw isMissingCommand(error)
        ? new ProviderError('cli_missing', `${label} not found at "${command}". Install it, set its path, or switch provider in Settings.`)
        : new ProviderError('provider_error', `Could not start ${label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    id,
    model,
    missingSetup: null,
    async complete({ system, user, signal }) {
      const prompt = { system, user }
      const stdin = cli.stdin?.(prompt) ?? `${system}\n\n${user}`
      let args: string[] | null = cli.args(model, prompt)
      for (;;) {
        const { stdout, stderr, exitCode } = await start(args, stdin, signal)
        const reply = cli.parse(stdout)
        if (exitCode === 0 && reply.error === undefined) {
          return reply.text
        }
        const detail = reply.error || stderr || stdout
        args = cli.retry?.(args, detail) ?? null
        if (!args) {
          throw toError(id, detail, reply.status)
        }
      }
    }
  }
}
