import { ProviderError } from '../errors'
import { requestJson } from './http'
import type { Provider } from './types'

export const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

type GenerateResponse = {
  candidates?: {
    finishReason?: string
    content?: { parts?: { text?: string; thought?: boolean }[] }
  }[]
  promptFeedback?: { blockReason?: string }
}

/** Gemini 2.x and older reject `thinkingLevel`; an alias does not say what it points at. */
const supportsThinkingLevel = (model: string): boolean => /^gemini-(?:[3-9]|\d{2,})\b/.test(model)

export function geminiApi(apiKey: string | null, modelName: string): Provider {
  const model = modelName.replace(/^models\//, '')
  return {
    id: 'gemini-api',
    model,
    missingSetup: apiKey ? null : 'Add a Gemini API key in Settings.',
    async complete({ system, user, schema, signal }) {
      const response = (await requestJson(
        'Gemini API',
        `${GEMINI_MODELS_URL}/${encodeURIComponent(model)}:generateContent`,
        // In a header, not the query string, so the key never shows up in a URL.
        { 'x-goog-api-key': apiKey ?? '' },
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            ...(supportsThinkingLevel(model) ? { thinkingConfig: { thinkingLevel: 'low' } } : {})
          }
        },
        signal
      )) as GenerateResponse
      const candidate = response.candidates?.[0]
      const text = (candidate?.content?.parts ?? [])
        .filter((part) => !part.thought)
        .map((part) => part.text ?? '')
        .join('')
      if (candidate?.finishReason === 'MAX_TOKENS') {
        throw new ProviderError('bad_response', 'The review was cut off: the draft is too long.')
      }
      if (!text) {
        const reason = response.promptFeedback?.blockReason ?? candidate?.finishReason ?? 'no text'
        throw new ProviderError('refused', `Gemini returned no review (${reason}).`)
      }
      return text
    }
  }
}
