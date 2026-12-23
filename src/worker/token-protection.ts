// Deterministic check that the rewrite kept every token a coding agent reads literally.
import type { ProtectedToken, TokenCheck, TokenKind } from '../protocol'

const SEGMENT = String.raw`(?:[\p{L}\p{N}_.\-*@+~{},]|\[[\w.\-]+\]|\([\w.\-]+\))`
const FENCE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n(?:[\s\S]*?\n)?[ \t]*\1[ \t]*$/gm
const INLINE_CODE = /(?<!`)(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/g
const MENTION = new RegExp(String.raw`(?<![\p{L}\p{N}_@./\-])@(?:${SEGMENT}|[/:#])+`, 'gu')
const PATH = new RegExp(
  String.raw`(?<![\p{L}\p{N}_@/.~\-*])(?:(?:~|\.{1,2})?/${SEGMENT}+(?:/${SEGMENT}+)*|${SEGMENT}+(?:/${SEGMENT}+)+)/?`,
  'gu'
)
const FILE_NAME =
  /(?<![\w/.@-])[\w.-]*\w\.(?:tsx?|jsx|mjs|cjs|json|ya?ml|toml|md|mdx|css|scss|html|py|rb|go|rs|java|kt|swift|php|cs|sql|sh|env|lock|vue|svelte)\b/g
const FLAG = /(?<![\w-])--[a-zA-Z][\w-]*(?:=[^\s,;)"'`]+)?/g
const ENV_VAR = /(?<![\w])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g
const SNAKE_CASE = /(?<![\w])[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g
const CAMEL_CASE = /(?<![\w])[a-z][a-z0-9]*(?:[A-Z][a-z0-9]+)+\b/g

function trimTrailing(text: string): string {
  let trimmed = text.replace(/[.,;:!?]+$/, '')
  // Prose often wraps a token in brackets: drop a closing one that was never opened.
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
    while (trimmed.endsWith(close) && trimmed.split(close).length > trimmed.split(open).length) {
      trimmed = trimmed.slice(0, -1).replace(/[.,;:!?]+$/, '')
    }
  }
  return trimmed
}

/** Tells `src/a.ts`, `./run` and `src/*` from prose such as `and/or` or `client/server`. */
function looksLikePath(text: string): boolean {
  return /^(?:~|\.{1,2})?\/[\p{L}\p{N}_.[(*]/u.test(text) || text.includes('*') || /\.[a-zA-Z]\w*$/.test(text)
}

export function extractProtectedTokens(source: string): ProtectedToken[] {
  let rest = source.replace(/\r\n/g, '\n')
  const found = new Map<string, ProtectedToken>()

  const take = (
    kind: TokenKind,
    pattern: RegExp,
    clean: (text: string) => string = (text) => text,
    accept: (text: string) => boolean = () => true
  ): void => {
    rest = rest.replace(pattern, (match) => {
      const text = clean(match)
      if (text.length < 2 || !accept(text)) {
        return match
      }
      found.set(text, { kind, text })
      // Blanked so that later patterns never match inside a token already taken.
      return ' '.repeat(match.length)
    })
  }

  take('code-block', FENCE, (text) => text.trim())
  take('code', INLINE_CODE)
  take('url', URL_PATTERN, trimTrailing)
  take('mention', MENTION, trimTrailing)
  take('path', PATH, trimTrailing, looksLikePath)
  take('path', FILE_NAME)
  take('flag', FLAG, trimTrailing)
  take('identifier', ENV_VAR)
  take('identifier', SNAKE_CASE)
  take('identifier', CAMEL_CASE)
  return [...found.values()]
}

const WORD = /[\p{L}\p{N}_]/u

/** `@src/a.ts` must not count as kept when the rewrite says `@src/a.tsx`. */
function isWholeMatch(kind: TokenKind, text: string, start: number, length: number): boolean {
  const before = text[start - 1] ?? ''
  const after = text[start + length] ?? ''
  const afterNext = text[start + length + 1] ?? ''
  if (WORD.test(before) || WORD.test(after)) {
    return false
  }
  if (kind === 'identifier') {
    return true
  }
  if (kind === 'flag') {
    return before !== '-' && after !== '-'
  }
  return !/[@/.\-]/.test(before) && !(/[/.\-]/.test(after) && WORD.test(afterNext))
}

function contains(text: string, token: ProtectedToken): boolean {
  if (token.kind === 'code' || token.kind === 'code-block') {
    return text.includes(token.text)
  }
  for (let at = text.indexOf(token.text); at !== -1; at = text.indexOf(token.text, at + 1)) {
    if (isWholeMatch(token.kind, text, at, token.text.length)) {
      return true
    }
  }
  return false
}

export function checkProtectedTokens(draft: string, improvedPrompt: string): TokenCheck {
  const tokens = extractProtectedTokens(draft)
  const improved = improvedPrompt.replace(/\r\n/g, '\n')
  return { checked: tokens.length, missing: tokens.filter((token) => !contains(improved, token)) }
}
