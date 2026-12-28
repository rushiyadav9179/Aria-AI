/* global AudioWorkletProcessor, sampleRate, currentTime, registerProcessor */
// Stateful low-pass polyphase resampler. Integer phase prevents drift at 44.1 kHz.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.phase = this.n = this.seq = this.clips = 0
    this.history = new Float32Array(64)
    this.head = 0
    this.frame = new DataView(new ArrayBuffer(640))
    this.filters = Array.from({ length: 161 }, (_, i) => {
      const fc = Math.min(7200 / sampleRate, 0.46)
      const f = Float64Array.from({ length: 64 }, (_, j) => {
        const x = j - 31 - i / 160
        return (
          (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) *
          (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / 63))
        )
      })
      const sum = f.reduce((a, b) => a + b)
      return f.map((x) => x / sum)
    })
  }
  process([channels]) {
    const input = channels[0]
    if (!input) return true
    for (let i = 0; i < input.length; i++) {
      const x = Number.isFinite(input[i]) ? input[i] : 0
      if (Math.abs(x) >= 0.999) this.clips++
      this.history[this.head] = x
      this.head = (this.head + 1) & 63
      this.phase += 16000
      if (this.phase < sampleRate) continue
      this.phase -= sampleRate
      let y = x
      if (sampleRate !== 16000) {
        const coeff = this.filters[Math.round(this.phase / 100)]
        y = 0
        for (let j = 0; j < 64; j++) y += this.history[(this.head - 1 - j) & 63] * coeff[j]
      }
      this.frame.setInt16(
        2 * this.n++,
        Math.max(-32768, Math.min(32767, Math.round(y * 32768))),
        true,
      )
      if (this.n === 320) {
        const pcm = this.frame.buffer
        this.port.postMessage(
          {
            pcm,
            seq: ++this.seq,
            clips: this.clips,
            at: currentTime + (i + 1 - (sampleRate === 16000 ? 0 : 31)) / sampleRate,
          },
          [pcm],
        )
        this.frame = new DataView(new ArrayBuffer(640))
        this.n = this.clips = 0
      }
    }
    return true
  }
}
// Waveform similarity overlap-add. Fixed 20 ms synthesis hop, variable analysis hop.
// Find a nearby phase match before crossfading the previous grain's tail.
class Player extends AudioWorkletProcessor {
  constructor() {
    super()
    this.speed = 1
    this.turn = 0
    this.direct = true
    this.reset()
    this.port.onmessage = ({ data }) => {
      if (data?.turn != null) {
        this.reset()
        this.turn = data.turn
      } else if (data?.direct != null) this.direct = data.direct
      else if (data === 'clear') this.reset()
      else if (data === 'end') this.end = true
      else if (typeof data === 'number') this.speed = data
      else {
        if (this.q.length - this.pos + data.length > 24000 * 30) {
          this.port.postMessage('overflow')
          return
        }
        for (const x of data) this.q.push(x / 32768)
      }
    }
  }
  reset() {
    this.q = []
    this.pos = 0
    this.tail = null
    this.block = []
    this.index = 0
    this.end = false
    this.playing = false
  }
  grain() {
    const q = this.q,
      h = 480
    const raw = this.direct && this.speed === 1
    if (!raw && !this.end && q.length < this.pos + 1080) return false
    if (this.pos >= q.length) {
      if (this.end) {
        this.reset()
        this.port.postMessage({ drained: true, turn: this.turn })
      }
      return false
    }
    if (raw) {
      this.block = q.slice(this.pos, this.pos + h)
      this.index = 0
      this.tail = null
      this.pos += this.block.length
      if (this.pos >= 24000) {
        this.q = q.slice(this.pos)
        this.pos = 0
      }
      return true
    }
    let start = this.pos,
      best = -Infinity
    if (this.tail && this.speed !== 1 && q.length > start + 600) {
      for (let k = Math.max(0, start - 120); k <= start + 120; k += 2) {
        let dot = 0,
          power = 1e-8
        for (let j = 0; j < h; j += 4) {
          dot += this.tail[j] * q[k + j]
          power += q[k + j] ** 2
        }
        const score = dot / Math.sqrt(power)
        if (score > best) {
          best = score
          start = k
        }
      }
    }
    this.block = new Float32Array(Math.min(h, q.length - start))
    for (let i = 0; i < this.block.length; i++) {
      this.block[i] = this.tail ? this.tail[i] * (1 - i / h) + (q[start + i] * i) / h : q[start + i]
    }
    this.tail = q.slice(start + h, start + 2 * h)
    while (this.tail.length < h) this.tail.push(0)
    this.index = 0
    this.pos += Math.round(h * this.speed)
    const remove = Math.max(0, this.pos - 120)
    if (remove >= 24000) {
      this.q = q.slice(remove)
    } else return true
    this.pos -= remove
    return true
  }
  process(_, outputs) {
    const out = outputs[0][0]
    for (let i = 0; i < out.length; i++) {
      if (this.index === this.block.length && !this.grain()) break
      out[i] = this.block[this.index++]
      if (!this.playing && Math.abs(out[i]) > 0.003) {
        this.playing = true
        this.port.postMessage({
          turn: this.turn,
          at: currentTime + i / sampleRate,
          queued: Math.round((this.q.length - this.pos + this.block.length - this.index) / 24),
        })
      }
    }
    return true
  }
}
registerProcessor('capture', Capture)
registerProcessor('player', Player)
