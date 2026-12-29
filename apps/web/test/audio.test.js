import { URL } from 'node:url'
// @vitest-environment node
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { Transcript } from '../src/voice/transcript'
const source = readFileSync(new URL('../public/voice-worklet.js', import.meta.url), 'utf8')
const registry = {}
runInNewContext(source, {
  registerProcessor: (name, cls) => (registry[name] = cls),
  currentTime: 0,
  sampleRate: 24000,
  AudioWorkletProcessor: class {
    port = { postMessage() {} }
  },
})
for (const speed of [0.7, 1, 1.3])
  test('Playback duration and pitch at ' + speed, () => {
    const p = new registry.player()
    const send = (data) => p.port.onmessage({ data })
    send(speed)
    send(
      Int16Array.from(
        { length: 24000 },
        (_, i) => 20000 * Math.sin((2 * Math.PI * 230 * i) / 24000),
      ),
    )
    send('end')
    let crossings = 0,
      prev = 0,
      n = 0
    while (p.grain()) {
      for (const x of p.block) {
        if (x > 0 && prev <= 0) crossings++
        prev = x
        n++
      }
      assert.ok(n < 40000)
    }
    assert.ok(Math.abs(n - 24000 / speed) < 960)
    assert.ok(Math.abs((crossings * 24000) / n - 230) < 6)
    send(new Int16Array(4096).fill(12000))
    send('clear')
    assert.equal(p.grain(), false)
  })

test('Partial revisions, incremental pieces, repeated digits and cumulative text', () => {
  const text = new Transcript()
  assert.equal(text.add('आ', true), 'आ')
  assert.equal(text.add('आप', true), 'आप')
  assert.equal(text.add('आप'), 'आप')
  assert.equal(text.add(' कैसे'), 'आप कैसे')
  assert.equal(text.add('आप कैसे हैं'), 'आप कैसे हैं')
  const digits = new Transcript()
  for (const x of ['1', '1', '7', '7']) digits.add(x)
  assert.equal(digits.final, '1177')
})
function capture(rate, signal, block) {
  let C
  runInNewContext(source, {
    registerProcessor: (name, cls) => {
      if (name === 'capture') C = cls
    },
    sampleRate: rate,
    currentTime: 0,
    AudioWorkletProcessor: class {
      port = {}
    },
  })
  const c = new C(),
    frames = []
  c.port.postMessage = (m) => {
    assert.equal(m.seq, frames.length + 1)
    frames.push(Buffer.from(m.pcm))
  }
  for (let i = 0; i < signal.length; i += block) c.process([[signal.subarray(i, i + block)]])
  return Buffer.concat(frames)
}
test('PCM16 little endian saturates and does not wrap', () => {
  const a = new Float32Array(320)
  a.set([-1, 1, 0.5, -2, NaN])
  assert.equal(capture(16000, a, 128).subarray(0, 10).toString('hex'), '0080ff7f004000800000')
})
for (const rate of [44100, 48000])
  test(rate + ' Hz → 16 kHz exact count, continuity and filtering', () => {
    const tone = (f) =>
      Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / rate))
    const audio = capture(rate, tone(1000), 128)
    assert.equal(audio.length, 32000)
    assert.ok(audio.equals(capture(rate, tone(1000), 203)))
    const rms = (b) =>
      Math.sqrt(
        [...new Int16Array(b.buffer, b.byteOffset, b.length / 2)]
          .slice(100)
          .reduce((a, v) => a + v * v, 0) / 15900,
      )
    assert.ok(Math.abs(rms(audio) - 11585) < 150)
    assert.ok(rms(capture(rate, tone(12000), 128)) < 100)
  })
test('Direct playback immediately renders short packets and isolates queued turns', () => {
  const p = new registry.player(),
    send = (data) => p.port.onmessage({ data })
  const render = () => {
    const out = new Float32Array(128)
    p.process([], [[out]])
    return out[0]
  }
  send(new Int16Array(320).fill(16384))
  assert.equal(render(), 0.5)
  send('end')
  send({ turn: 2 })
  send(new Int16Array(320).fill(-8192))
  assert.equal(render(), -0.25)
  send({ turn: 3 })
  assert.equal(render(), 0)
  send({ direct: false })
  send(new Int16Array(320).fill(8192))
  assert.equal(render(), 0)
  send('end')
  assert.equal(render(), 0.25)
})

test('rapid rate changes advance queued PCM without a restart and respect interruption', () => {
  const p = new registry.player()
  const send = (data) => p.port.onmessage({ data })
  send(new Int16Array(12000).fill(14000))
  for (const value of [1, 0.7, 1.3, 0.9, 1]) {
    const before = p.pos
    send(value)
    assert.equal(p.grain(), true)
    assert.equal(p.pos - before, Math.round(480 * value))
  }
  send({ turn: 1 })
  assert.equal(p.grain(), false)
})
