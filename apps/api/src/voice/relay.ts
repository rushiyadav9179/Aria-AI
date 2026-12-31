import { allowedBrowser, matches, windowLimit } from '../access.js'
import type { Journal, Journals } from '../journal.js'
import { silenceMessages, type Reason } from '@aria/shared'
import type { Settings } from '../settings.js'
import type { SavedVoice, SupportedTone } from '@aria/shared'
import type { Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { controlSchema, frameBytes, voicePath, type VoiceEvent } from '@aria/shared'
import type { Config } from '../env.js'
import {
  openGemini,
  providerError,
  type OpenSession,
  type LiveSession,
  type ProviderEvent,
} from './gemini.js'

export function attachVoice(
  server: Server,
  config: Config,
  open: OpenSession = openGemini,
  settings?: Settings,
  journals?: Journals,
) {
  const hub = new WebSocketServer({
    noServer: true,
    maxPayload: config.VOICE_MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  })
  const upgrades = windowLimit(30)
  const attempts = windowLimit(8)
  const stops = new Set<() => void>()
  let stopping = false
  server.on('upgrade', (req, socket, head) => {
    const reject = (status: string) =>
      socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\n\r\n')
    if (req.url !== voicePath) return reject('404 Not Found')
    if (!allowedBrowser(req, config)) return reject('403 Forbidden')
    if (!upgrades()) return reject('429 Too Many Requests')
    if (stopping || hub.clients.size >= config.VOICE_MAX_CONNECTIONS)
      return reject('503 Service Unavailable')
    hub.handleUpgrade(req, socket, head, (ws) => hub.emit('connection', ws, req))
  })
  hub.on('connection', (ws) => {
    let live: LiveSession | undefined
    let journal: Journal | undefined
    let reason: Reason = 'disconnect'
    let currentTone: SupportedTone | undefined
    let language = config.ARIA_LANGUAGE
    let latest: SavedVoice | undefined
    function apply(v: SavedVoice) {
      if (!ready || closed || preview || !live) return
      try {
        if (currentTone !== v.tone) live.tone(v.tone)
        currentTone = v.tone
        send({ type: 'settings', revision: v.revision, speed: v.speed, tone: v.tone })
      } catch {
        send({ type: 'notice', message: 'Live preference update failed. Start a new call.' })
      }
    }
    const unsubscribe = settings?.subscribe((v) => {
      if (latest && BigInt(latest.revision) >= BigInt(v.revision)) return
      latest = v
      apply(v)
    })
    let started = false,
      ready = false,
      closed = false,
      preview = false,
      alive = true,
      first = true,
      setup = false
    let lastAssist = -Infinity
    let frames = 0,
      endpoint: number | undefined,
      windowStart = performance.now(),
      count = 0
    const arrivals = new Float64Array(256)
    const setupTimeout = setTimeout(() => finish('Voice session setup timed out.'), 18000)
    const limit = setTimeout(
      () => finish('Session time limit reached. Start a new call.', 'time_limit'),
      config.VOICE_SESSION_SECONDS * 1000,
    )
    const heartbeat = setInterval(() => {
      if (!alive || ws.readyState !== WebSocket.OPEN) {
        ws.terminate()
        cleanup()
        return
      }
      alive = false
      ws.ping()
    }, config.VOICE_HEARTBEAT_SECONDS * 1000)
    const stop = () => finish('Server shutting down.', 'shutdown')
    stops.add(stop)
    function cleanup() {
      if (closed) return
      closed = true
      unsubscribe?.()
      stops.delete(stop)
      clearTimeout(setupTimeout)
      clearTimeout(limit)
      clearInterval(heartbeat)
      journal?.close(reason)
      live?.close()
    }
    function send(event: VoiceEvent) {
      if (!closed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event))
    }
    function finish(message?: string, why: Reason = message ? 'error' : 'manual') {
      reason = why
      if (closed) return
      if (message) send({ type: 'error', message })
      else send({ type: 'status', connection: 'disconnected', call: 'ended' })
      cleanup()
      ws.close(message ? 1008 : 1000)
      const force = setTimeout(() => ws.terminate(), 1500)
      force.unref()
      ws.once('close', () => clearTimeout(force))
    }
    const fail = (reason: unknown) => finish(providerError(reason), 'provider')
    function activate() {
      if (!live || !setup || closed || ready) return
      journal?.start(() => finish('Could not save this call. Please retry.', 'error'))
      ready = true
      clearTimeout(setupTimeout)
      send({
        type: 'status',
        connection: 'connected',
        callId: journal?.id,
        call: preview ? 'thinking' : 'listening',
        language,
      })
      if (preview) live.preview()
      else if (latest) apply(latest)
    }
    function emit(event: ProviderEvent) {
      if (closed || ws.readyState !== WebSocket.OPEN) return
      if (ws.bufferedAmount > 240000) return finish('Playback connection is too slow.')
      if (Buffer.isBuffer(event)) {
        if (!ready || event.length % 2 !== 0) return finish('Invalid provider audio.')
        if (first) {
          first = false
          send({
            type: 'first',
            provider: endpoint === undefined ? null : performance.now() - endpoint,
          })
          endpoint = undefined
        }
        ws.send(event)
        return
      }
      if (event.type === 'ready') {
        setup = true
        activate()
        return
      }
      journal?.event(event)
      if (event.type === 'interrupt' || event.type === 'done') first = true
      send(event)
    }
    ws.on('pong', () => {
      alive = true
    })
    ws.on('close', cleanup)
    ws.on('error', () => {
      cleanup()
      ws.terminate()
    })
    send({ type: 'status', connection: 'connecting', call: 'idle' })
    ws.on('message', async (data, binary) => {
      if (closed) return
      const now = performance.now()
      if (now - windowStart >= 1000) {
        count = 0
        windowStart = now
      }
      if (++count > config.VOICE_MESSAGES_PER_SECOND) return finish('Voice message rate exceeded.')
      if (binary) {
        if (!ready || !live || preview || !Buffer.isBuffer(data) || data.length !== frameBytes)
          return finish('Invalid microphone frame.')
        arrivals[++frames % 256] = now
        try {
          live.audio(data)
        } catch (e) {
          fail(e)
        }
        return
      }
      let json: unknown
      try {
        json = JSON.parse(data.toString())
      } catch {
        return finish('Malformed voice message.')
      }
      const result = controlSchema.safeParse(json)
      if (!result.success) return finish('Invalid voice control.')
      const msg = result.data
      if (msg.type === 'tone' || msg.type === 'start') {
        const code = msg.accessCode
        delete msg.accessCode
        if (msg.type === 'tone' || msg.preview) {
          if (!attempts(false)) return finish('Manager access limited. Wait a minute.')
          if (!matches(config, code)) {
            attempts()
            return finish('Manager access required for voice controls.')
          }
        }
      }
      try {
        if (msg.type === 'end') return finish(undefined, msg.reason)
        if (msg.type === 'inactivity' && ready && !preview) {
          const text = silenceMessages[msg.language][msg.closing ? 1 : 0]
          journal?.notice(text)
          live?.notice?.(text)
          return
        }
        if (msg.type === 'start' && !started) {
          started = true
          preview = msg.preview
          if (settings && !preview) {
            let saved
            try {
              saved = await settings.store.get()
            } catch {
              return finish('Could not load voice settings. Retry the call.')
            }
            if (closed) return
            if (!saved) return finish('Voice settings unavailable.')
            if (!latest || BigInt(saved.revision) > BigInt(latest.revision)) latest = saved
            const { voice, tone, responseLength, customInstructions } = latest
            language = msg.language ?? latest.language
            currentTone = tone
            journal = journals?.open({ ...latest, language })
            live = await open(
              config,
              { ...msg, voice, tone },
              emit,
              fail,
              {
                language,
                responseLength,
                customInstructions,
              },
              journal?.store,
            )
          } else {
            currentTone = msg.tone
            if (!preview && msg.language) language = msg.language
            live = await open(config, msg, emit, fail, preview ? undefined : { language })
          }
          if (closed) {
            live.close()
            return
          }
          activate()
        } else if (ready && live?.assist && !preview && msg.type === 'assist') {
          if (
            msg.request.action !== 'decision' &&
            msg.request.action !== 'identifier' &&
            now - lastAssist < 1000
          )
            return send({ type: 'feedback', message: 'Please wait a second before trying again.' })
          lastAssist = now
          live.assist(msg.request)
        } else if (ready && live && !preview && msg.type === 'tone') {
          if (currentTone !== msg.tone) live.tone(msg.tone)
          currentTone = msg.tone
        } else if (
          ready &&
          !preview &&
          msg.type === 'endpoint' &&
          msg.frame <= frames &&
          frames - msg.frame < 256
        ) {
          endpoint = arrivals[msg.frame % 256]
        } else finish('Control not allowed in this session state.')
      } catch (e) {
        fail(e)
      }
    })
  })
  return () => {
    stopping = true
    for (const stop of stops) stop()
    hub.close()
  }
}
