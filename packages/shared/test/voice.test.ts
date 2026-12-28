import { it, expect } from 'vitest'
import { controlSchema, eventSchema, metricsSchema } from '../src/index.js'
it('validates typed controls and rejects extraneous fields', () => {
  const valid = { type: 'start', voice: 'Aoede', tone: 'Empathetic', preview: false }
  expect(controlSchema.parse(valid)).toEqual(valid)
  for (const value of [
    { ...valid, model: 'other' },
    { ...valid, voice: 'unknown' },
    { type: 'endpoint', frame: -1 },
    { type: 'audio', data: 'fake' },
  ])
    expect(controlSchema.safeParse(value).success).toBe(false)
})
it('accepts only typed transcripts and finite diagnostic values', () => {
  expect(
    eventSchema.safeParse({ type: 'transcript', speaker: 'customer', text: 'Hello', partial: true })
      .success,
  ).toBe(true)
  expect(eventSchema.safeParse({ type: 'transcript', text: 'Hi' }).success).toBe(false)
  expect(
    metricsSchema.safeParse({
      total: Infinity,
      firstText: null,
      provider: 5,
      gaps: 0,
      backlog: 0,
      buffer: 2,
    }).success,
  ).toBe(false)
})
