import { managerCode } from '../access'
import {
  eventSchema,
  voicePath,
  type CallStatus,
  type Control,
  type Assistance,
  type Metrics,
  type Handoff,
  type VoiceConnectionStatus,
  type VoiceSettings,
} from '@aria/shared'
import { AudioEngine, type Frame } from './audio'
import { Detector } from './detection'
import { Silence } from './silence'
import { Transcript } from './transcript'

type ReplyTiming = { index?: number; ms?: number }

export type Line = { speaker: 'customer' | 'aria'; text: string; latencyMs?: number }
export interface View {
  connection: VoiceConnectionStatus
  call: CallStatus
  preview: boolean
  callId?: string
  liveSettings?: string
  muted: boolean
  seconds: number
  lines: Line[]
  events: string[]
  metrics: Metrics
  samples: number[]
  clips: number
  rates: string
  queued: number
  challenge?: { order: string; token: string; action: 'identifier' | 'decision' }
  feedback?: string
  handoff?: Handoff
  order?: { id: string; status: string }
  error?: string
}
export function initial(): View {
  return {
    connection: 'disconnected',
    call: 'idle',
    preview: false,
    muted: false,
    seconds: 0,
    lines: [],
    events: [],
    metrics: { provider: null, firstText: null, buffer: null, total: null, gaps: 0, backlog: 0 },
    samples: [],
    clips: 0,
    rates: '–',
    queued: 0,
  }
}
const micErrors: Record<string, string> = {
  AbortError: 'Microphone startup was interrupted. Reconnect the device and try again.',
  SecurityError: 'Microphone access is blocked. Use localhost or HTTPS and check site permissions.',
  NotAllowedError:
    'Microphone permission denied. Allow microphone access in your browser and Windows settings.',
  NotFoundError: 'No microphone found. Connect a microphone and try again.',
  NotReadableError: 'Microphone unavailable. Close other apps using it and try again.',
}

const clips = new Map<string, ArrayBuffer[]>()
export class VoiceSession {
  private clip: ArrayBuffer[] = []
  private revision = 0n
  private startedAt = 0
  private socket?: WebSocket
  private audio = new AudioEngine(
    (data, end) => this.frame(data, end),
    (at, queued) => this.playback(at, queued),
    (error) => this.close(error),
  )
  private detector = new Detector()
  private view = initial()
  private timer?: number
  private deadline?: number
  private closed = false
  private sent = 0
  private pending = false
  private complete = false
  private drop = false
  private arrival?: number
  private onset?: number
  private earlyText?: number
  private endAt?: number
  private speakingInput = false
  private language: VoiceSettings['language'] = 'auto'
  private silence = new Silence(
    (text, spoken, language, closing) => {
      this.send({ type: 'inactivity', language, closing })
      this.rows = {}
      this.view.lines = [...this.view.lines, { speaker: 'aria', text }]
      this.log(
        spoken ? 'Inactivity notice · local voice requested' : 'Inactivity notice · text only',
      )
      this.publish()
    },
    () => this.close(undefined, true, 'silence'),
  )
  private rows: Partial<Record<Line['speaker'], { words: Transcript; index: number }>> = {}
  constructor(
    private api: string,
    private settings: VoiceSettings,
    private update: (view: View) => void,
    private meter: (db: number) => void,
    private synced?: (revision: string) => void,
  ) {}
  private publish() {
    if (!this.closed) this.update({ ...this.view, metrics: { ...this.view.metrics } })
  }
  private reply: ReplyTiming = {}
  private playing?: ReplyTiming
  private log(message: string) {
    this.view.events = [...this.view.events.slice(-49), message]
  }
  private attachLatency(reply: ReplyTiming, ms: number) {
    if (!Number.isFinite(ms) || ms < 0) return
    reply.ms = Math.round(ms)
    const idx = reply.index
    if (idx === undefined || this.view.lines[idx]?.speaker !== 'aria') return
    const lines = this.view.lines.slice()
    lines[idx] = { ...lines[idx]!, latencyMs: Math.round(ms) }
    this.view.lines = lines
  }
  async start(preview: boolean, language?: VoiceSettings['language']) {
    this.startedAt = performance.now()
    this.view.preview = preview
    this.view.connection = 'connecting'
    this.publish()
    try {
      this.audio.setSpeed(this.settings.speed)
      const rates = await this.audio.start(preview)
      if (this.closed) return
      if (rates) this.view.rates = (rates.track ?? '?') + ' → ' + rates.context + ' → 16000 Hz'
      const cached = preview && clips.get(this.settings.voice)
      if (cached) {
        this.view.connection = 'connected'
        this.pending = true
        this.publish()
        for (const packet of cached) this.audio.push(packet.slice(0))
        this.audio.flush()
        this.deadline = window.setTimeout(() => this.close('Preview playback timed out.'), 30000)
        return
      }
      const url = new URL(voicePath, this.api)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = (this.socket = new WebSocket(url))
      ws.binaryType = 'arraybuffer'
      this.deadline = window.setTimeout(
        () => this.close('Connection timed out. Check the voice server.'),
        21000,
      )
      ws.onopen = () =>
        this.send({
          type: 'start',
          voice: this.settings.voice,
          tone: this.settings.tone,
          preview,
          accessCode: preview ? managerCode() : undefined,
          language,
        })
      ws.onmessage = ({ data }) => this.receive(data)
      ws.onerror = () =>
        this.close('Could not reach the voice server. Check the API, origin and session limit.')
      ws.onclose = () =>
        this.close('Voice connection lost. Check your network and start a new call.')
    } catch (e) {
      this.close(
        e instanceof DOMException
          ? (micErrors[e.name] ??
              'Audio access failed. Check your microphone and browser permissions.')
          : e instanceof Error
            ? e.message
            : 'Unable to initialize audio.',
      )
    }
  }
  assist(request: Assistance) {
    if (this.closed || this.view.preview || this.view.connection !== 'connected') return
    this.view.challenge = undefined
    this.view.feedback = 'Checking…'
    this.silence.activity()
    this.send({ type: 'assist', request })
    this.publish()
  }
  private send(message: Control) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }
  change(settings: VoiceSettings) {
    if (this.view.preview) return
    if (settings.speed !== this.settings.speed) this.audio.setSpeed(settings.speed)
    if (settings.tone !== this.settings.tone && this.view.connection === 'connected')
      this.send({ type: 'tone', tone: settings.tone, accessCode: managerCode() })
    this.settings = settings
  }
  mute() {
    this.view.muted = !this.view.muted
    this.audio.mute(this.view.muted)
    this.meter(-100)
    this.publish()
  }
  private clear() {
    this.audio.clear()
    this.pending = false
    this.arrival = undefined
  }
  private frame(data: Frame, end: number) {
    const ws = this.socket,
      v = this.view
    if (this.closed || !ws || v.connection !== 'connected' || ws.readyState !== WebSocket.OPEN)
      return
    v.metrics.backlog = Math.max(v.metrics.backlog, ws.bufferedAmount)
    if (ws.bufferedAmount > 16000) return this.close('Microphone upload stalled. Please reconnect.')
    if (v.muted) new Uint8Array(data.pcm).fill(0)
    ws.send(data.pcm)
    const detected = this.detector.sample(data, end, ++this.sent)
    if (this.sent % 5 === 0) this.meter(detected.db)
    v.metrics.gaps = this.detector.gaps
    v.clips = this.detector.clips
    if (detected.onset != null) {
      this.speakingInput = true
      this.silence.activity()
      if (this.onset == null) {
        this.onset = detected.onset
        // A transcript can arrive during the three-frame onset confirmation window.
        v.metrics.firstText =
          this.earlyText != null && this.earlyText >= detected.onset
            ? this.earlyText - detected.onset
            : null
        this.earlyText = undefined
        v.metrics.provider = v.metrics.buffer = null
      }
      this.endAt = undefined
      if (this.pending) {
        this.clear()
        this.drop = !this.complete
        this.log('Local speech cleared playback')
      }
      v.call = 'listening'
      this.publish()
    }
    // Playback may begin before the detector's silence window closes.
    // Never attach that late endpoint to the next turn.
    if (detected.endpoint != null) {
      this.speakingInput = false
      this.silence.activity()
    }
    if (detected.endpoint != null && this.onset != null) {
      this.endAt = detected.endpoint
      this.send({ type: 'endpoint', frame: detected.frame })
      if (!this.pending) v.call = 'thinking'
      this.publish()
    }
  }
  private receive(data: string | ArrayBuffer) {
    if (this.closed) return
    const v = this.view,
      now = performance.now()
    if (data instanceof ArrayBuffer) {
      if (this.drop) return
      if (data.byteLength % 2 !== 0) return this.close('Invalid playback frame.')
      this.silence.stop()
      if (this.complete) {
        this.clear()
        this.complete = false
      }
      if (!this.pending) this.silence.activity()
      this.playing = this.reply
      this.arrival ??= now
      this.pending = true
      if (v.preview) this.clip.push(data.slice(0))
      this.audio.push(data)
      return
    }
    let json: unknown
    try {
      json = JSON.parse(data)
    } catch {
      return this.close('Malformed server message.')
    }
    const result = eventSchema.safeParse(json)
    if (!result.success) return this.close('Unexpected voice server message.')
    const event = result.data
    switch (event.type) {
      case 'settings': {
        if (v.preview || BigInt(event.revision) <= this.revision) return
        this.revision = BigInt(event.revision)
        if (this.settings.speed !== event.speed) this.audio.setSpeed(event.speed)
        this.settings = { ...this.settings, speed: event.speed, tone: event.tone }
        v.liveSettings = event.speed + '× · ' + event.tone
        this.synced?.(event.revision)
        this.log('Live settings received · ' + event.speed + '× · ' + event.tone)
        break
      }
      case 'status': {
        if (event.callId) v.callId = event.callId
        v.connection = event.connection
        v.call = event.call
        if (event.connection === 'disconnected') return this.close()
        if (event.connection === 'connected') {
          clearTimeout(this.deadline)
          this.language = event.language ?? this.settings.language
          // Some browsers populate the installed voice list asynchronously.
          if (!v.preview) window.speechSynthesis?.getVoices()
          this.silence.activity()
          const since = performance.now()
          this.timer = window.setInterval(() => {
            if (!v.preview && !this.pending && !this.speakingInput) this.silence.tick(this.language)
            v.seconds = Math.floor((performance.now() - since) / 1000)
            this.publish()
          }, 1000)
          if (v.preview)
            this.deadline = window.setTimeout(() => this.close('Voice preview timed out.'), 30000)
        }
        break
      }
      case 'first':
        v.metrics.provider = event.provider
        break
      case 'feedback':
        v.feedback = event.message
        break
      case 'identifier':
      case 'challenge':
        v.challenge = {
          order: event.order,
          token: event.token,
          action: event.type === 'identifier' ? 'identifier' : 'decision',
        }
        v.feedback = undefined
        if (event.type === 'identifier') v.order = undefined
        break
      case 'transcript': {
        if (event.speaker === 'customer') {
          v.challenge = undefined
          if (!event.partial) v.feedback = undefined
        }
        const { speaker, text, partial } = event
        this.silence.activity(partial ? '' : text)
        const reply = this.reply
        if (event.localVoice && speaker === 'aria') {
          if (this.pending) {
            this.clear()
            this.drop = !this.complete
            this.log('Authoritative reply cleared queued audio')
          }
          const endAt = this.endAt
          this.onset = this.endAt = undefined
          const spoken = this.silence.speak(
            text,
            event.localVoice,
            this.settings.speed,
            false,
            endAt == null
              ? undefined
              : () => {
                  if (this.closed) return
                  const elapsed = performance.now() - endAt
                  if (elapsed >= 0) {
                    this.attachLatency(reply, elapsed)
                    this.view.metrics.total = elapsed
                    this.view.samples = [...this.view.samples, Math.round(elapsed)]
                    this.publish()
                  }
                },
          )
          if (!spoken) this.log('Order response · text only (no local voice available)')
          if (v.feedback?.startsWith('Could not verify')) v.feedback = text
        }
        if (this.onset != null && v.metrics.firstText === null)
          v.metrics.firstText = now - this.onset
        if (this.onset == null && speaker === 'customer') this.earlyText ??= now
        const row = (this.rows[speaker] ??= { words: new Transcript(), index: v.lines.length })
        const lines = v.lines.slice()
        if (speaker === 'aria') reply.index = row.index
        lines[row.index] = {
          speaker,
          text: row.words.add(text, partial),
          ...(speaker === 'aria' && reply.ms !== undefined ? { latencyMs: reply.ms } : {}),
        }
        v.lines = lines
        break
      }
      case 'interrupt':
        this.playing = undefined
        this.reply = {}
        this.silence.stop()
        v.challenge = undefined
        v.feedback = undefined
        if (this.pending) {
          this.clear()
          this.log('Provider interrupted playback')
        }
        this.drop = false
        this.rows = {}
        v.call = 'listening'
        break
      case 'generated':
        if (this.pending) this.audio.flush()
        break
      case 'done':
        this.reply = {}
        if (v.preview && this.clip.length && this.pending) clips.set(this.settings.voice, this.clip)
        this.earlyText = undefined
        this.rows = {}
        this.drop = false
        this.complete = true
        if (this.pending) this.audio.flush()
        else if (v.preview) return this.close('Preview returned no audio.')
        else v.call = 'listening'
        break
      case 'tool':
        if (event.outcome) {
          v.order =
            event.verified && event.order && event.status
              ? { id: event.order, status: event.status }
              : undefined
          v.challenge = undefined
          v.feedback =
            event.outcome === 'verification_failed'
              ? 'Verification failed. Check both details.'
              : event.outcome === 'verification_incomplete' || event.outcome === 'invalid_arguments'
                ? 'Could not verify the request. Try the options below.'
                : event.outcome === 'cancellation_not_allowed'
                  ? 'Only Processing orders can be cancelled.'
                  : event.outcome === 'confirmation_required'
                    ? 'Wait for Aria to repeat your order before confirming.'
                    : undefined
          if (event.handoff) v.handoff = event.handoff
          else if (
            v.handoff &&
            (event.name === 'get_order_details' || event.name === 'cancel_order')
          ) {
            const { reason, summary } = v.handoff
            v.handoff = { reason, summary }
          }
          v.error =
            event.outcome === 'temporary_failure' || event.outcome === 'unexpected_error'
              ? 'Order service unavailable. The result is unconfirmed. Check order status before retrying.'
              : undefined
          this.log(event.name + ' · ' + event.outcome + ' · ' + event.durationMs + ' ms')
          break
        }
        this.log(
          event.name +
            (event.verified
              ? ' · verified'
              : event.incomplete
                ? ' · verification incomplete'
                : ' · verification failed'),
        )
        break
      case 'notice':
        this.log(event.message)
        break
      case 'error':
        return this.close(event.message)
    }
    this.publish()
  }
  private playback(at: number | null, queued: number) {
    const v = this.view
    if (this.closed || !this.pending) return
    if (at === null) {
      if (v.preview) return this.close()
      this.pending = false
      this.silence.activity()
      v.call = 'listening'
    } else {
      if (v.preview) this.log('Preview onset estimate · ' + Math.round(at - this.startedAt) + ' ms')
      v.call = 'speaking'
      v.queued = queued
      v.metrics.buffer = this.arrival == null ? null : at - this.arrival
      v.metrics.total = this.endAt == null || at < this.endAt ? null : at - this.endAt
      if (this.playing && v.metrics.total !== null)
        this.attachLatency(this.playing, v.metrics.total)
      if (v.metrics.total !== null) v.samples = [...v.samples, Math.round(v.metrics.total)]
      else if (!v.preview)
        this.log(
          this.onset == null
            ? 'No local speech onset for this reply'
            : 'Playback began before local endpoint detection',
        )
      this.onset = this.endAt = undefined
    }
    this.publish()
  }
  close(error?: string, notify = true, reason?: 'silence' | 'page_exit') {
    if (this.closed) return
    this.closed = true
    this.silence.stop()
    clearTimeout(this.deadline)
    clearInterval(this.timer)
    this.audio.close()
    const ws = this.socket
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      this.send({
        type: 'end',
        ...(reason ? { reason } : error ? { reason: 'error' as const } : {}),
      })
      ws.close()
    }
    if (notify) {
      this.meter(-100)
      this.update({
        ...this.view,
        connection: error ? 'error' : 'disconnected',
        call: error ? 'failed' : 'ended',
        muted: false,
        feedback: undefined,
        challenge: undefined,
        error,
      })
    }
  }
}
