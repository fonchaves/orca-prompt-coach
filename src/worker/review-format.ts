// The JSON the model must return: its schema, and a parser that tolerates fences and prose.
import {
  TIP_CATEGORIES,
  type Ambiguity,
  type GlossaryCandidate,
  type Review,
  type Tip,
  type TipCategory
} from '../protocol'
import { ProviderError } from './errors'

const MAX_TIPS = 3

export type JsonSchema = Record<string, unknown>

const text = { type: 'string' }
const listOf = (properties: Record<string, unknown>): JsonSchema => ({
  type: 'array',
  items: objectOf(properties)
})
function objectOf(properties: Record<string, unknown>): JsonSchema {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false
  }
}

export const REVIEW_SCHEMA: JsonSchema = objectOf({
  improvedPrompt: text,
  ambiguities: listOf({ snippet: text, issue: text, suggestion: text }),
  tips: listOf({
    original: text,
    improved: text,
    reason: text,
    category: { type: 'string', enum: [...TIP_CATEGORIES] }
  }),
  glossaryCandidates: listOf({ source: text, target: text, note: text })
})

type JsonObject = Record<string, unknown>
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function tryParse(candidate: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(candidate)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** The end of the object that opens at `start`, skipping braces inside JSON strings. */
function objectEnd(source: string, start: number): number {
  let depth = 0
  let inString = false
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (inString) {
      if (char === '\\') {
        index += 1
      } else if (char === '"') {
        inString = false
      }
    } else if (char === '"') {
      inString = true
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        return index + 1
      }
    }
  }
  return -1
}

/** Finds the first JSON object that satisfies `accept`, whatever surrounds it. */
export function extractJsonObject(
  raw: string,
  accept: (value: JsonObject) => boolean = () => true
): JsonObject | null {
  const whole = tryParse(raw.trim())
  if (whole && accept(whole)) {
    return whole
  }
  // Bounded, so a reply full of stray braces cannot stall the worker.
  let tries = 0
  for (let at = raw.indexOf('{'); at !== -1 && tries < 50; at = raw.indexOf('{', at + 1)) {
    tries += 1
    const end = objectEnd(raw, at)
    const value = end === -1 ? null : tryParse(raw.slice(at, end))
    if (value && accept(value)) {
      return value
    }
  }
  return null
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const items = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : [])

function toCategory(value: unknown): TipCategory {
  const name = str(value).toLowerCase()
  return TIP_CATEGORIES.find((category) => category === name) ?? 'phrasing'
}

export function parseReview(raw: string): Review {
  const value = extractJsonObject(raw, (candidate) => str(candidate.improvedPrompt) !== '')
  if (!value) {
    throw new ProviderError('bad_response', 'The model did not return the expected JSON review.')
  }
  const ambiguities: Ambiguity[] = items(value.ambiguities)
    .map((item) => ({
      snippet: str(item.snippet),
      issue: str(item.issue),
      suggestion: str(item.suggestion)
    }))
    .filter((item) => item.issue || item.suggestion)
  const tips: Tip[] = items(value.tips)
    .map((item) => ({
      original: str(item.original),
      improved: str(item.improved),
      reason: str(item.reason),
      category: toCategory(item.category)
    }))
    .filter((item) => item.original && item.improved && item.original !== item.improved)
    .slice(0, MAX_TIPS)
  const glossaryCandidates: GlossaryCandidate[] = items(value.glossaryCandidates)
    .map((item) => ({ source: str(item.source), target: str(item.target), note: str(item.note) }))
    // A term that was already right teaches nothing.
    .filter((item) => item.source && item.target && item.source.toLowerCase() !== item.target.toLowerCase())
  return { improvedPrompt: str(value.improvedPrompt), ambiguities, tips, glossaryCandidates }
}
