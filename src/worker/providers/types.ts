import type { ProviderId } from '../../protocol'
import type { JsonSchema } from '../review-format'

export type CompletionRequest = {
  system: string
  user: string
  /** Enforced by the HTTP APIs; the CLIs rely on the prompt and the tolerant parser. */
  schema: JsonSchema
  signal: AbortSignal
}

export type Provider = {
  readonly id: ProviderId
  readonly model: string
  /** Null when ready to use, otherwise what the person has to set up. */
  readonly missingSetup: string | null
  /** Resolves with the model's raw text; rejects with a ProviderError. */
  complete(request: CompletionRequest): Promise<string>
}
