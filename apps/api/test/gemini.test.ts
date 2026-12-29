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
                    outcome: op.cancel ? 'confirmation_required' : 'lookup_success',
                  }
                : actual.failure('verification_failed'),
      grant:
        op.kind === 'lookup' && op.cancel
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
  await vi.waitFor(() =>
    expect(mock.sendToolResponse).toHaveBeenLastCalledWith({
      functionResponses: [
        {
          id: '2',
          name: 'get_order_details',
          response: {
            verified: false,
            outcome: 'verification_incomplete',
            error: 'Verification incomplete',
            next: 'repeat_request',
          },
        },
      ],
    }),
  )
  session.close()
  expect(mock.close).toHaveBeenCalledOnce()
  expect(fail).not.toHaveBeenCalled()
})

async function timingSession(mode = 'development') {
  let sequence = 0
  const events = vi.fn()
  mock.sendToolResponse.mockClear()
  let callbacks!: LiveConnectParameters['callbacks']
  mock.connect.mockImplementation(async (params: LiveConnectParameters) => {
    callbacks = params.callbacks
    return mock
  })
  const session = await openGemini(
    parseEnv({ GEMINI_API_KEY: 'test-only', ARIA_LANGUAGE: 'Hindi', NODE_ENV: mode }),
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
    const { session, input, request, receive, result } = await timingSession()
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
    await vi.advanceTimersByTimeAsync(500)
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
      await request()
      await vi.advanceTimersByTimeAsync(500)
      expect(result()).toEqual({
        verified: false,
        outcome: 'verification_incomplete',
        error: 'Verification incomplete',
        next: 'repeat_request',
      })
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
