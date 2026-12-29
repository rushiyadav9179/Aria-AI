import { it, expect } from 'vitest'
import { voiceSettingsSchema, healthSchema } from '../src/index.js'
it('validates prototype settings and speed boundaries', () => {
  const settings = {
    responseLength: 'short',
    customInstructions: '',
    voice: 'Aoede',
    tone: 'Formal',
    language: 'Hinglish',
    speed: 1.3,
  }
  expect(voiceSettingsSchema.parse(settings)).toEqual(settings)
  expect(voiceSettingsSchema.safeParse({ ...settings, speed: 0.7 }).success).toBe(true)
  for (const invalid of [
    { speed: 1.31 },
    { tone: 'other' },
    { language: 'other' },
    { voice: 'unknown' },
  ]) {
    expect(voiceSettingsSchema.safeParse({ ...settings, ...invalid }).success).toBe(false)
  }
})
it('requires a recognized healthy service', () => {
  expect(healthSchema.safeParse({ ok: true, data: { status: 'healthy' } }).success).toBe(false)
})
