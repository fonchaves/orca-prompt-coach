// Glossary rules, kept free of the DOM and of storage.
import type { GlossaryCandidate, Review } from '../protocol'

export type GlossaryEntry = GlossaryCandidate & {
  id: string
  createdAt: number
  lastSeenAt: number
  /** How many reviews it came up in. */
  count: number
  /** Saved by hand: the size cap drops these last. */
  pinned: boolean
}

export type GlossarySort = 'frequent' | 'recent'

/** Ignores case, accents, punctuation and articles, so near-identical phrases meet. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:the|an?|os?|as?|um|uma)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function findSimilar(
  entries: readonly GlossaryEntry[],
  { source, target }: Pick<GlossaryCandidate, 'source' | 'target'>
): GlossaryEntry | undefined {
  const same = (a: string, b: string): boolean => normalize(a) !== '' && normalize(a) === normalize(b)
  return (
    entries.find((entry) => same(entry.source, source)) ??
    entries.find((entry) => same(entry.target, target))
  )
}

export function createEntry(candidate: GlossaryCandidate, pinned: boolean, now: number): GlossaryEntry {
  const { source, target, note } = candidate
  return { id: crypto.randomUUID(), source, target, note, createdAt: now, lastSeenAt: now, count: 1, pinned }
}

/**
 * The entries one review adds or changes. Candidates join the glossary; a tip only counts when it
 * is already there, since tips are saved by pinning. An entry counts once per review.
 */
export function entriesFromReview(
  entries: readonly GlossaryEntry[],
  { glossaryCandidates, tips }: Review,
  now: number
): GlossaryEntry[] {
  const changed = new Map<string, GlossaryEntry>()
  const known = [...entries]
  const count = (entry: GlossaryEntry): void => {
    if (!changed.has(entry.id)) {
      changed.set(entry.id, { ...entry, count: entry.count + 1, lastSeenAt: now })
    }
  }
  for (const candidate of glossaryCandidates) {
    const match = findSimilar(known, candidate)
    if (match) {
      count(match)
    } else {
      const entry = createEntry(candidate, false, now)
      known.push(entry)
      changed.set(entry.id, entry)
    }
  }
  for (const { original, improved } of tips) {
    const match = findSimilar(known, { source: original, target: improved })
    if (match) {
      count(match)
    }
  }
  return [...changed.values()]
}

export function sortEntries(entries: readonly GlossaryEntry[], sort: GlossarySort): GlossaryEntry[] {
  return [...entries].sort((a, b) =>
    sort === 'frequent'
      ? b.count - a.count || b.lastSeenAt - a.lastSeenAt
      : b.lastSeenAt - a.lastSeenAt || b.count - a.count
  )
}

export function toMarkdown(entries: readonly GlossaryEntry[]): string {
  const cell = (text: string): string =>
    text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
  return [
    '# Technical English glossary',
    '',
    '| From | Use | Note | Seen |',
    '| --- | --- | --- | --- |',
    ...entries.map(({ source, target, note, count }) => `| ${cell(source)} | ${cell(target)} | ${cell(note)} | ${count} |`),
    ''
  ].join('\n')
}

export function toJson(entries: readonly GlossaryEntry[]): string {
  const rows = entries.map(({ source, target, note, count, pinned, createdAt, lastSeenAt }) => ({
    source,
    target,
    note,
    count,
    pinned,
    createdAt: new Date(createdAt).toISOString(),
    lastSeenAt: new Date(lastSeenAt).toISOString()
  }))
  return `${JSON.stringify(rows, null, 2)}\n`
}
