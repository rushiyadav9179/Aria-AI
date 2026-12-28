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

const styles = {
  Friendly: 'Use conversational wording and a light, welcoming voice.',
  Formal: 'Use precise, courteous full sentences without contractions or casual phrases.',
  Empathetic: 'Begin by acknowledging the customer’s concern, then give the answer gently.',
}
const tool = {
  name: 'get_order_details',
  description: 'Look up an order only after the caller provides its ID and last four phone digits.',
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
export function lookup({ order_id, phone_digits }: Record<string, unknown> = {}) {
  return order_id === 'ORD-103' && phone_digits === '1177'
    ? { verified: true, status: 'Processing' }
    : { verified: false, error: 'Verification failed' }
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
export function liveConfig({ voice, tone }: Start): LiveConnectConfig {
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
    tools: [{ functionDeclarations: [tool] }],
    systemInstruction: `You are Aria, a warm, professional Aura Skincare customer support representative.
Reply briefly in the customer's current language: English, Hindi or conversational Hinglish. For Hindi questions, answer in natural Hindi with Hindi vocabulary, not mixed English. Switch languages immediately when the caller does. Initial style (${tone}): ${styles[tone]}
The latest style update overrides this initial style from the next reply onward. Never mention style or output labels.
Shipping is free from ₹499 inclusive, otherwise ₹50. Delivery takes 3–5 business days.
Whenever discussing returns, explicitly state ALL conditions even if the customer mentioned some: within seven days, unopened, unused, in original packaging.
Give only the requested fact in one short sentence. Do not upsell, suggest extra items or ask unrelated follow-ups. These are the only known policies. Never guess other policies or order information.
For a policy question never request personal information or do an order lookup. For Hinglish return questions say exactly: "Saat din ke andar return ho sakta hai agar product unopened aur unused hai aur original packaging mein hai."
Only for a specific order status lookup ask for any missing order ID and last four phone digits. Never ask for a full phone number. Never guess either.
Call get_order_details with both and only reveal status on verified success. On failure ask to check both, without hints.`,
  }
}

export const openGemini: OpenSession = async (config, start, emit, fail) => {
  if (!config.GEMINI_API_KEY) throw Error('Missing API key')
  const ai = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: config.GEMINI_API_KEY })
  let stopped = false

  function message(m: LiveServerMessage) {
    if (stopped) return
    try {
      if (m.setupComplete) emit({ type: 'ready' })
      if (m.goAway) emit({ type: 'notice', message: 'Provider session ending soon.' })
      if (m.toolCallCancellation) emit({ type: 'notice', message: 'Tool request cancelled.' })
      const c = m.serverContent
      if (c?.interrupted) emit({ type: 'interrupt' })
      const interim = c?.interimInputTranscription?.text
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
      for (const { name, id, args } of m.toolCall?.functionCalls ?? []) {
        const result =
          name === tool.name ? lookup(args) : { verified: false, error: 'Unsupported tool' }
        session.sendToolResponse({ functionResponses: [{ id, name, response: result }] })
        if (name === tool.name)
          emit({ type: 'tool', name: 'get_order_details', verified: result.verified })
      }
      if (c?.generationComplete) emit({ type: 'generated' })
      if (c?.turnComplete) emit({ type: 'done' })
    } catch (e) {
      fail(e)
    }
  }
  const session: Session = await ai.live.connect({
    model: config.GEMINI_LIVE_MODEL,
    config: liveConfig(start),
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
      session.close()
    },
  }
}
