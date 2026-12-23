import type { OrcaWorkerApi } from 'orca/worker'
import {
  MAX_DRAFT_BYTES,
  type ConnectionResult,
  type FailedAttempt,
  type ProviderId,
  type ReviewResult,
  type Settings
} from '../protocol'
import { ProviderError, redact, toFailure } from './errors'
import { buildSystemPrompt, buildUserMessage } from './prompt'
import { agentCli } from './providers/agent-cli'
import { anthropicApi } from './providers/anthropic-api'
import { geminiApi } from './providers/gemini-api'
import { openaiCompatible } from './providers/openai-compatible'
import type { CompletionRequest, Provider } from './providers/types'
import { extractJsonObject, parseReview, REVIEW_SCHEMA } from './review-format'
import type { ApiKeys, SettingsStore } from './settings'
import { checkProtectedTokens } from './token-protection'
import { readWorkspaceContext } from './workspace-context'

function createProvider(id: ProviderId, settings: Settings, keys: ApiKeys): Provider {
  const model = settings.models[id]
  switch (id) {
    case 'anthropic-api':
      return anthropicApi(keys[id], model)
    case 'gemini-api':
      return geminiApi(keys[id], model)
    case 'openai-compatible':
      return openaiCompatible(settings.openaiBaseUrl, keys[id], model)
    default:
      return agentCli(id, settings.commands[id], model)
  }
}

/** One provider call under the time limit; anything it rejects with is a ProviderError. */
async function attempt<T>(
  provider: Provider,
  settings: Settings,
  keys: ApiKeys,
  request: Omit<CompletionRequest, 'signal'>,
  signal: AbortSignal,
  parse: (raw: string) => T
): Promise<T> {
  if (provider.missingSetup) {
    throw new ProviderError('not_configured', provider.missingSetup)
  }
  const timeout = AbortSignal.timeout(settings.timeoutSeconds * 1_000)
  try {
    return parse(await provider.complete({ ...request, signal: AbortSignal.any([signal, timeout]) }))
  } catch (error) {
    if (signal.aborted) {
      throw new ProviderError('cancelled', 'Review cancelled.')
    }
    if (timeout.aborted) {
      throw new ProviderError('timeout', `No answer within ${settings.timeoutSeconds} s.`)
    }
    const failure = toFailure(error)
    throw new ProviderError(failure.code, redact(failure.message, Object.values(keys)))
  }
}

export async function reviewDraft(
  orca: OrcaWorkerApi,
  store: SettingsStore,
  draft: string,
  signal: AbortSignal
): Promise<ReviewResult> {
  if (!draft.trim() || Buffer.byteLength(draft) > MAX_DRAFT_BYTES) {
    const message = draft.trim() ? 'The draft is too long to review.' : 'Write a draft first.'
    return { ok: false, error: { code: 'provider_error', message }, attempts: [] }
  }
  const startedAt = Date.now()
  const [settings, keys] = await Promise.all([store.load(), store.keys()])
  const context = settings.attachWorkspaceContext ? await readWorkspaceContext(orca, signal) : null
  const request = {
    system: buildSystemPrompt(context),
    user: buildUserMessage(draft),
    schema: REVIEW_SCHEMA
  }

  const providers = [createProvider(settings.primary, settings, keys)]
  if (settings.fallbackEnabled && settings.fallback !== settings.primary) {
    const fallback = createProvider(settings.fallback, settings, keys)
    if (!fallback.missingSetup) {
      providers.push(fallback)
    }
  }

  const failedAttempts: FailedAttempt[] = []
  for (const provider of providers) {
    try {
      const review = await attempt(provider, settings, keys, request, signal, parseReview)
      const durationMs = Date.now() - startedAt
      orca.log(`review ok: provider=${provider.id} durationMs=${durationMs} failedBefore=${failedAttempts.length}`)
      return {
        ok: true,
        review,
        meta: {
          provider: provider.id,
          model: provider.model,
          fallbackUsed: failedAttempts.length > 0,
          durationMs,
          failedAttempts,
          workspace: context?.name ?? null
        },
        tokenCheck: checkProtectedTokens(draft, review.improvedPrompt)
      }
    } catch (error) {
      const failure = toFailure(error)
      // The code only: a provider's message can quote the draft or a key.
      orca.log(`review failed: provider=${provider.id} code=${failure.code}`)
      if (failure.code === 'cancelled') {
        return { ok: false, error: failure, attempts: failedAttempts }
      }
      failedAttempts.push({ provider: provider.id, ...failure })
    }
  }
  const { code, message } = failedAttempts[0]!
  return { ok: false, error: { code, message }, attempts: failedAttempts }
}

export async function testProvider(
  store: SettingsStore,
  id: ProviderId,
  signal: AbortSignal
): Promise<ConnectionResult> {
  const [settings, keys] = await Promise.all([store.load(), store.keys()])
  const provider = createProvider(id, settings, keys)
  const startedAt = Date.now()
  try {
    await attempt(
      provider,
      settings,
      keys,
      {
        system: 'This is a connection test. Return only the JSON object {"ok": true}.',
        user: 'Return {"ok": true}.',
        schema: {
          type: 'object',
          properties: { ok: { type: 'boolean' } },
          required: ['ok'],
          additionalProperties: false
        }
      },
      signal,
      (raw) => {
        if (!extractJsonObject(raw)) {
          throw new ProviderError('bad_response', 'Connected, but the model did not return JSON.')
        }
      }
    )
    return { ok: true, provider: id, model: provider.model, durationMs: Date.now() - startedAt }
  } catch (error) {
    return { ok: false, provider: id, error: toFailure(error) }
  }
}
