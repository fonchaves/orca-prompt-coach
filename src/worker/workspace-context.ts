// Compact, non-sensitive hints about the focused workspace: names only, never file contents.
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkspaceContext } from '../protocol'

const CONTEXT_TIMEOUT_MS = 2_000
const MAX_ACTIVE_FILES = 20

const ROOT_MARKERS: Record<string, string> = {
  'package.json': 'Node.js',
  'tsconfig.json': 'TypeScript',
  'deno.json': 'Deno',
  'Cargo.toml': 'Rust',
  'go.mod': 'Go',
  'pyproject.toml': 'Python',
  'requirements.txt': 'Python',
  Gemfile: 'Ruby',
  'composer.json': 'PHP',
  'pom.xml': 'Java',
  'build.gradle': 'Gradle',
  'build.gradle.kts': 'Kotlin',
  'Package.swift': 'Swift',
  'pubspec.yaml': 'Flutter',
  'mix.exs': 'Elixir',
  'orca-plugin.json': 'Orca plugin',
  Dockerfile: 'Docker',
  supabase: 'Supabase'
}

const PACKAGE_MARKERS: Record<string, string> = {
  next: 'Next.js',
  react: 'React',
  'react-native': 'React Native',
  expo: 'Expo',
  vue: 'Vue',
  nuxt: 'Nuxt',
  svelte: 'Svelte',
  '@angular/core': 'Angular',
  astro: 'Astro',
  electron: 'Electron',
  express: 'Express',
  fastify: 'Fastify',
  hono: 'Hono',
  '@nestjs/core': 'NestJS',
  tailwindcss: 'Tailwind CSS',
  prisma: 'Prisma',
  'drizzle-orm': 'Drizzle',
  vite: 'Vite',
  vitest: 'Vitest',
  jest: 'Jest',
  '@playwright/test': 'Playwright'
}

const SENSITIVE_NAME = /(?:^|\/)(?:\.env|\.ssh|\.aws|id_[a-z0-9]+$)|\.(?:pem|key|p12|pfx)$|secret|credential|password/i

/** One short line: names come from the repository and end up in a prompt. */
function clean(value: string, max = 120): string {
  return value.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

async function detectStack(root: string): Promise<string[]> {
  const stack = new Set<string>()
  const names = new Set(await readdir(root))
  for (const [file, label] of Object.entries(ROOT_MARKERS)) {
    if (names.has(file)) {
      stack.add(label)
    }
  }
  if (names.has('package.json')) {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, unknown>
        devDependencies?: Record<string, unknown>
      }
      const packages = { ...manifest.dependencies, ...manifest.devDependencies }
      for (const [name, label] of Object.entries(PACKAGE_MARKERS)) {
        if (Object.hasOwn(packages, name)) {
          stack.add(label)
        }
      }
    } catch {
      // A package.json being edited may not parse; the other hints still help.
    }
  }
  return [...stack]
}

function changedFiles(root: string, signal: AbortSignal): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'],
      { cwd: root, signal, maxBuffer: 1_000_000 },
      (error, stdout) => {
        const files = error ? [] : stdout.split('\0').map((line) => line.slice(3)).filter(Boolean)
        resolve(
          files
            .filter((file) => !SENSITIVE_NAME.test(file))
            .slice(0, MAX_ACTIVE_FILES)
            .map((file) => clean(file, 200))
        )
      }
    )
  })
}

type LocalWorkspace = { path: string; project: string | null }

/** The focused workspace's folder, when it is on this machine and can be told apart. */
async function findLocalWorkspace(
  orca: OrcaWorkerApi,
  focused: { workspaceId?: string; displayName: string; branch: string },
  signal: AbortSignal
): Promise<LocalWorkspace | null> {
  if (!orca.host.has('workspace.list')) {
    return null
  }
  const { workspaces } = await orca.host.call('workspace.list', {}, { signal })
  const byName = workspaces.filter(
    (row) => row.name === focused.displayName && (row.branch ?? '') === focused.branch
  )
  const row =
    workspaces.find((candidate) => candidate.id === focused.workspaceId) ??
    (byName.length === 1 ? byName[0] : undefined)
  if (!row || (row.hostId !== null && row.hostId !== 'local') || /^[\\/]{2}wsl/i.test(row.path)) {
    return null
  }
  return { path: row.path, project: row.project ?? null }
}

async function collect(orca: OrcaWorkerApi, signal: AbortSignal): Promise<WorkspaceContext | null> {
  const focused = await orca.host.call('workspace.readContext', {}, { signal })
  if (!focused) {
    return null
  }
  const context: WorkspaceContext = {
    name: clean(focused.displayName),
    branch: clean(focused.branch) || null,
    project: null,
    stack: [],
    activeFiles: []
  }
  try {
    const local = await findLocalWorkspace(orca, focused, signal)
    if (local) {
      context.project = local.project ? clean(local.project) : null
      const [stack, activeFiles] = await Promise.all([
        detectStack(local.path).catch(() => []),
        changedFiles(local.path, signal)
      ])
      context.stack = stack
      context.activeFiles = activeFiles
    }
  } catch {
    // The name and branch alone are still worth sending.
  }
  return context
}

/** Null when unsupported, unfocused, slow or failing: context never holds up a review. */
export async function readWorkspaceContext(
  orca: OrcaWorkerApi,
  signal: AbortSignal
): Promise<WorkspaceContext | null> {
  if (!orca.host.has('workspace.readContext')) {
    return null
  }
  const limit = AbortSignal.any([signal, AbortSignal.timeout(CONTEXT_TIMEOUT_MS)])
  const expired = new Promise<null>((resolve) => {
    limit.addEventListener('abort', () => resolve(null), { once: true })
  })
  return Promise.race([collect(orca, limit).catch(() => null), expired])
}
