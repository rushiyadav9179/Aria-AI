import { CallMemory } from '../src/voice/memory.js'
import { replyLanguage } from '../src/voice/replies.js'
import type { Request } from '../src/intelligence/store.js'
vi.mock('../src/intelligence/store.js', async (original) => {
  const actual = await original<typeof import('../src/intelligence/store.js')>()
  return {
    ...actual,
    postgresStore: async ({ operation: op }: Request) => ({
      result:
        op.kind === 'deny'
          ? op.result
          : op.kind === 'cancel'
            ? {
                verified: true,
                status: 'Cancelled',
                outcome: 'cancelled',
                order: op.grant.pair.order_id,
              }
            : op.kind === 'handoff'
              ? { verified: false, simulated: true, outcome: 'handoff_recorded' }
              : op.pair.order_id === 'ORD-103' && op.pair.phone_digits === '1177'
                ? {
                    verified: true,
                    status: 'Processing',
                    ...(op.cancel
                      ? { order: op.pair.order_id }
                      : op.previous
                        ? { items: [{ name: 'Synthetic cleanser', quantity: 1, price_paise: 100 }] }
                        : {}),
                    outcome: op.cancel ? 'confirmation_required' : 'lookup_success',
                  }
                : actual.failure('verification_failed'),
      grant:
        op.kind === 'lookup' && op.pair.phone_digits === '1177' && op.pair.order_id === 'ORD-103'
          ? { pair: op.pair, ref: 'private', version: '1' }
          : undefined,
      durationMs: 1,
      queryMs: 0,
      acquireMs: 0,
    }),
  }
})
import { expect, it, vi } from 'vitest'
import type { LiveConnectParameters, LiveServerMessage } from '@google/genai'
import { parseEnv } from '../src/env.js'
import { openGemini } from '../src/voice/gemini.js'

const mock = vi.hoisted(() => ({
  options: vi.fn(),
  connect: vi.fn(),
  sendRealtimeInput: vi.fn(),
  sendToolResponse: vi.fn(),
  sendClientContent: vi.fn(),
  close: vi.fn(),
}))
vi.mock('@google/genai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@google/genai')>()),
  GoogleGenAI: class {
    live = { connect: mock.connect }
    constructor(options: unknown) {
      mock.options(options)
    }
  },
}))
it('adapts Gemini Live configuration, audio, transcript events, control notes and tool results without networking', async () => {
  let callbacks!: LiveConnectParameters['callbacks']
  mock.connect.mockImplementation(async (params: LiveConnectParameters) => {
    callbacks = params.callbacks
    return mock
  })
  const emit = vi.fn(),
    fail = vi.fn()
  const session = await openGemini(
    parseEnv({ GEMINI_API_KEY: 'test-only' }),
    { type: 'start', voice: 'Aoede', tone: 'Formal', preview: false },
    emit,
    fail,
  )
  expect(mock.options).toHaveBeenCalledWith(expect.objectContaining({ apiVersion: 'v1beta' }))
  expect(mock.connect).toHaveBeenCalledWith(
    expect.objectContaining({ model: 'gemini-3.1-flash-live-preview' }),
  )
  const pcm = Buffer.alloc(640, 6)
  session.audio(pcm)
  expect(mock.sendRealtimeInput).toHaveBeenCalledWith({
    audio: { data: pcm.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
  })
  session.tone('Empathetic')
  expect(mock.sendClientContent).toHaveBeenCalledWith(
    expect.objectContaining({ turnComplete: false }),
  )
  session.preview()
  expect(mock.sendRealtimeInput).toHaveBeenCalledWith({ text: expect.stringContaining('Aria') })
  const receive = (value: Partial<LiveServerMessage>) =>
    callbacks.onmessage(value as LiveServerMessage)
  receive({ setupComplete: {} })
  receive({
    serverContent: {
      interimInputTranscription: { text: 'Hi' },
      inputTranscription: { text: 'Hi Aria' },
      outputTranscription: { text: 'Hello' },
      turnComplete: true,
      modelTurn: {
        parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.toString('base64') } }],
      },
    },
  })
  receive({
    serverContent: {
      inputTranscription: { text: 'Track my order ORD-103', finished: true },
      turnComplete: true,
    },
  })
  receive({ serverContent: { inputTranscription: { text: '1177', finished: true } } })
  receive({
    toolCall: {
      functionCalls: [
        { id: '1', name: 'get_order_details', args: { order_id: 'ORD-103', phone_digits: '1177' } },
      ],
    },
  })
  receive({ serverContent: { interrupted: true, turnComplete: true } })
  await vi.waitFor(() => expect(emit).toHaveBeenCalledWith({ type: 'interrupt' }))
  expect(emit).toHaveBeenCalledWith({ type: 'done' })
  expect(emit).toHaveBeenCalledWith({ type: 'ready' })
  expect(emit).toHaveBeenCalledWith({
    type: 'transcript',
    speaker: 'customer',
    partial: true,
    text: 'Hi',
  })
  expect(emit).toHaveBeenCalledWith({
    type: 'transcript',
    speaker: 'aria',
    partial: false,
    text: 'Hello',
  })
  expect(emit).toHaveBeenCalledWith(pcm)
  expect(emit).toHaveBeenCalledWith({ type: 'interrupt' })
  expect(mock.sendToolResponse).toHaveBeenCalledWith({
    functionResponses: [
      {
        id: '1',
        name: 'get_order_details',
        response: { verified: true, outcome: 'lookup_success', status: 'Processing' },
      },
    ],
  })
  receive({
    serverContent: {
      interimInputTranscription: { text: 'Track ORD-103 1177' },
      outputTranscription: { text: 'Verified' },
    },
  })
  receive({
    toolCall: {
      functionCalls: [
        { id: '2', name: 'get_order_details', args: { order_id: 'ORD-103', phone_digits: '1177' } },
      ],
    },
  })
  await vi.waitFor(
    () =>
      expect(mock.sendToolResponse).toHaveBeenLastCalledWith({
        functionResponses: [
          {
            id: '2',
            name: 'get_order_details',
            response: {
              verified: false,
              outcome: 'verification_incomplete',
              error: 'Verification incomplete',
              next: 'await_request',
            },
          },
        ],
      }),
    { timeout: 2500 },
  )
  session.close()
  expect(mock.close).toHaveBeenCalledOnce()
  expect(fail).not.toHaveBeenCalled()
})

async function timingSession(mode = 'development', language = 'Hindi') {
  let sequence = 0
  const events = vi.fn()
  mock.sendToolResponse.mockClear()
  let callbacks!: LiveConnectParameters['callbacks']
  mock.connect.mockImplementation(async (params: LiveConnectParameters) => {
    callbacks = params.callbacks
    return mock
  })
  const session = await openGemini(
    parseEnv({ GEMINI_API_KEY: 'test-only', ARIA_LANGUAGE: language, NODE_ENV: mode }),
    { type: 'start', voice: 'Kore', tone: 'Friendly', preview: false },
    events,
    vi.fn(),
  )
  const receive = async (m: Partial<LiveServerMessage>) => {
    callbacks.onmessage(m as LiveServerMessage)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return {
    session,
    events,
    receive,
    input: (text: string, finished?: boolean) =>
      receive({ serverContent: { inputTranscription: { text, finished } } }),
    request: (digits = '1177') =>
      receive({
        toolCall: {
          functionCalls: [
            {
              id: sequence++ === 0 ? 'a' : String(sequence),
              name: 'get_order_details',
              args: { order_id: 'ORD-103', phone_digits: digits },
            },
          ],
        },
      }),
    result: () => mock.sendToolResponse.mock.lastCall?.[0].functionResponses[0].response,
  }
}
it('waits for a late final transcription, honors the configured language and rejects a subsequent mismatch', async () => {
  const { session, input, receive, request, result } = await timingSession()
  expect(mock.connect.mock.lastCall?.[0].config.systemInstruction).toContain(
    'Reply in natural Hindi',
  )
  await request()
  await input('Track ORD-103. My phone digits are 11', false)
  expect(result()).toBeUndefined()
  await input('77.', true)
  expect(result()).toEqual({ verified: true, outcome: 'lookup_success', status: 'Processing' })
  await receive({ serverContent: { turnComplete: true } })
  await input('Track ORD-103. My phone digits are 9999.', true)
  await request('9999')
  expect(result()).toEqual({
    verified: false,
    outcome: 'verification_failed',
    error: 'Verification failed',
  })
  session.close()
})
it.each([
  'unfinished',
  'missing',
  'unflagged',
  'interrupt',
  'cancel',
  'close',
  'boundary',
] as const)('handles %s evidence at a tool deadline', async (mode) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const { session, input, request, receive, result, events } = await timingSession()
    if (mode !== 'missing')
      await input(
        'Track ORD-103. My phone digits are 1177.',
        mode === 'unflagged' ? undefined : false,
      )
    await request()
    expect(result()).toBeUndefined()
    if (mode === 'interrupt') await receive({ serverContent: { interrupted: true } })
    if (mode === 'boundary') await receive({ serverContent: { turnComplete: true } })
    if (mode === 'cancel') await receive({ toolCallCancellation: { ids: ['a'] } })
    if (mode === 'close') session.close()
    await vi.advanceTimersByTimeAsync(1000)
    if (['close', 'interrupt', 'cancel'].includes(mode)) expect(result()).toBeUndefined()
    else if (mode === 'unflagged')
      expect(result()).toEqual({ verified: true, outcome: 'lookup_success', status: 'Processing' })
    else
      expect(result()).toEqual({
        verified: false,
        outcome: 'verification_incomplete',
        error: 'Verification incomplete',
        next: 'repeat_request',
      })
    if (mode === 'missing') {
      await input('Track ORD-103 1177', true)
      await receive({ serverContent: { turnComplete: true } })
      await vi.waitFor(() =>
        expect(
          events.mock.calls.filter(([event]) => event.outcome === 'lookup_success'),
        ).toHaveLength(1),
      )
    }
    session.close()
  } finally {
    vi.useRealTimers()
  }
})
it('waits across separately transcribed sentences without consuming the first segment', async () => {
  const { session, input, request, result } = await timingSession()
  await input('Track ORD-103', true)
  await request()
  expect(result()).toBeUndefined()
  await input('My phone digits are 1177.', true)
  expect(result()).toEqual({ verified: true, outcome: 'lookup_success', status: 'Processing' })
  session.close()
})
it('uses new input events to settle beyond 450 ms without waiting out the cap', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, input, request, result, events } = await timingSession()
    await request()
    await vi.advanceTimersByTimeAsync(370)
    await input('Track O R D 1 0 3. My phone digits are ', false)
    await vi.advanceTimersByTimeAsync(300)
    expect(result()).toBeUndefined()
    await input('1 1 7 7', true)
    expect(result()).toEqual({ verified: true, outcome: 'lookup_success', status: 'Processing' })
    const notices = events.mock.calls
      .map(([event]) => event.message)
      .filter(Boolean)
      .join(' ')
    expect(notices).toContain('lookup waited 670 ms')
    expect(notices.replace(/tool reference [a-f0-9-]{36}/g, '')).not.toMatch(
      /phone digits|1177|Processing|O R D/,
    )
    session.close()
  } finally {
    vi.useRealTimers()
  }
})
it('bounds a stream of unfinished fragments and does not leak data into the result', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, request, input, result } = await timingSession()
    await request()
    for (const part of ['Track', ' ORD103', ' 1177']) {
      await vi.advanceTimersByTimeAsync(350)
      await input(part, false)
    }
    await vi.advanceTimersByTimeAsync(150)
    expect(result()).toEqual({
      verified: false,
      outcome: 'verification_incomplete',
      error: 'Verification incomplete',
      next: 'repeat_request',
    })
    session.close()
  } finally {
    vi.useRealTimers()
  }
})
it.each([
  ['My order… um… obrigado?', 'clarify_intent'],
  ['p o r d 1 0 3 my phone number digits are 1 1 7 7', 'confirm_identifier_and_intent'],
  ['Track ORD103', 'ask_last_four'],
  ['Track my order', 'ask_order_id'],
])(
  'returns limited guidance for missing evidence and suppresses production traces %#',
  async (text, next) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { session, request, input, result, events } = await timingSession('production')
      await input(text!, true)
      await request()
      await vi.advanceTimersByTimeAsync(450)
      expect(result()).toEqual({
        verified: false,
        outcome: 'verification_incomplete',
        error: 'Verification incomplete',
        next,
      })
      expect(events.mock.calls.some(([event]) => event.type === 'notice')).toBe(false)
      session.close()
    } finally {
      vi.useRealTimers()
    }
  },
)

it('keeps tracking across an ambiguous tool result and consumes the corrected evidence only once', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const { session, input, receive, request, result, events } = await timingSession()
    const done = () => receive({ serverContent: { turnComplete: true } })
    await input('Track my order.', true)
    await done()
    await input('p o r d 1 0 3 my phone number digits are 1 1 7 7', true)
    await request()
    await vi.advanceTimersByTimeAsync(450)
    expect(result()).toEqual({
      verified: false,
      outcome: 'verification_incomplete',
      error: 'Verification incomplete',
      next: 'confirm_identifier_and_intent',
    })
    expect(events).toHaveBeenCalledWith({
      type: 'tool',
      name: 'get_order_details',
      verified: false,
      incomplete: true,
      outcome: 'verification_incomplete',
      durationMs: 1,
    })
    await done()
    await input('ORD103', true)
    await done()
    await input('Phone number is 1177.', true)
    await request()
    expect(result()).toEqual({ verified: true, outcome: 'lookup_success', status: 'Processing' })
    await done()
    await input('Track ORD103 my phone digits are 9999', true)
    await request()
    expect(result()).toEqual({
      verified: false,
      outcome: 'verification_failed',
      error: 'Verification failed',
    })
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('correlates cancellation and simulated handoff with provider ids and withholds grants', async () => {
  const { input, request, session, receive, result } = await timingSession()
  await input('Cancel ORD103 phone digits 1177', true)
  await request()
  expect(result().outcome).toBe('confirmation_required')
  expect(JSON.stringify(result())).not.toMatch(/private|1177/)
  await receive({
    serverContent: {
      outputTranscription: { text: 'Should I cancel order ORD-103?' },
      turnComplete: true,
    },
  })
  session.tone('Formal')
  session.tone('Empathetic')
  await input('Yes.', true)
  await receive({
    toolCall: {
      functionCalls: [{ id: 'cancel-id', name: 'cancel_order', args: { order_id: 'ORD-103' } }],
    },
  })
  expect(mock.sendToolResponse.mock.lastCall?.[0].functionResponses[0]).toEqual({
    id: 'cancel-id',
    name: 'cancel_order',
    response: { outcome: 'cancelled', verified: true, order: 'ORD-103', status: 'Cancelled' },
  })
  await receive({ serverContent: { turnComplete: true } })
  await input('I need a human', true)
  await receive({
    toolCall: {
      functionCalls: [{ id: 'human-id', name: 'transfer_to_human', args: { reason: 'requested' } }],
    },
  })
  expect(mock.sendToolResponse.mock.lastCall?.[0].functionResponses[0]).toEqual({
    id: 'human-id',
    name: 'transfer_to_human',
    response: { outcome: 'handoff_recorded', verified: false, simulated: true },
  })
  session.close()
})
it('rejects parallel requests and unknown tools without echoing arguments', async () => {
  const { session, input, receive } = await timingSession()
  await input('Track ORD103 1177', true)
  await receive({
    toolCall: {
      functionCalls: [
        { id: 'one', name: 'cancel_order', args: { order_id: 'ORD103' } },
        { id: 'two', name: 'unknown', args: { private: 'never' } },
      ],
    },
  })
  const replies = mock.sendToolResponse.mock.calls.map(([x]) => x.functionResponses[0])
  expect(replies.map((x) => x.id).sort()).toEqual(['one', 'two'])
  expect(replies.every((x) => x.response.verified === false)).toBe(true)
  expect(JSON.stringify(replies)).not.toMatch(/never|ORD103|1177/)
  session.close()
})

it('does not lock out a later exact pair after provider clarification attempts', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const { input, receive, request, result, session } = await timingSession()
    for (const phrase of ['Track my order', 'Track ORT103', 'Track my order', 'Track ORD103']) {
      await input(phrase)
      await request()
      await vi.advanceTimersByTimeAsync(500)
      expect(result().outcome).toBe('verification_incomplete')
      await receive({ serverContent: { turnComplete: true } })
    }
    await input('My order ID is ORD-103')
    await input('and my phone number is 1177')
    await request()
    await vi.advanceTimersByTimeAsync(500)
    expect(result().outcome).toBe('lookup_success')
    session.close()
  } finally {
    vi.useRealTimers()
  }
})
it.each([true, false])(
  'typed verification and explicit decision %s require a real matching readback and one-use challenge',
  async (confirm) => {
    const { session, events } = await timingSession()
    mock.sendRealtimeInput.mockClear()
    const submit = session.assist!
    const wait = () => new Promise<void>((resolve) => setImmediate(resolve))
    submit({ action: 'verify', intent: 'cancel', order: 'ORD-103', digits: '1177' })
    await wait()
    const actions = () => events.mock.calls.map(([e]) => e).filter((e) => e.type === 'tool')
    expect(actions()[0].outcome).toBe('confirmation_required')
    const readback = events.mock.calls.findIndex(
      ([e]) => e.localVoice === 'Hindi' && e.text === 'क्या मैं ऑर्डर ORD-103 रद्द कर दूँ?',
    )
    expect(readback).toBeGreaterThanOrEqual(0)
    expect(events.mock.calls.findIndex(([e]) => e.type === 'challenge')).toBeGreaterThan(readback)
    expect(mock.sendRealtimeInput).not.toHaveBeenCalled()
    const challenge = events.mock.calls.find(([e]) => e.type === 'challenge')![0]
    const decision = {
      action: 'decision' as const,
      order: 'ORD-103',
      token: challenge.token,
      confirm,
    }
    submit(decision)
    await wait()
    submit({ ...decision, confirm: true })
    await wait()
    expect(actions().filter((e) => e.outcome === 'cancelled')).toHaveLength(confirm ? 1 : 0)
    expect(JSON.stringify([events.mock.calls, mock.sendRealtimeInput.mock.calls])).not.toContain(
      '1177',
    )
    session.close()
  },
)
it('shares the three exact attempts across typed and voice credentials', async () => {
  const { session, input, request, events } = await timingSession()
  for (let i = 0; i < 3; i++) {
    session.assist!({ action: 'verify', intent: 'track', order: 'ORD-103', digits: '9999' })
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  await input('Track ORD103 phone 1177', true)
  await request()
  const results = events.mock.calls.filter(([e]) => e.type === 'tool')
  expect(results).toHaveLength(4)
  expect(events).toHaveBeenCalledWith({
    type: 'feedback',
    message: 'Verification limit reached. Start a new call to try again.',
  })
  expect(results.every(([e]) => !e.verified && !e.order && !e.status)).toBe(true)
  session.close()
})

it('waits for an initial late final transcript after tool-first delivery', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, request, input, result } = await timingSession()
    await request()
    await vi.advanceTimersByTimeAsync(750)
    expect(result()).toBeUndefined()
    await input('मुझे अपना ऑर्डर ओ आर डी १०३ ट्रैक करना है। फोन नंबर ११७७', true)
    expect(result().outcome).toBe('lookup_success')
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('processes a valid transcript arriving after a missing-transcript lookup deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, request, input, receive, events } = await timingSession('development')
    await request()
    await vi.advanceTimersByTimeAsync(1000)
    expect(events.mock.calls.some(([event]) => event.outcome === 'verification_incomplete')).toBe(
      true,
    )

    await input('Track ORD103 phone digits 1177', true)
    await receive({ serverContent: { turnComplete: true } })

    expect(events.mock.calls.filter(([event]) => event.outcome === 'lookup_success')).toHaveLength(
      1,
    )
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('preserves the order after five digits, asks for exactly four, then accepts a valid suffix', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, input, request, receive, events } = await timingSession('development')
    await input('Track ORD103', true)
    await receive({ serverContent: { turnComplete: true } })
    await input('11773', true)
    await request('11773')
    await vi.advanceTimersByTimeAsync(500)
    await receive({ serverContent: { turnComplete: true } })
    expect(events.mock.calls.some(([event]) => event.outcome === 'verification_incomplete')).toBe(
      true,
    )
    expect(
      events.mock.calls.some(
        ([event]) => event.type === 'notice' && /operation · deny/.test(event.message),
      ),
    ).toBe(true)
    expect(
      events.mock.calls.some(
        ([event]) => event.speaker === 'aria' && /ठीक चार अंक/.test(event.text),
      ),
    ).toBe(true)

    await input('1177', true)
    await receive({ serverContent: { turnComplete: true } })
    await vi.waitFor(() =>
      expect(
        events.mock.calls.filter(([event]) => event.outcome === 'lookup_success'),
      ).toHaveLength(1),
    )
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('preserves an order after incomplete suffix digits and accepts the corrected four digits', async () => {
  const { session, input, request, receive, events } = await timingSession('development')
  await input('Track ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  await input('11', true)
  await request('0011')
  await receive({ serverContent: { turnComplete: true } })
  expect(events.mock.calls.some(([event]) => event.outcome === 'verification_incomplete')).toBe(
    true,
  )

  await input('1177', true)
  await receive({ serverContent: { turnComplete: true } })
  await vi.waitFor(() =>
    expect(events.mock.calls.filter(([event]) => event.outcome === 'lookup_success')).toHaveLength(
      1,
    ),
  )
  session.close()
})

it('accepts a split transcript after the lookup deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, request, input, receive, events } = await timingSession('development')
    await request()
    await vi.advanceTimersByTimeAsync(1000)
    await input('Track ORD103 phone digits ', false)
    await input('1177', true)
    await receive({ serverContent: { turnComplete: true } })
    await vi.waitFor(() =>
      expect(
        events.mock.calls.filter(([event]) => event.outcome === 'lookup_success'),
      ).toHaveLength(1),
    )
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('accepts fresh evidence after an interruption following the lookup deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, request, input, receive, events } = await timingSession('development')
    await request()
    await vi.advanceTimersByTimeAsync(1000)
    await receive({ serverContent: { interrupted: true } })
    await input('Track ORD103 phone digits 1177', true)
    await receive({ serverContent: { turnComplete: true } })
    await vi.waitFor(() =>
      expect(
        events.mock.calls.filter(([event]) => event.outcome === 'lookup_success'),
      ).toHaveLength(1),
    )
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('emits sanitized turn diagnostics and distinguishes a mock from a database query', async () => {
  const { session, input, request, receive, events } = await timingSession('development')
  await receive({ serverContent: { interimInputTranscription: { text: '11773' } } })
  await input('Track ORD103 phone digits 1177', true)
  await request()
  await vi.waitFor(() =>
    expect(events.mock.calls.filter(([event]) => event.outcome === 'lookup_success')).toHaveLength(
      1,
    ),
  )
  await receive({ serverContent: { turnComplete: true } })
  const trace = events.mock.calls
    .map(([event]) => event.message)
    .filter((message) => typeof message === 'string' && message.startsWith('Verification'))
    .join(' ')
  expect(trace).toMatch(/turn 1 · correlation [a-f0-9-]{36}/)
  expect(trace).toContain('transcript interim · digits 5 · evidence skipped')
  expect(trace).toContain('transcript final · digits 7 · evidence accepted')
  expect(trace).toContain('authorization ·')
  expect(trace).toContain('executor operation · lookup')
  expect(trace).toContain('verified-order repository query · not executed')
  expect(trace).toContain('tool lookup_success')
  expect(trace).toContain('order state · pending false · confirmed true')
  expect(trace).toContain('reply source · local verification')
  expect(trace).not.toMatch(/ORD-?103|1177|Track ORD|Processing|test-only/)
  session.close()
})

it('does not revive cancellation consent from a transcript arriving after a deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const { session, input, request, receive, events } = await timingSession('development')
    await input('Cancel ORD103 phone digits 1177', true)
    await request()
    await vi.waitFor(() =>
      expect(events.mock.calls.some(([event]) => event.outcome === 'confirmation_required')).toBe(
        true,
      ),
    )
    await receive({
      serverContent: {
        outputTranscription: { text: 'Should I cancel order ORD-103?' },
        turnComplete: true,
      },
    })
    expect(events.mock.calls.some(([event]) => event.type === 'challenge')).toBe(true)
    await receive({
      toolCall: {
        functionCalls: [{ id: 'late-cancel', name: 'cancel_order', args: { order_id: 'ORD-103' } }],
      },
    })
    await vi.advanceTimersByTimeAsync(1000)
    await input('Yes', true)
    await receive({ serverContent: { turnComplete: true } })
    expect(events.mock.calls.some(([event]) => event.outcome === 'cancelled')).toBe(false)
    expect(
      events.mock.calls.some(([event]) =>
        event.message?.includes('late transcript invalidates authorization and consent'),
      ),
    ).toBe(true)
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('verifies a confirmed ORT103 transcription even when no second provider tool is sent', async () => {
  const { session, input, receive, events } = await timingSession()
  await input('Track my order ORT103. My phone number digits are 1177.', true)
  await receive({
    serverContent: { outputTranscription: { text: 'Did you mean ORD-103?' }, turnComplete: true },
  })
  expect(events.mock.calls.some(([e]) => e.type === 'tool')).toBe(false)
  await input('Yes.', true)
  await receive({ serverContent: { turnComplete: true } })
  const records = events.mock.calls.map(([e]) => e).filter((e) => e.type === 'tool')
  expect(records).toHaveLength(1)
  expect(records[0]).toMatchObject({ outcome: 'lookup_success', verified: true })
  expect(JSON.stringify(events.mock.calls.filter(([e]) => e.type !== 'transcript'))).not.toContain(
    '1177',
  )
  session.close()
})
it('binds identifier buttons to one pending suggestion and consumes them once', async () => {
  const { session, input, receive, events } = await timingSession()
  await input('Track RD103 phone 1177', true)
  await receive({ serverContent: { turnComplete: true } })
  const offer = events.mock.calls.find(([e]) => e.type === 'identifier')![0]
  const request = {
    action: 'identifier' as const,
    order: offer.order,
    token: offer.token,
    confirm: true,
  }
  session.assist!({ ...request, order: 'ORD-104' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(events.mock.calls.some(([e]) => e.type === 'tool')).toBe(false)
  session.assist!(request)
  await new Promise<void>((resolve) => setImmediate(resolve))
  session.assist!(request)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(events.mock.calls.filter(([e]) => e.outcome === 'lookup_success')).toHaveLength(1)
  session.close()
})

it('tracks a corrected ID, switches language and intent, then cancels only on the next explicit consent', async () => {
  const { session, events, input, receive } = await timingSession('development', 'auto')
  const say = async (text: string) => {
    await input(text, true)
    await receive({
      serverContent: {
        outputTranscription: { text: 'Please give your credentials again.' },
        turnComplete: true,
      },
    })
  }
  const outcomes = () =>
    events.mock.calls.filter(([e]) => e.type === 'tool').map(([e]) => e.outcome)
  await say('Track ORT103 phone 1177')
  await say('Yes')
  expect(outcomes()).toEqual(['lookup_success'])
  await say('अब इसे रद्द कर दो')
  expect(outcomes()).toEqual(['lookup_success', 'confirmation_required'])
  expect(events).toHaveBeenCalledWith(
    expect.objectContaining({ localVoice: 'Hindi', text: 'क्या मैं ऑर्डर ORD-103 रद्द कर दूँ?' }),
  )
  await say('Haan ji')
  expect(outcomes()).toEqual(['lookup_success', 'confirmation_required', 'cancelled'])
  expect(JSON.stringify(events.mock.calls)).not.toContain('give your credentials')
  session.close()
})
it('rejects stale provider digits and suppresses false speech and captions after a prior success', async () => {
  const { session, events, input, request, receive, result } = await timingSession()
  await input('Track ORD103 phone 1177', true)
  await request()
  await receive({ serverContent: { turnComplete: true } })
  expect(result().verified).toBe(true)
  await input('मेरे फोन के अंतिम चार अंक नौ नौ नौ नौ हैं', true)
  await receive({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm', data: 'AAAA' } }] },
    },
  })
  await request('1177')
  await receive({
    serverContent: {
      outputTranscription: { text: 'Verified, order cancelled, transferred.' },
      turnComplete: true,
    },
  })
  expect(result().verified).toBe(false)
  expect(
    events.mock.calls.some(([e]) => Buffer.isBuffer(e) || e.text?.includes('transferred')),
  ).toBe(false)
  expect(events).toHaveBeenCalledWith(
    expect.objectContaining({ text: expect.stringContaining('पुष्टि नहीं हुई') }),
  )
  await input('Cancel it', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(events.mock.calls.some(([e]) => e.type === 'challenge')).toBe(false)
  session.close()
})
it.each(['missing', 'wrong tool', 'wrong reason'])(
  'records an explicit human request despite %s',
  async (mode) => {
    const { session, events, input, request, receive } = await timingSession()
    await input('I want to speak with someone', true)
    if (mode === 'wrong tool') await request()
    if (mode === 'wrong reason')
      await receive({
        toolCall: {
          functionCalls: [{ name: 'transfer_to_human', id: 'h', args: { reason: 'uncovered' } }],
        },
      })
    await receive({ serverContent: { turnComplete: true } })
    expect(events.mock.calls.filter(([e]) => e.outcome === 'handoff_recorded')).toHaveLength(1)
    expect(events).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('डेमो') }),
    )
    session.close()
  },
)

it('ignores repeated provider calls, uses a verified order for cancellation and never treats ID confirmation as consent', async () => {
  const { session, events, input, receive, request, result } = await timingSession()
  const done = () => receive({ serverContent: { turnComplete: true } })
  await input('Cancel ORT-103 phone 1177', true)
  await done()
  await input('yes', true)
  await request()
  expect(result().outcome).toBe('confirmation_required')
  await request()
  expect(result().outcome).toBe('duplicate')
  await done()
  expect(events.mock.calls.some(([e]) => e.type === 'challenge')).toBe(true)
  await input('yes', false)
  await done()
  await input('yes', true)
  await done()
  expect(events.mock.calls.some(([e]) => e.outcome === 'cancelled')).toBe(false)
  session.close()
})
it('survives an unflagged intent switch and suppresses a premature cancellation announcement', async () => {
  const { session, events, input, receive, request } = await timingSession()
  await input('Track ORD103 phone 1177', true)
  await request()
  await receive({ serverContent: { turnComplete: true } })
  await input('I just want to cancel my order')
  await receive({
    serverContent: { outputTranscription: { text: 'I cancelled it.' }, turnComplete: true },
  })
  expect(events.mock.calls.some(([e]) => e.type === 'challenge')).toBe(true)
  expect(events.mock.calls.some(([e]) => e.text === 'I cancelled it.')).toBe(false)
  session.close()
})
it('never accepts a false handoff after a negative request', async () => {
  const { session, events, input, receive } = await timingSession()
  await input('Do not transfer me to a human', true)
  await receive({
    serverContent: { outputTranscription: { text: 'Transfer successful.' }, turnComplete: true },
  })
  expect(
    events.mock.calls.some(([e]) => e.type === 'tool' || e.text === 'Transfer successful.'),
  ).toBe(false)
  session.close()
})

it('keeps general policy audio available on English questions beginning with Do', async () => {
  const { session, input, receive, events } = await timingSession('development', 'auto')
  await input('Do you offer free shipping?', true)
  const pcm = Buffer.alloc(640)
  await receive({
    serverContent: {
      outputTranscription: { text: 'Shipping is free on orders of ₹499 and above.' },
      modelTurn: {
        parts: [{ inlineData: { mimeType: 'audio/pcm', data: pcm.toString('base64') } }],
      },
      turnComplete: true,
    },
  })
  expect(events).toHaveBeenCalledWith(pcm)
  session.close()
})

it('bounds each call to ten prior messages plus current and clears all memory on close', () => {
  const a = new CallMemory(),
    b = new CallMemory()
  const context = {
    intent: 'unknown',
    verification: 'unverified',
    pending: null,
    order: null,
    candidate: undefined,
  }
  for (const word of ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']) {
    expect(a.finalize('request ' + word, 'reply ' + word, context, false, false)).toBeUndefined()
  }
  expect(a.window).toHaveLength(11)
  expect(a.window[0]?.text).toBe('reply first')
  expect(a.window.at(-1)?.text).toBe('reply sixth')
  const update = a.finalize(
    'Digits ११७७, one one seven seven, एक एक सात सात, 1177',
    'Okay',
    context,
    true,
    true,
  )
  expect(update).not.toMatch(/1177|११७७|one one|एक एक|reply sixth/)
  expect(JSON.stringify(a.window)).not.toContain('1177')
  expect(b.window).toHaveLength(0)
  a.clear()
  expect(a.window).toHaveLength(0)
})
it('shares only missing replies and state across tracking, products, policy, refusal, and fresh consent', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  mock.sendClientContent.mockClear()
  mock.sendRealtimeInput.mockClear()
  const turn = async (text: string, output = 'What can I help you with?') => {
    await input(text)
    await receive({ serverContent: { outputTranscription: { text: output }, turnComplete: true } })
  }
  const lines = () => events.mock.calls.filter(([e]) => e.speaker === 'aria').map(([e]) => e.text)
  await input('Track ORD-103 phone ', false)
  expect(mock.sendClientContent).not.toHaveBeenCalled()
  await input('1177', true)
  await request()
  await receive({ serverContent: { turnComplete: true } })
  await turn('What products did I order?')
  expect(lines().at(-1)).toContain('Synthetic cleanser')
  await turn('How long does delivery take?', 'Your order usually arrives in 3–5 business days.')
  expect(lines().at(-1)).toContain('3–5 business days')
  await turn('Please cancel it')
  expect(lines().at(-1)).toBe('Should I cancel order ORD-103?')
  await turn('No, keep it.')
  expect(lines().at(-1)).toContain('unchanged')
  await turn('Yes.')
  expect(events.mock.calls.some(([e]) => e.outcome === 'cancelled')).toBe(false)
  await turn('Cancel my order')
  await turn('Yes, please.')
  expect(events.mock.calls.filter(([e]) => e.outcome === 'cancelled')).toHaveLength(1)
  const updates = mock.sendClientContent.mock.calls.map(([u]) => u)
  expect(updates.every((u) => u.turnComplete === false)).toBe(true)
  const serialized = JSON.stringify(
    updates.map((u) => JSON.parse(u.turns[0].parts[0].text.split('request. ')[1])),
  )
  expect(serialized).toContain('"order":"ORD-103"')
  expect(serialized).toContain('"pending":"cancellation"')
  expect(serialized).toContain('"intent":"products"')
  expect(serialized).not.toMatch(/1177|phone_digits|Track ORD|How long|usually arrives|private/)
  expect(mock.sendRealtimeInput).not.toHaveBeenCalled()
  session.close()
})
it('keeps policy and human handoff available after rejected credentials, even with a spurious lookup', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  await input('Track ORD103 phone 9999', true)
  await request('9999')
  await receive({ serverContent: { turnComplete: true } })
  await input('How long does delivery take?', true)
  await request()
  await receive({
    serverContent: {
      outputTranscription: { text: 'Please verify your phone digits.' },
      turnComplete: true,
    },
  })
  await input('I need a human', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(events.mock.calls.filter(([e]) => e.type === 'tool').map(([e]) => e.outcome)).toEqual([
    'verification_failed',
    'handoff_recorded',
  ])
  const lines = events.mock.calls
    .filter(([e]) => e.speaker === 'aria')
    .map(([e]) => e.text)
    .join(' ')
  expect(lines).toContain('3–5 business days')
  expect(lines).not.toMatch(/Processing|repeat that|verify your phone/)
  session.close()
})

it('sends a silent revocation once on expiry and preserves a completed lookup through ordinary interruption', async () => {
  vi.useFakeTimers({ toFake: ['performance'] })
  try {
    const { session, input, receive, events } = await timingSession()
    mock.sendClientContent.mockClear()
    await input('Track ORD103 phone 1177', true)
    await receive({ serverContent: { turnComplete: true } })
    const updates = () => mock.sendClientContent.mock.calls.map(([u]) => u.turns[0].parts[0].text)
    expect(updates().at(-1)).toContain('"verification":"verified"')
    await receive({ serverContent: { interrupted: true } })
    expect(updates()).toHaveLength(1)
    vi.advanceTimersByTime(121000)
    session.audio(Buffer.alloc(640))
    session.audio(Buffer.alloc(640))
    expect(updates()).toHaveLength(2)
    expect(updates().at(-1)).toContain('"order":null')
    expect(events.mock.calls.filter(([e]) => e.speaker === 'aria')).toHaveLength(1)
    session.close()
  } finally {
    vi.useRealTimers()
  }
})

it('presents a verified lookup before provider audio finishes and speaks the result once', async () => {
  const { session, events, input, request, receive } = await timingSession()
  await input('Track ORD103 phone 1177', true)
  await request()
  const spoken = () =>
    events.mock.calls.filter(([e]) => e.localVoice && e.text.includes('Processing'))
  expect(spoken()).toHaveLength(1)
  await receive({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm', data: 'AAAA' } }] },
      turnComplete: true,
    },
  })
  expect(spoken()).toHaveLength(1)
  expect(events.mock.calls.some(([e]) => Buffer.isBuffer(e))).toBe(false)
  session.close()
})

it('accepts a standalone order ID, asks only for phone digits, and verifies on the next turn', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  await input('My order is ORD103.', true)
  await receive({
    serverContent: {
      outputTranscription: { text: 'Could you share the last four digits of your phone number?' },
      turnComplete: true,
    },
  })
  const firstReply = events.mock.calls
    .filter(([e]) => e.speaker === 'aria')
    .map(([e]) => e.text)
    .at(-1)
  expect(firstReply).toContain('last four digits')
  expect(firstReply).not.toMatch(/repeat that/i)
  await input('1177', true)
  await request()
  expect(events.mock.calls.some(([e]) => e.outcome === 'lookup_success')).toBe(true)
  session.close()
})

it('streams ordinary conversation PCM immediately before turnComplete without duplicate audio', async () => {
  const { session, events, input, receive } = await timingSession('development', 'auto')
  await input('Do you offer free shipping?', true)
  const pcm = Buffer.alloc(640, 3)
  await receive({
    serverContent: {
      modelTurn: {
        parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.toString('base64') } }],
      },
    },
  })
  expect(events.mock.calls.filter(([e]) => Buffer.isBuffer(e))).toHaveLength(1)
  await receive({
    serverContent: {
      outputTranscription: { text: 'Shipping is free on orders of ₹499 and above.' },
      turnComplete: true,
    },
  })
  expect(events.mock.calls.filter(([e]) => Buffer.isBuffer(e))).toHaveLength(1)
  expect(events).toHaveBeenCalledWith({
    type: 'transcript',
    speaker: 'aria',
    partial: false,
    text: 'Shipping is free on orders of ₹499 and above.',
  })
  session.close()
})

it('reports mismatched digits clearly, retains the order ID for retry, and enforces the 3-attempt limit', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  const ariaLines = () =>
    events.mock.calls.filter(([e]) => e.speaker === 'aria').map(([e]) => e.text)
  await input('ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(ariaLines().at(-1)).toContain('last four digits')

  // Wrong digits 1234 -> clear mismatch reply, NOT "Could you repeat that?"
  await input('1234', true)
  await request('1234')
  await receive({ serverContent: { turnComplete: true } })
  expect(ariaLines().at(-1)).toBe("Those digits don't match. Please try again.")

  // Retry with only the correct digits 1177 -> order ID ORD-103 was preserved
  await input('1177', true)
  await request('1177')
  expect(events.mock.calls.some(([e]) => e.outcome === 'lookup_success')).toBe(true)
  session.close()
})

it('enforces the verification attempt limit across repeated wrong digits on the retained order', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  await input('ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  for (const digits of ['1234', '5678', '9999']) {
    await input(digits, true)
    await request(digits)
    await receive({ serverContent: { turnComplete: true } })
  }
  await input('1177', true)
  await request('1177')
  await receive({ serverContent: { turnComplete: true } })
  expect(events).toHaveBeenCalledWith({
    type: 'feedback',
    message: 'Verification limit reached. Start a new call to try again.',
  })
  expect(events.mock.calls.some(([e]) => e.outcome === 'lookup_success')).toBe(false)
  session.close()
})

it('preserves ORD-103 and awaiting_suffix across barge-in and retries with digits alone without needing a provider tool call', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  const ariaLines = () =>
    events.mock.calls.filter(([e]) => e.speaker === 'aria').map(([e]) => e.text)
  const traces = () =>
    events.mock.calls
      .filter(([e]) => e.type === 'notice' && e.message.startsWith('Verification'))
      .map(([e]) => e.message)
      .join('\n')

  await input('ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  await input('1234', true)
  await request('1234')
  expect(ariaLines().at(-1)).toBe("Those digits don't match. Please try again.")

  // Caller interrupts Aria while hearing mismatch reply and immediately gives correct digits
  await receive({ serverContent: { interrupted: true } })
  // Incomplete fragment does not consume an attempt
  await input('11', false)
  await receive({ serverContent: { turnComplete: true } })
  // Digits alone, with NO Gemini tool call on the retry turn
  await input('1177', true)
  await receive({ serverContent: { turnComplete: true } })

  expect(events.mock.calls.filter(([e]) => e.outcome === 'lookup_success')).toHaveLength(1)
  expect(ariaLines().at(-1)).toContain('Processing')
  expect(traces()).toContain('interrupt preserved awaiting_suffix')
  expect(traces()).toContain('attempt 1/3')
  expect(traces()).not.toMatch(/1234|1177|ORD-?103/)
  session.close()
})

it('preserves ORD-103 and accepts retry digits arriving as a late transcript while consumed is true', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  const ariaLines = () =>
    events.mock.calls.filter(([e]) => e.speaker === 'aria').map(([e]) => e.text)
  const traces = () =>
    events.mock.calls
      .filter(([e]) => e.type === 'notice' && e.message.startsWith('Verification'))
      .map(([e]) => e.message)
      .join('\n')

  await input('ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  await input('1234', true)
  await request('1234')
  expect(ariaLines().at(-1)).toBe("Those digits don't match. Please try again.")

  // No turnComplete yet; retry digits arrive directly while consumed === true
  await input('1177', true)
  await receive({ serverContent: { turnComplete: true } })

  expect(events.mock.calls.filter(([e]) => e.outcome === 'lookup_success')).toHaveLength(1)
  expect(ariaLines().at(-1)).toContain('Processing')
  expect(traces()).toContain('late transcript started retry turn')
  expect(traces()).not.toMatch(/1234|1177|ORD-?103/)
  session.close()
})

it('switches auto language only on reliable evidence and keeps awaiting_suffix across filler or foreign noise', async () => {
  expect(replyLanguage('अ', 'English')).toBe('English')
  expect(replyLanguage('1234', 'English')).toBe('English')
  expect(replyLanguage('hai', 'English')).toBe('English')
  expect(replyLanguage('मेरा ऑर्डर ट्रैक करो', 'English')).toBe('Hindi')
  expect(replyLanguage('mera order kahan hai', 'English')).toBe('Hinglish')
  expect(replyLanguage('track my order', 'Hindi')).toBe('English')

  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  await input('ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  await input('1234', true)
  await request('1234')
  await receive({ serverContent: { turnComplete: true } })
  // Filler and foreign ASR noise should not drop ORD-103 or consume an attempt
  await input('uh', true)
  await receive({ serverContent: { turnComplete: true } })
  await input('obrigado', true)
  await receive({ serverContent: { turnComplete: true } })
  await input('1177', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(events.mock.calls.filter(([e]) => e.outcome === 'lookup_success')).toHaveLength(1)
  session.close()
})

it('clarifies standalone QRD103 before asking for phone digits and verifies only after explicit confirmation', async () => {
  const { session, events, input, receive } = await timingSession('development', 'auto')
  const ariaLines = () =>
    events.mock.calls.filter(([e]) => e.speaker === 'aria').map(([e]) => e.text)
  await input('My order is QRD103.', true)
  await receive({
    serverContent: {
      outputTranscription: { text: 'Did you mean ORD-103?' },
      turnComplete: true,
    },
  })
  expect(ariaLines().at(-1)).toBe('Did you mean ORD-103?')
  expect(events.mock.calls.some(([e]) => e.type === 'identifier' && e.order === 'ORD-103')).toBe(
    true,
  )
  await input('Yes', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(ariaLines().at(-1)).toContain('last four digits')
  expect(events.mock.calls.some(([e]) => e.outcome === 'lookup_success')).toBe(false)
  await input('1177', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(events.mock.calls.filter(([e]) => e.outcome === 'lookup_success')).toHaveLength(1)
  session.close()
})

it('treats numeric-only order reference 103 as an ambiguous confirmation candidate', async () => {
  const { session, events, input, receive } = await timingSession('development', 'auto')
  await input('103', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(events.mock.calls.some(([e]) => e.type === 'identifier' && e.order === 'ORD-103')).toBe(
    true,
  )
  expect(events.mock.calls.some(([e]) => e.type === 'tool')).toBe(false)
  session.close()
})

it('consistently reports lockout after 3 wrong attempts without asking for more credentials', async () => {
  const { session, events, input, receive, request } = await timingSession('development', 'auto')
  const ariaLines = () =>
    events.mock.calls.filter(([e]) => e.speaker === 'aria').map(([e]) => e.text)
  await input('ORD103', true)
  await receive({ serverContent: { turnComplete: true } })
  for (const digits of ['1234', '5678', '9999']) {
    await input(digits, true)
    await request(digits)
    await receive({ serverContent: { turnComplete: true } })
  }
  await input('1177', true)
  await receive({ serverContent: { turnComplete: true } })
  expect(ariaLines().at(-1)).toBe(
    'Verification limit reached. Please start a new call to try again.',
  )
  expect(events.mock.calls.some(([e]) => e.outcome === 'lookup_success')).toBe(false)
  session.close()
})
