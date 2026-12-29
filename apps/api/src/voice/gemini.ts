import {
  GoogleGenAI,
  Modality,
  Type,
  StartSensitivity,
  type LiveConnectConfig,
  type LiveServerMessage,
  type Session,
} from '@google/genai'
import type { Start, SupportedTone, VoiceEvent } from '@aria/shared'
import { buildSystemPrompt } from '../intelligence/prompt.js'
import { styles, type Preferences } from '../intelligence/preferences.js'
import { lookupName, MockTools } from '../intelligence/tools.js'
export { lookup } from '../intelligence/tools.js'
import type { Config } from '../env.js'

export interface LiveSession {
  audio(frame: Buffer): void
  tone(tone: SupportedTone): void
  preview(): void
  close(): void
}
export type ProviderEvent =
  Exclude<VoiceEvent, { type: 'status' | 'first' | 'error' }> | { type: 'ready' } | Buffer
export type OpenSession = (
  config: Config,
  start: Start,
  emit: (event: ProviderEvent) => void,
  fail: (reason: unknown) => void,
) => Promise<LiveSession>

const tool = {
  name: lookupName,
  description:
    'Track the caller’s own order only with a caller-supplied ID and last four phone digits. Never for returns, refunds or cancellation.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      order_id: { type: Type.STRING, description: 'Order identifier in ORD-123 format' },
      phone_digits: {
        type: Type.STRING,
        description: 'Last four phone digits, exactly four characters',
      },
    },
    required: ['order_id', 'phone_digits'],
  },
}
export function providerError(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error)
  if (/429|quota|exhausted|rate.limit/i.test(detail))
    return 'Gemini quota or rate limit reached. Check your free allowance before retrying.'
  if (/401|403|api.key|credential|permission.denied/i.test(detail))
    return 'Gemini access failed. Check server credentials and model permissions.'
  if (/404|not.found|unsupported/i.test(detail))
    return 'Gemini model unavailable. Check GEMINI_LIVE_MODEL on the server.'
  return 'Gemini Live connection failed. Check your network and try again.'
}
export function liveConfig(
  { voice, tone, preview }: Start,
  preferences: Omit<Preferences, 'tone'> = {},
): LiveConnectConfig {
  return {
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        prefixPaddingMs: 120,
        silenceDurationMs: 400,
      },
    },
    responseModalities: [Modality.AUDIO],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    tools: preview ? [] : [{ functionDeclarations: [tool] }],
    systemInstruction: buildSystemPrompt({ ...preferences, tone }),
  }
}

const clarification: Partial<Record<NonNullable<MockTools['reason']>, string>> = {
  intent: 'clarify_intent',
  ambiguous: 'confirm_identifier_and_intent',
  identifier: 'ask_order_id',
  suffix: 'ask_last_four',
  incomplete: 'repeat_request',
  expired: 'repeat_request',
  limit: 'stop_verification',
}

export const openGemini: OpenSession = async (config, start, emit, fail) => {
  if (!config.GEMINI_API_KEY) throw Error('Missing API key')
  const ai = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: config.GEMINI_API_KEY })
  let stopped = false
  const startAt = performance.now()
  const trace =
    config.NODE_ENV === 'development'
      ? (category: string) =>
          emit({
            type: 'notice',
            message:
              'Verification +' + Math.round(performance.now() - startAt) + ' ms · ' + category,
          })
      : undefined
  const tools = new MockTools(trace)

  // Live transcripts and function calls are independently delivered. Never
  // block the audio callback or use interim captions to satisfy a lookup.
  type Call = { name?: string; id?: string; args?: Record<string, unknown> }
  let pending: Call | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let consumed = false
  let requestedAt = 0
  function armDeadline() {
    clearTimeout(timer)
    // Allow late fragments a fresh quiet interval, but cap the entire lookup.
    const remaining = 1200 - (performance.now() - requestedAt)
    timer = setTimeout(
      () => {
        try {
          trace?.('deadline · ' + (tools.hasText ? 'evaluate' : 'missing transcript'))
          resolveLookup(!tools.hasText)
        } catch (error) {
          fail(error)
        }
      },
      Math.max(0, Math.min(450, remaining)),
    )
  }
  function clearPending() {
    clearTimeout(timer)
    pending = undefined
    tools.reset()
  }
  function respond({ name, id, args }: Call, reject = false) {
    const result = tools.invoke(start.preview ? undefined : name, reject ? undefined : args)
    const next = tools.reason && clarification[tools.reason]
    const incomplete = !!next && next !== 'stop_verification'
    const response =
      next && name === lookupName && !result.verified
        ? {
            verified: false,
            error: incomplete ? 'Verification incomplete' : 'Verification failed',
            next,
          }
        : result
    session.sendToolResponse({ functionResponses: [{ id, name, response }] })
    if (name === tool.name)
      emit({ type: 'tool', name: lookupName, verified: result.verified, incomplete })
  }
  function resolveLookup(reject = false) {
    if (!pending || stopped) return
    const call = pending
    pending = undefined
    clearTimeout(timer)
    consumed = true
    trace?.('lookup waited ' + Math.round(performance.now() - requestedAt) + ' ms')
    respond(call, reject)
  }
  function message(m: LiveServerMessage) {
    if (stopped) return
    try {
      if (m.setupComplete) emit({ type: 'ready' })
      if (m.goAway) emit({ type: 'notice', message: 'Provider session ending soon.' })
      if (m.toolCallCancellation) {
        clearPending()
        consumed = false
        emit({ type: 'notice', message: 'Tool request cancelled.' })
      }
      const c = m.serverContent
      if (c?.interrupted) {
        clearPending()
        consumed = false
        emit({ type: 'interrupt' })
      }
      if (c?.inputTranscription && consumed) trace?.('transcript ignored after tool result')
      if (c?.inputTranscription && !consumed) {
        tools.input(c.inputTranscription.text ?? '', c.inputTranscription.finished)
        if (pending && tools.finalized) resolveLookup()
        else if (pending && c.inputTranscription.text) armDeadline()
      }
      const interim = c?.interimInputTranscription?.text
      if (interim) {
        trace?.('transcript interim ignored')
        if (pending) armDeadline()
      }
      if (interim) emit({ type: 'transcript', speaker: 'customer', partial: true, text: interim })
      if (c?.inputTranscription?.text)
        emit({
          type: 'transcript',
          speaker: 'customer',
          partial: false,
          text: c.inputTranscription.text,
        })
      if (c?.outputTranscription?.text)
        emit({
          type: 'transcript',
          speaker: 'aria',
          partial: false,
          text: c.outputTranscription.text,
        })
      for (const { inlineData } of c?.modelTurn?.parts ?? []) {
        if (inlineData?.mimeType?.startsWith('audio/pcm') && inlineData.data)
          emit(Buffer.from(inlineData.data, 'base64'))
      }
      const calls = m.toolCall?.functionCalls ?? []
      for (const call of calls) {
        if (m.toolCallCancellation?.ids?.includes(call.id ?? '') || c?.interrupted) continue
        if (
          start.preview ||
          consumed ||
          pending ||
          calls.length !== 1 ||
          call.name !== lookupName
        ) {
          resolveLookup(true)
          consumed = true
          respond(call, true)
          continue
        }
        pending = call
        requestedAt = performance.now()
        trace?.('lookup requested')
        if (tools.finalized) resolveLookup()
        else armDeadline()
      }
      if (c?.generationComplete) emit({ type: 'generated' })
      if (c?.turnComplete) {
        resolveLookup(true)
        tools.endTurn()
        consumed = false
        emit({ type: 'done' })
      }
    } catch (e) {
      fail(e)
    }
  }
  const session: Session = await ai.live.connect({
    model: config.GEMINI_LIVE_MODEL,
    config: liveConfig(start, { language: config.ARIA_LANGUAGE }),
    callbacks: {
      onmessage: (m) => setImmediate(() => message(m)),
      onerror: (e) => {
        if (!stopped) fail(e.message)
      },
      onclose: (e) => {
        if (!stopped) fail(e.reason)
      },
    },
  })
  return {
    audio: (b) =>
      session.sendRealtimeInput({
        audio: { data: b.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
      }),
    preview: () =>
      session.sendRealtimeInput({
        text: 'Say only: Hello, I am Aria from Aura Skincare. How can I help you today?',
      }),
    tone: (t) =>
      session.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [
              {
                text:
                  'Style update for all subsequent answers: ' +
                  styles[t] +
                  ' Wait silently for my next question.',
              },
            ],
          },
        ],
        turnComplete: false,
      }),
    close() {
      stopped = true
      clearPending()
      session.close()
    },
  }
}
