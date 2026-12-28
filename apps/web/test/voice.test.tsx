import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { VoiceAgent } from '../src/voice/VoiceAgent'
import { Detector } from '../src/voice/detection'
import type { Frame } from '../src/voice/audio'

const audio = vi.hoisted(() => ({
  mute: vi.fn(),
  clear: vi.fn(),
  close: vi.fn(),
  start: vi.fn(),
  push: vi.fn(),
  setSpeed: vi.fn(),
}))
vi.mock('../src/voice/audio', () => ({
  AudioEngine: class {
    constructor() {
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
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
it('opens once under StrictMode, mutes, changes settings, interrupts, ends and reconnects', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const { unmount } = render(
    <StrictMode>
      <VoiceAgent api="http://127.0.0.1:4000" />
    </StrictMode>,
  )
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
  fireEvent.click(screen.getByLabelText('Formal'))
  expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'tone', tone: 'Formal' }))
  fireEvent.change(screen.getByLabelText(/Speed/), { target: { value: '1.3' } })
  expect(audio.setSpeed).toHaveBeenCalledWith(1.3)
  act(() => {
    ws.event({ type: 'transcript', speaker: 'customer', text: 'Namaste', partial: true })
    ws.event(new ArrayBuffer(640))
    ws.event({ type: 'interrupt' })
  })
  expect(screen.getByText('Namaste')).toBeTruthy()
  expect(audio.push).toHaveBeenCalledOnce()
  expect(audio.clear).toHaveBeenCalledOnce()
  click('End Call')
  expect(ws.close).toHaveBeenCalledOnce()
  expect(audio.close).toHaveBeenCalledOnce()
  click('Preview')
  await waitFor(() => expect(Socket.current).not.toBe(ws))
  expect(audio.start).toHaveBeenLastCalledWith(true)
  unmount()
  expect(Socket.current.close).toHaveBeenCalledOnce()
  expect(audio.close).toHaveBeenCalledTimes(2)
})
it('handles denied access without leaving the call active', async () => {
  audio.start.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
  render(<VoiceAgent api="http://127.0.0.1:4000" />)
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
