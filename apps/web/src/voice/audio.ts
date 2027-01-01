export interface Frame {
  pcm: ArrayBuffer
  seq: number
  at: number
  clips: number
}
export type Playback =
  'overflow' | { turn: number; drained: true } | { turn: number; at: number; queued: number }

export class AudioEngine {
  private output?: AudioContext
  private input?: AudioContext
  private player?: AudioWorkletNode
  private capture?: AudioWorkletNode
  private stream?: MediaStream
  private closed = false
  private speed = 1
  private muted = false
  private generation = 0
  constructor(
    private frame: (data: Frame, end: number) => void,
    private playback: (at: number | null, queued: number) => void,
    private fail: (message: string) => void,
  ) {}
  async start(preview: boolean) {
    if (!window.AudioContext)
      throw Error('Web Audio is unavailable. Use a current browser on localhost or HTTPS.')
    const out = (this.output = new AudioContext({ sampleRate: 24000, latencyHint: 'interactive' }))
    const input = (this.input = preview
      ? undefined
      : new AudioContext({ latencyHint: 'interactive' }))
    await Promise.all(
      (input ? [out, input] : [out]).map(async (ctx) => {
        await ctx.resume()
        if (!ctx.audioWorklet) throw Error('AudioWorklet requires a secure browser context.')
        await ctx.audioWorklet.addModule('/voice-worklet.js')
      }),
    )
    if (this.closed) return
    const player = (this.player = new AudioWorkletNode(out, 'player', {
      numberOfInputs: 0,
      outputChannelCount: [1],
    }))
    player.connect(out.destination)
    player.port.onmessage = ({ data }: MessageEvent<Playback>) => {
      if (this.closed) return
      if (data === 'overflow') return this.fail('Playback queue full. Please reconnect.')
      if (data.turn !== this.generation) return
      if ('drained' in data) {
        this.playback(null, 0)
        return
      }
      const stamp = out.getOutputTimestamp?.()
      const heard =
        stamp?.performanceTime && stamp.contextTime != null
          ? stamp.performanceTime + (data.at - stamp.contextTime) * 1000
          : performance.now() + (data.at - out.currentTime + (out.outputLatency || 0)) * 1000
      this.playback(heard, data.queued)
    }
    player.onprocessorerror = () => this.fail('Playback processor failed.')
    this.setSpeed(this.speed)
    if (!input) return
    if (!navigator.mediaDevices?.getUserMedia)
      throw Error('Microphone access requires localhost or HTTPS.')
    if (input.sampleRate < 16000) throw Error('Microphone sample rate below 16 kHz.')
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    if (this.closed) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    this.stream = stream
    const track = stream.getAudioTracks()[0]
    if (!track) throw Error('No audio track available.')
    track.onended = () => this.fail('Microphone disconnected.')
    this.mute(this.muted)
    const capture = (this.capture = new AudioWorkletNode(input, 'capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
    }))
    input.createMediaStreamSource(stream).connect(capture).connect(input.destination)
    capture.port.onmessage = ({ data }: MessageEvent<Frame>) => {
      if (!this.closed) this.frame(data, performance.now() + (data.at - input.currentTime) * 1000)
    }
    capture.onprocessorerror = () => this.fail('Microphone processor failed.')
    return { track: track.getSettings().sampleRate, context: input.sampleRate }
  }
  mute(value: boolean) {
    this.muted = value
    this.stream?.getAudioTracks().forEach((track) => {
      track.enabled = !value
    })
  }
  setSpeed(value: number) {
    this.speed = value
    this.player?.port.postMessage(value)
  }
  push(data: ArrayBuffer) {
    if (this.output?.state === 'suspended') void this.output.resume().catch(() => {})
    this.player?.port.postMessage(new Int16Array(data), [data])
  }
  flush() {
    if (this.output?.state === 'suspended') void this.output.resume().catch(() => {})
    this.player?.port.postMessage('end')
  }
  clear() {
    this.player?.port.postMessage({ turn: ++this.generation })
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.stream?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    for (const node of [this.capture, this.player]) {
      if (!node) continue
      node.port.onmessage = null
      node.port.close()
      node.onprocessorerror = null
      node.disconnect()
    }
    void this.input?.close()
    void this.output?.close()
  }
}
