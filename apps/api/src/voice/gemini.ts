import { CallMemory } from './memory.js'
import { policyQuestion } from '../intelligence/tools.js'
import { digitCount } from '../intelligence/evidence.js'
import { randomUUID } from 'node:crypto'
import { generalReply, policyFallback, reply, replyLanguage, streamableTurn } from './replies.js'
import type { Assistance, SupportedLanguage } from '@aria/shared'
import type { Result, Store } from '../intelligence/store.js'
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
import { declarations, declines, ToolSession } from '../intelligence/executor.js'
import type { Config } from '../env.js'

export interface LiveSession {
  notice?(text: string): void
  assist?(request: Assistance): void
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
  if (/503|overloaded|service.unavailable/i.test(detail))
    return 'Gemini is temporarily unavailable. Please try again later.'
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
  let turnSequence = 0
  let turnCorrelation = ''
  let turnStartedAt = 0
  let transcriptionStartedAt = 0
  let audioStarted = false
  function beginTurn() {
    if (turnCorrelation) return
    turnSequence++
    turnCorrelation = randomUUID()
    turnStartedAt = performance.now()
    transcriptionStartedAt = 0
    audioStarted = false
  }
  const trace =
    config.NODE_ENV === 'development'
      ? (category: string) =>
          (() => {
            beginTurn()
            emit({
              type: 'notice',
              message:
                'Verification +' +
                Math.round(performance.now() - startAt) +
                ' ms · turn ' +
                turnSequence +
                ' · correlation ' +
                turnCorrelation +
                ' · ' +
                category,
            })
          })()
      : undefined
  const tools = new ToolSession(store, trace)
  const memory = new CallMemory()
  function recordTranscript(
    text: string,
    status: 'final' | 'interim',
    accepted: boolean,
    before: string,
  ) {
    beginTurn()
    if (!transcriptionStartedAt) transcriptionStartedAt = performance.now()
    trace?.(
      'transcript ' +
        status +
        ' · digits ' +
        digitCount(text) +
        ' · evidence ' +
        (accepted ? 'accepted' : 'skipped') +
        ' · state ' +
        before +
        ' → ' +
        tools.evidence.state +
        ' · pending order ' +
        tools.hasPendingOrder +
        ' · confirmed order ' +
        tools.hasConfirmedOrder,
    )
    if (status === 'final')
      trace?.(
        'transcription timing · ' +
          Math.round(performance.now() - transcriptionStartedAt) +
          ' ms from first transcript fragment',
      )
  }
  function emitTurnAudio(frame: Buffer) {
    beginTurn()
    if (!audioStarted) {
      audioStarted = true
      trace?.('audio startup · ' + Math.round(performance.now() - turnStartedAt) + ' ms')
    }
    emit(frame)
  }
  let expires = Infinity
  function sync(input = '', output = '', typed = false, local = false) {
    if (start.preview || stopped) return
    const update = memory.finalize(input, output, tools.context, typed, local)
    expires = tools.nextExpiry
    if (update)
      session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: update }] }],
        turnComplete: false,
      })
  }
  let customer = ''
  let onScreen = false
  let epoch = 0
  const preference = preferences?.language ?? config.ARIA_LANGUAGE
  let language: SupportedLanguage = preference === 'auto' ? 'English' : preference
  let resultForTurn: Result | undefined
  let presented = ''
  let captions = ''
  let audio: Buffer[] = []
  let streamed = false
  // Bound a turn to 30 seconds of mono 24 kHz PCM16.
  const maxAudioBytes = 30 * 24000 * 2
  let size = 0
  let completing = false
  function discard() {
    customer = ''
    onScreen = false
    presented = ''
    captions = ''
    audio = []
    streamed = false
    size = 0
    resultForTurn = undefined
    completing = false
  }

  // Live transcripts and function calls are independently delivered. Never
  // block the audio callback or use interim captions to satisfy a lookup.
  type Call = FunctionCall
  let pending: Call | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let consumed = false
  let requestedAt = 0
  let challenge: string | undefined
  let typedPending = false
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
      Math.max(0, Math.min(tools.evidence.hasText ? 450 : 1000, remaining)),
    )
  }
  function clearPending(interrupted = false, reason = 'pending tool cleared') {
    clearTimeout(timer)
    pending = undefined
    discard()
    epoch++
    challenge = undefined
    if (interrupted) tools.interrupt(reason)
    else tools.reset(reason)
    sync()
  }
  async function respond(call: Call, reject = false, started = performance.now(), typed = false) {
    const { name, id } = call
    const generation = epoch
    try {
      if (start.preview) return
      const text = tools.evidence.transcript
      let action: FunctionCall | undefined
      if (!typed && !reject) {
        action = tools.action()
        trace?.('action get_order_details · ' + (action?.name === 'get_order_details'))
      }
      if (
        !reject &&
        !typed &&
        !action &&
        (policyQuestion(text) ||
          (declines.test(text) && (tools.awaitingConsent || tools.evidence.suggestion)))
      ) {
        session.sendToolResponse({
          functionResponses: [
            {
              id,
              name,
              response: { verified: false, outcome: 'verification_incomplete', next: 'no_action' },
            },
          ],
        })
        if (completing) finishTurn()
        return
      }
      // Never send the result of a different operation against a provider call ID.
      const redirect =
        action &&
        (action.name !== name ||
          (name === 'transfer_to_human' && call.args?.reason !== action.args?.reason))
      const actual = redirect && action ? action : call
      const { result, handoff, durationMs } = await tools.execute(actual, reject, started)
      if (stopped || generation !== epoch) return
      resultForTurn = result
      audio = [] // Protected replies are rendered from the backend result.
      streamed = false
      const known = toolNames.safeParse(actual.name)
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
      // These outcomes need no spoken readback. Present them as soon as the transaction completes.
      if (
        ['lookup_success', 'verification_failed', 'handoff_recorded', 'cancelled'].includes(
          result.outcome,
        )
      ) {
        presented = reply(language, tools.evidence, result, undefined, tools.context.intent) ?? ''
        if (presented)
          emit({
            type: 'transcript',
            speaker: 'aria',
            partial: false,
            text: presented,
            localVoice: language,
          })
      }
      if (result.next === 'stop_verification')
        emit({
          type: 'feedback',
          message: 'Verification limit reached. Start a new call to try again.',
        })
      // A committed card must survive even if the provider disconnects.
      if (!typed) {
        const response = redirect
          ? { verified: false, outcome: 'verification_incomplete' }
          : { ...result }
        session.sendToolResponse({ functionResponses: [{ id, name, response }] })
      }
      if (typed || completing) finishTurn()
    } catch (e) {
      if (!stopped) fail(e)
    }
  }
  async function assist(request: Assistance) {
    const feedback = (message: string) => emit({ type: 'feedback', message })
    if (start.preview || stopped) return
    if (pending || (consumed && request.action !== 'verify') || typedPending || tools.running)
      return feedback('Wait for Aria to finish, then try again.')
    const record = (text: string) => {
      customer = text
      onScreen = true
    }
    let call: FunctionCall
    if (request.action === 'identifier') {
      if (challenge !== request.token || tools.evidence.suggestion !== request.order)
        return feedback('Please repeat the full order ID.')
      challenge = undefined
      record(
        request.confirm ? 'Confirmed the suggested order ID' : 'Rejected the suggested order ID',
      )
      if (!request.confirm) {
        tools.input('No', true)
        finishTurn()
        return feedback("What's the full order ID?")
      }
      const args = tools.evidence.confirmOnScreen()
      if (!args) {
        finishTurn()
        return feedback('What are the last four digits of your phone number?')
      }
      call = { name: 'get_order_details', args }
    } else if (request.action === 'decision') {
      if (
        challenge !== request.token ||
        tools.awaitingConsent !== request.order ||
        tools.evidence.transcript
      )
        return feedback('Confirmation expired. Verify the order again.')
      challenge = undefined
      record(request.confirm ? 'Confirmed cancellation' : 'Declined cancellation')
      if (!request.confirm) {
        tools.input('No', true)
        finishTurn()
        return feedback('Cancellation declined. No change was requested.')
      }
      // The explicit button is a final caller answer to this one readback.
      tools.input('Yes, cancel it', true)
      call = { name: 'cancel_order', args: { order_id: request.order } }
    } else if (request.action === 'verify') {
      challenge = undefined
      discard()
      record(
        request.intent === 'cancel'
          ? 'Requested cancellation with typed credentials'
          : 'Requested tracking with typed credentials',
      )
      tools.reset()
      tools.input(request.intent + ' ' + request.order + ' phone digits ' + request.digits, true)
      call = {
        name: 'get_order_details',
        args: { order_id: request.order, phone_digits: request.digits },
      }
    } else {
      if (tools.evidence.transcript) tools.reset()
      challenge = undefined
      record('Requested a human')
      tools.input('I need a human', true)
      call = { name: 'transfer_to_human', args: { reason: 'requested' } }
    }
    typedPending = true
    try {
      trace?.('on-screen action · ' + request.action)
      await respond(call, false, performance.now(), true)
    } finally {
      typedPending = false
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
  function finishTurn() {
    let aria = ''
    let local = false
    const fallback = reply(
      language,
      tools.evidence,
      resultForTurn,
      tools.awaitingConsent,
      tools.context.intent,
    )
    if (!start.preview) {
      if (
        !fallback &&
        (streamed || (tools.evidence.transcript && generalReply(captions) && size <= maxAudioBytes))
      ) {
        trace?.('reply source · Gemini')
        aria = captions
        if (captions.trim())
          emit({ type: 'transcript', speaker: 'aria', partial: false, text: captions })
        if (!streamed) for (const chunk of audio) emitTurnAudio(chunk)
      } else if (
        fallback ||
        (tools.evidence.transcript && (captions || size || policyQuestion(customer)))
      ) {
        trace?.('reply source · ' + (fallback ? 'local verification' : 'generic fallback'))
        const text =
          fallback ??
          policyFallback(customer, language) ??
          (language === 'Hindi' ? 'फिर से कहेंगे?' : 'Could you repeat that?')
        aria = text
        local = text !== captions.trim()
        tools.output(text)
        if (text !== presented) {
          if (streamed) emit({ type: 'interrupt' })
          emit({ type: 'transcript', speaker: 'aria', partial: false, text, localVoice: language })
        }
      }
    }
    tools.endTurn()
    if (customer || aria) sync(customer, aria, onScreen, local)
    challenge = undefined
    const order = tools.awaitingConsent
    const candidate = tools.evidence.suggestion
    if (candidate) {
      challenge = randomUUID()
      emit({ type: 'identifier', order: candidate, token: challenge })
    } else if (order) {
      challenge = randomUUID()
      emit({ type: 'challenge', order, token: challenge })
    }
    trace?.('turn complete · ' + tools.evidence.state)
    consumed = false
    discard()
    emit({ type: 'done' })
    turnCorrelation = ''
  }
  function message(m: LiveServerMessage) {
    if (stopped) return
    try {
      if (m.setupComplete) emit({ type: 'ready' })
      if (m.goAway) emit({ type: 'notice', message: 'Provider session ending soon.' })
      if (m.toolCallCancellation) {
        clearPending(false, 'provider tool cancellation')
        consumed = false
        emit({ type: 'notice', message: 'Tool request cancelled.' })
      }
      const c = m.serverContent
      if (c?.interrupted) {
        clearPending(true, 'provider interruption')
        consumed = false
        emit({ type: 'interrupt' })
      }
      if (
        c?.inputTranscription ||
        c?.interimInputTranscription ||
        m.toolCall?.functionCalls?.length
      )
        beginTurn()
      if (c?.inputTranscription?.text || c?.interimInputTranscription?.text) challenge = undefined
      if (c?.inputTranscription?.text && consumed) {
        if (tools.evidence.retainedOrder && !tools.awaitingConsent) {
          clearPending(true, 'late transcript preserves retry intent')
          consumed = false
          trace?.('late transcript started retry turn')
        } else {
          clearPending(false, 'late transcript invalidates authorization and consent')
          consumed = false
          trace?.('late transcript starts fresh evidence')
        }
      }
      if (c?.inputTranscription) {
        const before = tools.evidence.state
        if (!consumed) {
          tools.input(c.inputTranscription.text ?? '', c.inputTranscription.finished)
          customer = tools.evidence.transcript
          if (preference === 'auto' && tools.evidence.transcript)
            language = replyLanguage(tools.evidence.transcript, language)
          if (pending && tools.ready(pending.name)) resolveLookup()
          else if (pending && c.inputTranscription.text) armDeadline()
          recordTranscript(
            c.inputTranscription.text ?? '',
            c.inputTranscription.finished === false ? 'interim' : 'final',
            true,
            before,
          )
        } else {
          recordTranscript(c.inputTranscription.text ?? '', 'final', false, before)
        }
      }
      const interim = c?.interimInputTranscription?.text
      if (interim) {
        recordTranscript(interim, 'interim', false, tools.evidence.state)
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
      if (c?.outputTranscription?.text) {
        captions = (captions + c.outputTranscription.text).slice(0, 8192)
        if (captions.length === 8192) size = Infinity
      }
      for (const { inlineData } of c?.modelTurn?.parts ?? []) {
        if (!resultForTurn && inlineData?.mimeType?.startsWith('audio/pcm') && inlineData.data) {
          const pcm = Buffer.from(inlineData.data, 'base64')
          if (start.preview) emit(pcm)
          else if (
            streamed ||
            (!pending &&
              !tools.awaitingConsent &&
              !tools.evidence.suggestion &&
              streamableTurn(tools.evidence.transcript) &&
              (!captions || generalReply(captions)))
          ) {
            streamed = true
            emitTurnAudio(pcm)
          } else if ((size += pcm.length) <= maxAudioBytes) audio.push(pcm)
        }
      }
      const calls = m.toolCall?.functionCalls ?? []
      for (const call of calls) {
        if (m.toolCallCancellation?.ids?.includes(call.id ?? '') || c?.interrupted) continue
        if (consumed && !start.preview) {
          session.sendToolResponse({
            functionResponses: [
              { id: call.id, name: call.name, response: { verified: false, outcome: 'duplicate' } },
            ],
          })
          continue
        }
        if (
          start.preview ||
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
        trace?.('tool requested · ' + call.name + ' · ' + tools.evidence.state)
        if (tools.ready(call.name)) resolveLookup()
        else armDeadline()
      }
      if (c?.generationComplete) emit({ type: 'generated' })
      if (c?.turnComplete) {
        if (completing) return
        completing = true
        tools.evidence.seal()
        if (pending) resolveLookup(!tools.evidence.hasText)
        if (tools.running) return
        const action = !consumed && !start.preview ? tools.action() : undefined
        if (!consumed && !start.preview)
          trace?.('action get_order_details · ' + (action?.name === 'get_order_details'))
        if (action) {
          consumed = true
          void respond(action, false, performance.now(), true)
        } else finishTurn()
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
    assist: (request) => {
      void assist(request).catch(fail)
    },
    notice: (text) => sync('', text, false, true),
    audio: (b) => {
      if (performance.now() >= expires && !tools.running) sync()
      session.sendRealtimeInput({
        audio: { data: b.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
      })
    },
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
      memory.clear()
      session.close()
    },
  }
}
