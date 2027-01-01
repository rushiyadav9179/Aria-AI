import { setManagerCode } from '../src/access'
import { beforeEach } from 'vitest'
import { defaults } from '@aria/shared'
beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true, data: { ...defaults, revision: '1' } })),
  ),
)
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { App } from '../src/App'
const link = (name: string) => fireEvent.click(screen.getByRole('link', { name }))
const ready = () =>
  waitFor(() =>
    expect((screen.getByRole('button', { name: 'Start Call' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  )
import { VoiceSession, initial } from '../src/voice/session'
import { Detector } from '../src/voice/detection'
import type { Frame } from '../src/voice/audio'

const audio = vi.hoisted(() => ({
  bind: vi.fn(),
  mute: vi.fn(),
  clear: vi.fn(),
  close: vi.fn(),
  start: vi.fn(),
  push: vi.fn(),
  setSpeed: vi.fn(),
  flush: vi.fn(),
}))
vi.mock('../src/voice/audio', () => ({
  AudioEngine: class {
    constructor(...callbacks: unknown[]) {
      audio.bind(...callbacks)
      Object.assign(this, audio)
    }
  },
}))
class Socket {
  static OPEN = 1
  static current: Socket
  readyState = 1
  onmessage?: (event: { data: string | ArrayBuffer }) => void
  onopen?: () => void
  send = vi.fn()
  close = vi.fn()
  constructor() {
    Socket.current = this
  }
  event(data: unknown) {
    this.onmessage?.({ data: data instanceof ArrayBuffer ? data : JSON.stringify(data) })
  }
}
afterEach(() => {
  setManagerCode()
  cleanup()
  history.replaceState(null, '', '/')
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
it('opens once under StrictMode, mutes, changes settings, interrupts, ends and reconnects', async () => {
  vi.stubGlobal('WebSocket', Socket)
  setManagerCode('test-only-access')
  const { unmount } = render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  await ready()
  click('Start Call')
  await waitFor(() => expect(Socket.current).toBeDefined())
  const ws = Socket.current
  act(() => {
    ws.onopen?.()
    ws.event({ type: 'status', connection: 'connected', call: 'listening' })
  })
  expect(audio.start).toHaveBeenCalledOnce()
  click('Mute')
  expect(audio.mute).toHaveBeenCalledWith(true)
  click('Unmute')
  link('Manager portal')
  fireEvent.click(screen.getByLabelText('Formal'))
  expect(ws.send).toHaveBeenCalledWith(
    JSON.stringify({ type: 'tone', tone: 'Formal', accessCode: 'test-only-access' }),
  )
  fireEvent.change(screen.getByLabelText(/Speed/), { target: { value: '1.3' } })
  expect(audio.setSpeed).toHaveBeenCalledWith(1.3)
  act(() => {
    ws.event({ type: 'transcript', speaker: 'customer', text: 'Namaste', partial: true })
    ws.event(new ArrayBuffer(640))
    ws.event({ type: 'interrupt' })
    ws.event({ type: 'interrupt' })
  })
  link('Customer portal')
  expect(Socket.current).toBe(ws)
  expect(ws.close).not.toHaveBeenCalled()
  expect(audio.start).toHaveBeenCalledOnce()
  expect(screen.getByText('Namaste')).toBeTruthy()
  expect(audio.push).toHaveBeenCalledOnce()
  expect(audio.clear).toHaveBeenCalledOnce()
  act(() => {
    ws.event(new ArrayBuffer(640))
    ws.event({ type: 'interrupt' })
  })
  expect(audio.clear).toHaveBeenCalledTimes(2)
  click('End Call')
  expect(ws.close).toHaveBeenCalledOnce()
  expect(audio.close).toHaveBeenCalledOnce()
  link('Manager portal')
  click('Preview Kore')
  await waitFor(() => expect(Socket.current).not.toBe(ws))
  expect(audio.start).toHaveBeenLastCalledWith(true)
  unmount()
  expect(Socket.current.close).toHaveBeenCalledOnce()
  expect(audio.close).toHaveBeenCalledTimes(2)
})
it('handles denied access without leaving the call active', async () => {
  audio.start.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
  render(<App />)
  await ready()
  click('Start Call')
  expect((await screen.findByRole('alert')).textContent).toContain('permission denied')
  expect(screen.getByRole('button', { name: 'Start Call' })).toBeTruthy()
  expect(audio.close).toHaveBeenCalledOnce()
})
it('tracks onset, end, clips and gaps across PCM blocks', () => {
  const detector = new Detector()
  const frame = (seq: number, loud: boolean): Frame => ({
    pcm: new Int16Array(320).fill(loud ? 4000 : 0).buffer,
    seq,
    at: 0,
    clips: loud ? 1 : 0,
  })
  for (let i = 1; i <= 18; i++) {
    const result = detector.sample(frame(i > 5 ? i + 1 : i, i <= 3), i * 20, i)
    if (i === 3) expect(result.onset).toBe(0)
    if (i === 18) expect(result.endpoint).toBe(60)
  }
  expect(detector.clips).toBe(3)
  expect(detector.gaps).toBe(1)
})
it('keeps a late endpoint out of the next reply and clears only once on local speech plus provider confirmation', async () => {
  vi.stubGlobal('WebSocket', Socket)
  let view = initial()
  const call = new VoiceSession(
    'http://127.0.0.1:4000',
    {
      responseLength: 'short',
      customInstructions: '',
      voice: 'Kore',
      tone: 'Friendly',
      language: 'auto',
      speed: 1,
    },
    (v) => (view = v),
    vi.fn(),
  )
  await call.start(false)
  const ws = Socket.current
  ws.event({ type: 'status', connection: 'connected', call: 'listening' })
  const [frame, play] = audio.bind.mock.lastCall! as [
    (f: Frame, t: number) => void,
    (at: number | null, q: number) => void,
  ]
  const sample = (seq: number, loud: boolean) =>
    frame({ seq, pcm: new Int16Array(320).fill(loud ? 4000 : 0).buffer, at: 0, clips: 0 }, seq * 20)
  for (let i = 1; i <= 3; i++) sample(i, true)
  ws.event(new ArrayBuffer(640))
  play(120, 0)
  ws.event({ type: 'transcript', speaker: 'aria', partial: false, text: 'First reply' })
  ws.event({ type: 'done' })
  for (let i = 4; i <= 18; i++) sample(i, false)
  expect(view.metrics.total).toBeNull()
  expect(view.events).toContain('Playback began before local endpoint detection')
  expect(
    ws.send.mock.calls.some(([data]) => typeof data === 'string' && data.includes('endpoint')),
  ).toBe(false)
  for (let i = 19; i <= 21; i++) sample(i, true)
  ws.event({ type: 'interrupt' })
  expect(audio.clear).toHaveBeenCalledOnce()
  expect(view.events.filter((e) => e.includes('playback'))).toHaveLength(1)
  for (let i = 22; i <= 36; i++) sample(i, false)
  ws.event(new ArrayBuffer(640))
  ws.event({ type: 'transcript', speaker: 'aria', partial: false, text: 'Second reply' })
  ws.event({ type: 'done' })
  play(900, 0)
  expect(view.lines.map((line) => line.latencyMs)).toEqual([undefined, 480])
  expect(view.samples).toEqual([480])
  call.close()
})

async function idleCall(preview = false) {
  vi.stubGlobal('WebSocket', Socket)
  let view = initial()
  const call = new VoiceSession(
    'http://127.0.0.1:4000',
    {
      responseLength: 'short',
      customInstructions: '',
      voice: 'Kore',
      tone: 'Friendly',
      language: 'auto',
      speed: 1,
    },
    (v) => (view = v),
    vi.fn(),
  )
  await call.start(preview)
  const ws = Socket.current
  ws.event({ type: 'status', connection: 'connected', call: 'listening' })
  return { ws, call, view: () => view }
}
it('checks in once on silence, shows a farewell and cleans up without an AI control request', async () => {
  vi.useFakeTimers()
  try {
    const { ws, view } = await idleCall()
    vi.advanceTimersByTime(14000)
    expect(view().lines).toHaveLength(0)
    vi.advanceTimersByTime(15000)
    expect(view().lines.map((line) => line.text)).toEqual(['Are you still there?'])
    vi.advanceTimersByTime(1000)
    expect(view().lines[1]?.text).toContain('Thank you')
    vi.advanceTimersByTime(5000)
    expect(view().call).toBe('ended')
    expect(ws.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([
      expect.objectContaining({ type: 'inactivity', closing: false }),
      expect.objectContaining({ type: 'inactivity', closing: true }),
      { type: 'end', reason: 'silence' },
    ])
    expect(audio.close).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
it('cancels local Hindi speech on microphone activity and suspends idle checks during playback', async () => {
  vi.useFakeTimers()
  try {
    const cancel = vi.fn(),
      speak = vi.fn()
    vi.stubGlobal('speechSynthesis', {
      cancel,
      speak,
      getVoices: () => [{ lang: 'hi-IN', localService: true }],
    })
    vi.stubGlobal('SpeechSynthesisUtterance', class {})
    const { ws, call, view } = await idleCall()
    ws.event({ type: 'transcript', speaker: 'customer', text: 'नमस्ते', partial: false })
    vi.advanceTimersByTime(15000)
    expect(speak).toHaveBeenCalledOnce()
    expect(view().lines.at(-1)?.text).toContain('लाइन')
    const frame = audio.bind.mock.lastCall![0]
    for (let i = 1; i <= 18; i++)
      frame(
        { seq: i, pcm: new Int16Array(320).fill(i <= 3 ? 4000 : 0).buffer, at: 0, clips: 0 },
        i * 20,
      )
    expect(cancel).toHaveBeenCalledOnce()
    ws.event(new ArrayBuffer(640))
    vi.advanceTimersByTime(35000)
    expect(speak).toHaveBeenCalledOnce()
    expect(ws.close).not.toHaveBeenCalled()
    call.close()
  } finally {
    vi.useRealTimers()
  }
})
it('never checks in during preview or after manual close', async () => {
  vi.useFakeTimers()
  try {
    const { call, view } = await idleCall(true)
    vi.advanceTimersByTime(20000)
    expect(view().lines).toHaveLength(0)
    call.close()
    vi.advanceTimersByTime(40000)
    expect(view().lines).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})

it('renders actual cancellation status, clears failed verification and labels simulated transfers', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const previous = Socket.current
  render(<App />)
  await ready()
  click('Start Call')
  await waitFor(() => expect(Socket.current).not.toBe(previous))
  const ws = Socket.current
  act(() => {
    ws.event({ type: 'status', connection: 'connected', call: 'listening' })
    ws.event({
      type: 'tool',
      verified: true,
      name: 'cancel_order',
      outcome: 'cancelled',
      status: 'Cancelled',
      order: 'ORD-103',
      durationMs: 18,
    })
  })
  expect(screen.getByText(/Verified order/).textContent).toContain('Cancelled')
  act(() =>
    ws.event({
      type: 'tool',
      verified: false,
      name: 'get_order_details',
      outcome: 'verification_failed',
      durationMs: 9,
    }),
  )
  expect(screen.queryByText(/Verified order/)).toBeNull()
  act(() =>
    ws.event({
      type: 'tool',
      verified: false,
      name: 'transfer_to_human',
      outcome: 'handoff_recorded',
      durationMs: 9,
      handoff: { reason: 'requested', summary: 'Customer requested help.' },
    }),
  )
  expect(screen.getByText(/Simulated handoff · requested/)).toBeTruthy()
  expect(screen.getByText(/Customer · Unverified/)).toBeTruthy()
  expect(screen.getByText('Customer requested help.')).toBeTruthy()
  expect(screen.getByText(/No representative/)).toBeTruthy()
  click('End Call')
})

it('previews the chosen provider voice without overlap, then reuses completed PCM and stops', async () => {
  vi.stubGlobal('WebSocket', Socket)
  setManagerCode('test-only-access')
  render(<App />)
  link('Manager portal')
  await screen.findByText('Saved')
  const old = Socket.current
  click('Preview Aoede')
  await waitFor(() => expect(Socket.current).not.toBe(old))
  const ws = Socket.current
  act(() => {
    ws.onopen?.()
    ws.event({ type: 'status', connection: 'connected', call: 'thinking' })
  })
  expect(JSON.parse(ws.send.mock.calls[0]![0])).toMatchObject({ voice: 'Aoede', preview: true })
  expect((screen.getByRole('button', { name: 'Preview Kore' }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  act(() => {
    ws.event(new ArrayBuffer(512))
    ws.event({ type: 'done' })
  })
  click('Stop preview')
  click('Preview Aoede')
  await waitFor(() => expect(audio.push).toHaveBeenCalledTimes(2))
  expect(Socket.current).toBe(ws)
  click('Stop preview')
  expect(audio.close).toHaveBeenCalledTimes(2)
})
it('applies only newer speed broadcasts without echoing tone or clearing the queue', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const call = new VoiceSession('http://localhost:4000', defaults, vi.fn(), vi.fn())
  await call.start(false)
  const ws = Socket.current
  ws.event({ type: 'status', connection: 'connected', call: 'listening' })
  const start = performance.now()
  for (const revision of ['2', '4', '3'])
    ws.event({ type: 'settings', revision, tone: 'Formal', speed: revision === '4' ? 1.3 : 0.7 })
  console.info('three speed events to audio mock ms', performance.now() - start)
  expect(audio.setSpeed.mock.lastCall).toEqual([1.3])
  expect(audio.clear).not.toHaveBeenCalled()
  expect(ws.send).not.toHaveBeenCalled()
  call.close()
})
it('shows a preview playback failure and releases audio', async () => {
  audio.start.mockRejectedValueOnce(Error('Playback failed'))
  setManagerCode('test-only-access')
  render(<App />)
  link('Manager portal')
  await screen.findByText('Saved')
  click('Preview Kore')
  expect((await screen.findByRole('alert')).textContent).toContain('Playback failed')
  expect(audio.close).toHaveBeenCalledOnce()
})

it('locks the customer language during the call and restores the brand default on reconnect', async () => {
  vi.stubGlobal('WebSocket', Socket)
  render(<App />)
  await ready()
  const language = () => screen.getByLabelText('Call language') as HTMLSelectElement
  expect(Array.from(language().options, (o) => o.text)).toEqual([
    'Use brand default',
    'Auto-detect',
    'English',
    'Hindi',
    'Hinglish',
  ])
  fireEvent.change(language(), { target: { value: 'Hindi' } })
  for (const expected of ['Hindi', undefined]) {
    const previous = Socket.current
    click('Start Call')
    await waitFor(() => expect(Socket.current).not.toBe(previous))
    const ws = Socket.current
    act(() => {
      ws.onopen?.()
      ws.event({
        type: 'status',
        connection: 'connected',
        call: 'listening',
        language: expected ?? 'auto',
      })
    })
    expect(JSON.parse(ws.send.mock.calls[0]![0]).language).toBe(expected)
    expect(language().disabled).toBe(true)
    click('End Call')
    expect(language().value).toBe('')
  }
})

it('sends typed credentials as strings only during a call, then clears the form', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const previous = Socket.current
  render(<App />)
  await ready()
  expect(screen.queryByLabelText('Order ID')).toBeNull()
  click('Start Call')
  await waitFor(() => expect(Socket.current).not.toBe(previous))
  const ws = Socket.current
  act(() => ws.event({ type: 'status', connection: 'connected', call: 'listening' }))
  fireEvent.click(screen.getByText(/Trouble speaking/))
  fireEvent.change(screen.getByLabelText('Order ID'), { target: { value: 'ord103' } })
  const digits = screen.getByLabelText('Last four phone digits') as HTMLInputElement
  fireEvent.change(digits, { target: { value: '0012' } })
  expect((screen.getByLabelText('Order ID') as HTMLInputElement).checkValidity()).toBe(true)
  click('Verify details')
  expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({
    type: 'assist',
    request: { action: 'verify', intent: 'track', order: 'ORD-103', digits: '0012' },
  })
  expect(digits.value).toBe('')
  expect(document.body.textContent).not.toContain('0012')
  click('End Call')
})

it('speaks only the server readback with an installed voice and stops on interruption', async () => {
  const speak = vi.fn(),
    cancel = vi.fn()
  vi.stubGlobal('speechSynthesis', {
    speak,
    cancel,
    getVoices: () => [
      { lang: 'en-US', localService: false },
      { lang: 'en-IN', localService: true },
    ],
  })
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    },
  )
  const { ws, call } = await idleCall()
  const text = 'Should I cancel order ORD-103?'
  ws.event({ type: 'transcript', speaker: 'aria', partial: false, text, localVoice: 'English' })
  expect(speak).toHaveBeenCalledWith(expect.objectContaining({ text, lang: 'en-IN' }))
  ws.event({ type: 'interrupt' })
  expect(cancel).toHaveBeenCalledOnce()
  call.close()
})

it('falls back to non-local voices and records real latency on localVoice playback', async () => {
  let activeUtterance: { onstart?: () => void } | undefined
  const speak = vi.fn((u: { onstart?: () => void }) => {
    activeUtterance = u
  })
  vi.stubGlobal('speechSynthesis', {
    cancel: vi.fn(),
    speak,
    resume: vi.fn(),
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => [{ lang: 'en-IN', localService: false }],
  })
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      onstart?: () => void
      onend?: () => void
      onerror?: () => void
    },
  )
  const { ws, call, view } = await idleCall()
  const [frame] = audio.bind.mock.lastCall! as [(f: Frame, t: number) => void]
  const sample = (seq: number, loud: boolean) =>
    frame({ seq, pcm: new Int16Array(320).fill(loud ? 4000 : 0).buffer, at: 0, clips: 0 }, seq * 20)
  for (let i = 1; i <= 3; i++) sample(i, true)
  for (let i = 4; i <= 18; i++) sample(i, false)
  ws.event({
    type: 'transcript',
    speaker: 'aria',
    partial: false,
    text: 'Your order status is Processing.',
    localVoice: 'English',
  })
  expect(speak).toHaveBeenCalledOnce()
  activeUtterance?.onstart?.()
  expect(view().metrics.total).not.toBeNull()
  expect(view().samples).toHaveLength(1)
  expect(view().lines.at(-1)?.latencyMs).toBe(view().samples[0])
  const latest = view().metrics.total
  for (let i = 19; i <= 21; i++) sample(i, true)
  expect(view().metrics.total).toBe(latest)
  call.close()
})

it('prevents simultaneous Gemini Web Audio and browser speechSynthesis playback', async () => {
  const speak = vi.fn(),
    cancel = vi.fn()
  vi.stubGlobal('speechSynthesis', {
    cancel,
    speak,
    resume: vi.fn(),
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => [{ lang: 'en-IN', localService: true }],
  })
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      onstart?: () => void
      onend?: () => void
      onerror?: () => void
    },
  )
  const { ws, call, view } = await idleCall()
  // Gemini PCM is playing, then an authoritative localVoice reply arrives
  ws.event(new ArrayBuffer(640))
  expect(audio.push).toHaveBeenCalledTimes(1)
  ws.event({
    type: 'transcript',
    speaker: 'aria',
    partial: false,
    text: "Those digits don't match. Please try again.",
    localVoice: 'English',
  })
  expect(audio.clear).toHaveBeenCalledOnce()
  expect(view().events).toContain('Authoritative reply cleared queued audio')
  // Tail PCM from the same suppressed turn must be dropped
  ws.event(new ArrayBuffer(640))
  expect(audio.push).toHaveBeenCalledTimes(1)
  // On the next turn, Gemini PCM stops active browser speechSynthesis
  ws.event({ type: 'done' })
  ws.event(new ArrayBuffer(640))
  expect(cancel).toHaveBeenCalledOnce()
  expect(audio.push).toHaveBeenCalledTimes(2)
  call.close()
})

it('attaches a PCM onset to its own later caption without carrying it into a text-only reply', async () => {
  const { ws, call, view } = await idleCall()
  const [frame, play] = audio.bind.mock.lastCall! as [
    (f: Frame, t: number) => void,
    (at: number | null, q: number) => void,
  ]
  for (let i = 1; i <= 18; i++)
    frame(
      { seq: i, pcm: new Int16Array(320).fill(i <= 3 ? 4000 : 0).buffer, at: 0, clips: 0 },
      i * 20,
    )
  ws.event(new ArrayBuffer(640))
  play(460, 0)
  ws.event({ type: 'transcript', speaker: 'aria', partial: false, text: 'It arrives soon.' })
  ws.event({ type: 'done' })
  ws.event({ type: 'transcript', speaker: 'aria', partial: false, text: 'Text only.' })
  expect(view().lines.map((line) => line.latencyMs)).toEqual([400, undefined])
  call.close()
})
