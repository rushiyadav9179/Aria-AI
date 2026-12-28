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
      modelTurn: {
        parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.toString('base64') } }],
      },
    },
  })
  receive({
    toolCall: {
      functionCalls: [
        { id: '1', name: 'get_order_details', args: { order_id: 'ORD-103', phone_digits: '1177' } },
      ],
    },
  })
  receive({ serverContent: { interrupted: true, turnComplete: true } })
  await vi.waitFor(() => expect(emit).toHaveBeenCalledWith({ type: 'done' }))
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
      { id: '1', name: 'get_order_details', response: { verified: true, status: 'Processing' } },
    ],
  })
  session.close()
  expect(mock.close).toHaveBeenCalledOnce()
  expect(fail).not.toHaveBeenCalled()
})
