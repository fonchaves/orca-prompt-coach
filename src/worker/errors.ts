import type { ErrorCode, Failure } from '../protocol'

export class ProviderError extends Error {
  readonly code: ErrorCode
  /** The HTTP status, when an API answered with one. */
  readonly status: number | undefined
  constructor(code: ErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
    this.status = status
  }
}

export function toFailure(error: unknown): Failure {
  if (error instanceof ProviderError) {
    return { code: error.code, message: error.message }
  }
  return { code: 'provider_error', message: error instanceof Error ? error.message : String(error) }
}

/** Removes secrets a provider may have echoed back, so no key reaches the UI. */
export function redact(text: string, secrets: readonly (string | null | undefined)[]): string {
  let clean = text
  for (const secret of secrets) {
    if (secret) {
      clean = clean.split(secret).join('[redacted]')
    }
  }
  return clean
}
