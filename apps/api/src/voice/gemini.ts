import type { Store } from '../intelligence/store.js'
import {
  GoogleGenAI,
  Modality,
  type FunctionCall,
  StartSensitivity,
  type LiveConnectConfig,
  type LiveServerMessage,
  type Session,
} from '@google/genai'
import { toolNames } from '@aria/shared'
import type { Start, SupportedTone, VoiceEvent } from '@aria/shared'
import { buildSystemPrompt } from '../intelligence/prompt.js'
import { styles, type Preferences } from '../intelligence/preferences.js'
import { declarations, ToolSession } from '../intelligence/executor.js'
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
  preferences?: Omit<Preferences, 'tone'>,
  store?: Store,
) => Promise<LiveSession>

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
    tools: preview ? [] : [{ functionDeclarations: declarations }],
    systemInstruction: buildSystemPrompt({ ...preferences, tone }),
  }
}

export const openGemini: OpenSession = async (config, start, emit, fail, preferences, store) => {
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
  const tools = new ToolSession(store, trace)
  let epoch = 0

  // Live transcripts and function calls are independently delivered. Never
  // block the audio callback or use interim captions to satisfy a lookup.
  type Call = FunctionCall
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
          trace?.('deadline · ' + (tools.evidence.hasText ? 'evaluate' : 'missing transcript'))
          resolveLookup()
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
    epoch++
    tools.reset()
  }
  async function respond(call: Call, reject = false, started = performance.now()) {
    const { name, id } = call
    const generation = epoch
    try {
      if (start.preview) return
      const { result, handoff, durationMs } = await tools.execute(call, reject, started)
      if (stopped || generation !== epoch) return
      session.sendToolResponse({ functionResponses: [{ id, name, response: { ...result } }] })
      const known = toolNames.safeParse(name)
      if (known.success)
        emit({
          type: 'tool',
          name: known.data,
          verified: result.verified,
          incomplete: result.outcome === 'verification_incomplete',
          outcome: result.outcome,
          durationMs: Math.round(durationMs),
          order: result.order,
          status: result.status,
          handoff,
        })
    } catch (e) {
      if (!stopped) fail(e)
    }
  }
  function resolveLookup(reject = false) {
    if (!pending || stopped) return
    const call = pending
    pending = undefined
    clearTimeout(timer)
    consumed = true
    trace?.('lookup waited ' + Math.round(performance.now() - requestedAt) + ' ms')
    void respond(call, reject, requestedAt)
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
      if (c?.inputTranscription?.text && consumed) {
        tools.reset()
        trace?.('late transcript invalidated authorization')
      }
      if (c?.inputTranscription && !consumed) {
        tools.input(c.inputTranscription.text ?? '', c.inputTranscription.finished)
        if (pending && tools.ready(pending.name)) resolveLookup()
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
      if (c?.outputTranscription?.text) tools.output(c.outputTranscription.text)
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
          !toolNames.safeParse(call.name).success
        ) {
          resolveLookup(true)
          consumed = true
          void respond(call, true)
          continue
        }
        pending = call
        requestedAt = performance.now()
        trace?.('lookup requested')
        if (tools.ready(call.name)) resolveLookup()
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
    config: liveConfig(start, preferences ?? { language: config.ARIA_LANGUAGE }),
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
