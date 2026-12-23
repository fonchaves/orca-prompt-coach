import type { ErrorCode } from '../../protocol'
import { ProviderError } from '../errors'

function codeForStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) {
    return 'unauthenticated'
  }
  return status === 429 || status === 529 ? 'rate_limited' : 'provider_error'
}

type ErrorBody = { error?: { message?: unknown } | string }

/** A POST when there is a body, a GET otherwise. */
export async function requestJson(
  service: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal
): Promise<unknown> {
  let status: number
  let ok: boolean
  let raw: string
  try {
    const response = await fetch(url, {
      ...(body === undefined
        ? { headers }
        : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
      // `fetch` keeps custom headers across a redirect, which could hand the key to another host.
      redirect: 'error',
      signal
    })
    status = response.status
    ok = response.ok
    raw = await response.text()
  } catch (error) {
    signal.throwIfAborted()
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
    throw new ProviderError('network', `Could not reach ${service}.${cause ? ` ${cause}` : ''}`)
  }
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Reported below: by status for a failure, as a bad response otherwise.
  }
  if (!ok) {
    const error = (parsed as ErrorBody | null)?.error
    const detail = typeof error === 'string' ? error : error?.message
    const message = typeof detail === 'string' ? detail : 'No details given.'
    // Gemini answers 400, not 401, for a wrong key.
    const code = /api key not valid/i.test(message) ? 'unauthenticated' : codeForStatus(status)
    throw new ProviderError(code, `${service} answered ${status}: ${message}`, status)
  }
  if (parsed === null) {
    throw new ProviderError('bad_response', `${service} sent a response that is not JSON.`)
  }
  return parsed
}
