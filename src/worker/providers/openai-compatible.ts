// The Chat Completions API that OpenAI, OpenRouter, Groq, Ollama, LM Studio and others share.
import { ProviderError } from '../errors'
import { requestJson } from './http'
import type { Provider } from './types'

const SERVICE = 'The OpenAI-compatible API'
const LOOPBACK = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/

type ChatResponse = {
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[]
}

/** What is wrong with the address, or null when it is safe to call with this key. */
export function baseUrlProblem(baseUrl: string, apiKey: string | null): string | null {
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : null
  if (!url || !/^https?:$/.test(url.protocol)) {
    return 'The base URL must start with https:// or http://.'
  }
  if (url.protocol === 'http:' && apiKey && !LOOPBACK.test(url.hostname)) {
    return 'Use an https:// base URL: over http:// the API key would travel unencrypted.'
  }
  return null
}

export const endpoint = (baseUrl: string, path: string): string => `${baseUrl.replace(/\/+$/, '')}/${path}`

export const bearer = (apiKey: string | null): Record<string, string> =>
  apiKey ? { authorization: `Bearer ${apiKey}` } : {}

export function openaiCompatible(baseUrl: string, apiKey: string | null, model: string): Provider {
  return {
    id: 'openai-compatible',
    model,
    missingSetup: model
      ? baseUrlProblem(baseUrl, apiKey)
      : 'Choose a model for the OpenAI-compatible API in Settings.',
    async complete({ system, user, schema, signal }) {
      const body = {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      }
      const send = (extra: object): Promise<unknown> =>
        requestJson(SERVICE, endpoint(baseUrl, 'chat/completions'), bearer(apiKey), { ...body, ...extra }, signal)

      const format = { type: 'json_schema', json_schema: { name: 'review', strict: true, schema } }
      const response = (await send({ response_format: format }).catch((error: unknown) => {
        // Many servers and models reject a schema; the prompt alone also asks for this JSON.
        if (error instanceof ProviderError && (error.status === 400 || error.status === 422)) {
          return send({})
        }
        throw error
      })) as ChatResponse
      const choice = response.choices?.[0]
      if (choice?.message?.refusal) {
        throw new ProviderError('refused', 'The model declined to review this draft.')
      }
      if (choice?.finish_reason === 'length') {
        throw new ProviderError('bad_response', 'The review was cut off: the draft is too long for this model.')
      }
      return choice?.message?.content ?? ''
    }
  }
}
