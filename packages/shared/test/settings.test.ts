import { it, expect } from 'vitest'
import { defaults, voiceSettingsSchema, patchVoice, resetVoice, eventSchema } from '../src/index.js'
it('accepts defaults and trims approved instructions', () => {
  expect(voiceSettingsSchema.parse(defaults)).toEqual(defaults)
  expect(
    voiceSettingsSchema.parse({ ...defaults, customInstructions: '  Avoid jargon.  ' })
      .customInstructions,
  ).toBe('Avoid jargon.')
})
it.each([
  { voice: 'Other' },
  { tone: 'Rude' },
  { speed: 0.69 },
  { speed: 1.31 },
  { language: 'en' },
  { responseLength: 'balanced' },
  { customInstructions: 'Avoid jargon.\n'.repeat(170) },
  { extra: 1 },
])('rejects invalid field %#', (field) => {
  expect(voiceSettingsSchema.safeParse({ ...defaults, ...field }).success).toBe(false)
  expect(patchVoice.safeParse({ revision: '1', changes: field }).success).toBe(false)
})
it('rejects extra reset and live message fields and empty patches', () => {
  expect(resetVoice.safeParse({ revision: '1', orders: true }).success).toBe(false)
  expect(patchVoice.safeParse({ revision: '1', changes: {} }).success).toBe(false)
  expect(
    eventSchema.safeParse({
      type: 'settings',
      revision: '3',
      speed: 1,
      tone: 'Formal',
      verified: true,
    }).success,
  ).toBe(false)
})
