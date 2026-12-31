import { Journals } from '../src/journal.js'
import { Settings } from '../src/settings.js'
import { defaults } from '@aria/shared'
import { lookup } from './mock-tools.js'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { afterEach, expect, it, vi } from 'vitest'
import { eventSchema, voicePath, type VoiceEvent } from '@aria/shared'
import { attachVoice } from '../src/voice/relay.js'
import {
  liveConfig,
  providerError,
  type ProviderEvent,
  type OpenSession,
} from '../src/voice/gemini.js'
import { parseEnv } from '../src/env.js'

const start = { type: 'start', preview: false, voice: 'Kore', tone: 'Friendly' } as const
const sessions = () => ({ audio: vi.fn(), tone: vi.fn(), preview: vi.fn(), close: vi.fn() })
const cleanup: Array<() => void> = []
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop()
})

async function setup(
  env: NodeJS.ProcessEnv = {},
  custom?: OpenSession,
  settings?: Settings,
  journals?: Journals,
) {
  const server = createServer()
  const config = parseEnv({ MANAGER_ACCESS_CODE: 'test-only-access', ...env })
  const calls: Array<
    ReturnType<typeof sessions> & {
      emit: (event: ProviderEvent) => void
      fail: (error: unknown) => void
    }
  > = []
  const stop = attachVoice(
    server,
    config,
    custom ??
      (async (_config, _start, emit, fail) => {
        const call = { ...sessions(), emit, fail }
        calls.push(call)
        emit({ type: 'ready' })
        return call
      }),
    settings,
    journals,
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanup.push(() => {
    stop()
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  const port = address.port
  function client(origin = config.WEB_ORIGIN, autoPong = true) {
    const ws = new WebSocket('ws://127.0.0.1:' + port + voicePath, { origin, autoPong })
    const events: VoiceEvent[] = [],
      audio: Buffer[] = []
    ws.on('message', (data, binary) => {
      if (binary) audio.push(data as Buffer)
      else events.push(eventSchema.parse(JSON.parse(data.toString())))
    })
    cleanup.push(() => ws.terminate())
    return { ws, events, audio }
  }
  async function connect(preview = false, language?: string) {
    const clientState = client()
    await once(clientState.ws, 'open')
    clientState.ws.send(
      JSON.stringify({
        ...start,
        preview,
        language,
        accessCode: preview ? 'test-only-access' : undefined,
      }),
    )
    await vi.waitFor(() =>
      expect(clientState.events).toContainEqual(
        expect.objectContaining({ connection: 'connected' }),
      ),
    )
    return clientState
  }
  return { client, connect, calls, stop, port }
}
it('isolates callers, streams exact binary audio and handles endpoint, tone and provider interruption', async () => {
  const { connect, calls } = await setup()
  const a = await connect(),
    b = await connect()
  const pcm = Buffer.alloc(640, 7)
  a.ws.send(pcm)
  a.ws.send(JSON.stringify({ type: 'endpoint', frame: 1 }))
  a.ws.send(JSON.stringify({ type: 'tone', tone: 'Formal', accessCode: 'test-only-access' }))
  await vi.waitFor(() => expect(calls[0]!.tone).toHaveBeenCalledWith('Formal'))
  expect(calls[0]!.audio).toHaveBeenCalledWith(pcm)
  expect(calls[1]!.audio).not.toHaveBeenCalled()
  calls[0]!.emit(pcm)
  calls[0]!.emit({ type: 'interrupt' })
  await vi.waitFor(() => expect(a.events.at(-1)?.type).toBe('interrupt'))
  expect(a.events).toContainEqual({ type: 'first', provider: expect.any(Number) })
  expect(a.audio[0]).toEqual(pcm)
  expect(b.audio).toHaveLength(0)
  a.ws.send('{"type":"end"}')
  await once(a.ws, 'close')
  expect(calls[0]!.close).toHaveBeenCalledTimes(1)
  expect(calls[1]!.close).not.toHaveBeenCalled()
  b.ws.close()
  await vi.waitFor(() => expect(calls[1]!.close).toHaveBeenCalledTimes(1))
})
it('rejects wrong origins and simultaneous connections above the cap', async () => {
  const { client, connect } = await setup({ VOICE_MAX_CONNECTIONS: '1' })
  expect(String((await once(client('https://wrong.invalid').ws, 'error'))[0])).toContain('403')
  await connect()
  expect(String((await once(client().ws, 'error'))[0])).toContain('503')
})
it.each(['{', '{"type":"tone","tone":"invalid"}', JSON.stringify(start), Buffer.alloc(638)])(
  'rejects invalid controls and audio %#',
  async (message) => {
    const { connect, calls } = await setup()
    const { ws, events } = await connect()
    ws.send(message)
    await once(ws, 'close')
    expect(events.at(-1)?.type).toBe('error')
    expect(calls[0]!.audio).not.toHaveBeenCalled()
    expect(calls[0]!.close).toHaveBeenCalledOnce()
  },
)
it('routes preview, maps failures and redacts raw provider details', async () => {
  const { connect, calls } = await setup()
  const { ws, events } = await connect(true)
  expect(calls[0]!.preview).toHaveBeenCalledOnce()
  calls[0]!.fail(Error('429 private detail'))
  await once(ws, 'close')
  expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('quota') })
  expect(JSON.stringify(events)).not.toContain('private detail')
  expect(providerError(Error('private detail'))).not.toContain('private detail')
})
it('releases a late provider session after the browser disconnects', async () => {
  const late = sessions()
  let resolve!: (s: typeof late) => void
  const open = vi.fn(
    () =>
      new Promise<typeof late>((r) => {
        resolve = r
      }),
  )
  const { client } = await setup({}, open)
  const { ws } = client()
  await once(ws, 'open')
  ws.send(JSON.stringify(start))
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
  ws.close()
  await once(ws, 'close')
  resolve(late)
  await vi.waitFor(() => expect(late.close).toHaveBeenCalledOnce())
})
it('ends sessions at their time limit', async () => {
  const { connect, calls } = await setup({ VOICE_SESSION_SECONDS: '1' })
  const { ws } = await connect()
  await once(ws, 'close')
  expect(calls[0]!.close).toHaveBeenCalledOnce()
})
it('terminates stale peers that stop responding to ping', async () => {
  const { client, calls } = await setup({ VOICE_HEARTBEAT_SECONDS: '1' })
  const { ws } = client(undefined, false)
  await once(ws, 'open')
  ws.send(JSON.stringify(start))
  await once(ws, 'close')
  expect(calls[0]!.close).toHaveBeenCalledOnce()
})
it('keeps the prototype settings and requires both verification fields', () => {
  expect(liveConfig(start).realtimeInputConfig?.automaticActivityDetection?.silenceDurationMs).toBe(
    400,
  )
  expect(lookup({ order_id: 'ORD-103', phone_digits: '1177' })).toEqual({
    verified: true,
    status: 'Processing',
  })
  for (const args of [
    { order_id: 'ORD-103' },
    { phone_digits: '1177' },
    { order_id: 'ORD-103', phone_digits: '1178' },
  ])
    expect(lookup(args)).toEqual({ verified: false, error: 'Verification failed' })
})
it('closes a session on a sustained message burst', async () => {
  const { connect, calls } = await setup({ VOICE_MESSAGES_PER_SECOND: '60' })
  const { ws, events } = await connect()
  const closed = once(ws, 'close')
  for (let i = 0; i < 125; i++) ws.send(Buffer.alloc(640))
  await closed
  expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('rate') })
  expect(calls[0]!.close).toHaveBeenCalledOnce()
})
it('closes live sessions when the HTTP service shuts down', async () => {
  const { connect, calls, stop } = await setup()
  const { ws } = await connect()
  const closed = once(ws, 'close')
  stop()
  await closed
  expect(calls[0]!.close).toHaveBeenCalledOnce()
})

it('propagates revisions to both calls without restarting, ignores stale updates and leaves previews alone', async () => {
  const record = { ...defaults, revision: '1' }
  const bus = new Settings({ get: async () => record, update: vi.fn() })
  const { connect, calls } = await setup({}, undefined, bus)
  const a = await connect(),
    b = await connect()
  await connect(true)
  const start = performance.now()
  bus.publish({ ...record, tone: 'Formal', speed: 1.3, revision: '3' })
  bus.publish({ ...record, tone: 'Friendly', revision: '2' })
  bus.publish({ ...record, tone: 'Empathetic', speed: 0.7, revision: '4' })
  console.info('two tone dispatches to two mock sessions ms', performance.now() - start)
  for (const client of [a, b])
    await vi.waitFor(() =>
      expect(client.events.at(-1)).toEqual({
        type: 'settings',
        speed: 0.7,
        tone: 'Empathetic',
        revision: '4',
      }),
    )
  for (const call of calls.slice(0, 2)) {
    expect(call.tone.mock.calls).toEqual([['Formal'], ['Empathetic']])
    expect(call.close).not.toHaveBeenCalled()
  }
  expect(calls[2]!.tone).not.toHaveBeenCalled()
  expect(calls).toHaveLength(3)
})

it('records real connections only and distinguishes idle end, provider failure and dropped sockets', async () => {
  const db = {
    create: vi.fn(async () => {}),
    finish: vi.fn(async () => true),
    process: vi.fn(),
    recover: vi.fn(),
    append: vi.fn(),
    list: vi.fn(),
    detail: vi.fn(),
  }
  const journals = new Journals(db)
  const settings = new Settings({
    get: async () => ({ ...defaults, revision: '1' }),
    update: vi.fn(),
  })
  const { connect, calls } = await setup({}, undefined, settings, journals)
  const preview = await connect(true)
  preview.ws.close()
  const a = await connect(),
    b = await connect(),
    c = await connect()
  a.ws.send(JSON.stringify({ type: 'inactivity', language: 'Hindi', closing: true }))
  a.ws.send(JSON.stringify({ type: 'end', reason: 'silence' }))
  b.ws.terminate()
  calls[3]!.fail(Error('provider'))
  await vi.waitFor(() => expect(db.finish).toHaveBeenCalledTimes(3))
  await journals.drain()
  expect(db.create).toHaveBeenCalledTimes(3)
  expect(db.append).toHaveBeenCalledOnce()
  expect(c.events.some((e) => e.type === 'error')).toBe(true)
  expect(db.finish.mock.calls.map((args) => (args as unknown[])[1]).sort()).toEqual([
    'disconnect',
    'provider',
    'silence',
  ])
})

it.each(['provider timeout', '429 quota exhausted', 'malformed structured output'])(
  'finalizes once for %s without sending provider detail to storage',
  async (message) => {
    const db = {
      create: vi.fn(async () => {}),
      finish: vi.fn(async () => true),
      process: vi.fn(),
      recover: vi.fn(),
      append: vi.fn(),
      list: vi.fn(),
      detail: vi.fn(),
    }
    const journals = new Journals(db)
    const settings = new Settings({
      get: async () => ({ ...defaults, revision: '1' }),
      update: vi.fn(),
    })
    const { connect, calls } = await setup({}, undefined, settings, journals)
    const client = await connect()
    const closed = once(client.ws, 'close')
    calls[0]!.fail(Error(message))
    await closed
    await journals.drain()
    expect(db.finish).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      'provider',
      expect.any(Date),
      false,
    )
    expect(JSON.stringify(db.finish.mock.calls)).not.toContain(message)
    expect(db.process).toHaveBeenCalledOnce()
  },
)

it('uses one effective language for provider, silence controls and call snapshot without changing the brand', async () => {
  const brand = { ...defaults, language: 'Hindi' as const, revision: '1' }
  const settings = new Settings({ get: async () => brand, update: vi.fn() })
  const db = {
    create: vi.fn(async () => {}),
    finish: vi.fn(async () => true),
    process: vi.fn(),
    recover: vi.fn(),
    append: vi.fn(),
    list: vi.fn(),
    detail: vi.fn(),
  }
  const journals = new Journals(db)
  const open = vi.fn<OpenSession>(async (_config, _start, emit) => {
    emit({ type: 'ready' })
    return sessions()
  })
  const { connect } = await setup({}, open, settings, journals)
  for (const choice of ['auto', 'English', 'Hinglish', undefined]) {
    const expected = choice ?? 'Hindi'
    const { ws, events } = await connect(false, choice)
    expect(open.mock.lastCall?.[4]?.language).toBe(expected)
    expect(events).toContainEqual(
      expect.objectContaining({ connection: 'connected', language: expected }),
    )
    expect(db.create).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      expect.any(Date),
      expect.objectContaining({ language: expected }),
    )
    ws.close()
    await once(ws, 'close')
  }
  await journals.drain()
  expect(brand.language).toBe('Hindi')
  expect(settings.store.update).not.toHaveBeenCalled()
})
it('rejects unsupported caller language before provider setup', async () => {
  const { client, calls } = await setup()
  const { ws } = client()
  await once(ws, 'open')
  ws.send(JSON.stringify({ ...start, language: 'invalid' }))
  expect((await once(ws, 'close'))[0]).toBe(1008)
  expect(calls).toHaveLength(0)
})

it('blocks unauthenticated previews and tone controls but accepts public calls', async () => {
  const { client, connect, calls } = await setup()
  const bad = client()
  await once(bad.ws, 'open')
  bad.ws.send(JSON.stringify({ ...start, preview: true }))
  expect((await once(bad.ws, 'close'))[0]).toBe(1008)
  expect(calls).toHaveLength(0)
  const publicCall = await connect()
  publicCall.ws.send(JSON.stringify({ type: 'tone', tone: 'Formal' }))
  expect((await once(publicCall.ws, 'close'))[0]).toBe(1008)
  expect(calls[0]!.tone).not.toHaveBeenCalled()
})

it('accepts the exact hosted WebSocket host and origin behind a proxy', async () => {
  const origin = 'https://demo.example.org'
  const { port } = await setup({
    NODE_ENV: 'production',
    WEB_ORIGIN: origin,
    PUBLIC_API_ORIGIN: 'https://api.example.org',
  })
  const socket = new WebSocket('ws://127.0.0.1:' + port + voicePath, {
    origin,
    headers: { Host: 'api.example.org', 'X-Forwarded-For': '192.0.2.10' },
  })
  try {
    await once(socket, 'open')
    expect(socket.readyState).toBe(WebSocket.OPEN)
  } finally {
    socket.terminate()
  }
})
