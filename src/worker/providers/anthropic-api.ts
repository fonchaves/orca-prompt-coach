import { ProviderError } from '../errors'
import { requestJson } from './http'
import type { Provider } from './types'

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1'
export const anthropicHeaders = (apiKey: string): Record<string, string> => ({
  'x-api-key': apiKey,
  'anthropic-version': '2026-10-21'
})

type MessageResponse = {
  stop_reason?: string
  content?: { type: string; text?: string }[]
}

/** Haiku 4.5, Sonnet 4.5 and Claude 3 models reject the `effort` setting. */
const supportsEffort = (model: string): boolean => !/claude-3|(?:haiku|sonnet)-4(?:-5|-0|-2|$)/.test(model)

export function anthropicApi(apiKey: string | null, model: string): Provider {
  return {
    id: 'anthropic-api',
    model,
    missingSetup: apiKey ? null : 'Add an Anthropic API key in Settings.',
    async complete({ system, user, schema, signal }) {
      const response = (await requestJson(
        'Anthropic API',
        `${ANTHROPIC_BASE_URL}/messages`,
        anthropicHeaders(apiKey ?? ''),
        {
          model,
          max_tokens: 16_000,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: {
            format: { type: 'json_schema', schema },
            ...(supportsEffort(model) ? { effort: 'low' } : {})
          }
        },
        signal
      )) as MessageResponse
      if (response.stop_reason === 'refusal') {
        throw new ProviderError('refused', 'Claude declined to review this draft.')
      }
      if (response.stop_reason === 'max_tokens') {
        throw new ProviderError('bad_response', 'The review was cut off: the draft is too long.')
      }
      // Thinking blocks may come first, so blocks are read by type, not by position.
      return (response.content ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text ?? '')
        .join('')
    }
  }
}
