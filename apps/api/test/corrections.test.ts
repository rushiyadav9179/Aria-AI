import { MockTools } from './mock-tools.js'
import { it, expect, vi, afterEach } from 'vitest'
import { liveConfig } from '../src/voice/gemini.js'
import { lookupName } from '../src/intelligence/tools.js'
import { normalizeArguments, parseEvidence } from '../src/intelligence/evidence.js'
const start = { type: 'start', voice: 'Kore', tone: 'Friendly', preview: false } as const
const args = { order_id: 'ORD-103', phone_digits: '1177' }
const success = { verified: true, status: 'Processing' }
const denied = { verified: false, error: 'Verification failed' }
const valid = 'Track ORD-103. My phone digits are 1177.'
const invalid = 'Track ORD-103. My phone digits are 9999.'
afterEach(() => vi.useRealTimers())
it('supplies Hindi grammar and business-day guidance without memorizing the delivery question', () => {
  const prompt = liveConfig(start).systemInstruction
  expect(prompt).toContain('हिंदी में')
  expect(prompt).toContain('कामकाजी दिन')
  expect(prompt).toContain('3–5 business days')
  expect(prompt).toContain('borrowed word')
  expect(prompt).not.toContain('डिलीवरी में कितने दिन लगते हैं?')
})
it.each(['Hindi', 'English', 'Hinglish'] as const)(
  'keeps a fixed %s preference free of conflicting automatic overrides',
  (language) => {
    const prompt = liveConfig(start, { language }).systemInstruction
    expect(prompt).not.toContain('Match the latest')
    expect(prompt).toContain(language + ' even when the caller switches')
  },
)
it('requests clarification for an incomplete topic and denies an invented lookup', () => {
  const tools = new MockTools()
  tools.input('My order… um… obrigado?', true)
  expect(tools.invoke(lookupName, args)).toEqual(denied)
  expect(liveConfig(start).systemInstruction).toContain('ask only what they need help with')
})
it.each([
  valid,
  'Track O.R.D. one hundred and three, my last four digits are one one seven seven.',
  'मेरा ऑर्डर ओ आर डी एक सौ तीन ट्रैक करो। मेरे फोन के आखिरी चार अंक एक एक सात सात हैं।',
  'ओआरडी एक शून्य तीन का स्टेटस बताइए, फोन के अंतिम चार अंक ११७७',
  'Mera O R D ek zero teen track kar do, phone digits ek ek saat saat',
])('verifies spoken identifiers %#', (text) => {
  const tools = new MockTools()
  tools.input(text, true)
  expect(tools.invoke(lookupName, args)).toEqual(success)
})
it('normalizes both fields without guessing prefixes or dropping zeros', () => {
  expect(normalizeArguments('ओ आर डी ००३', 'zero one zero zero')).toEqual({
    order_id: 'ORD-003',
    phone_digits: '0100',
  })
  expect(normalizeArguments('103', '1177')).toBeUndefined()
  expect(normalizeArguments('ORD 103', '+1177')).toBeUndefined()
  expect(parseEvidence('Track ORD-012. My phone digits are ००८३.')).toEqual({
    order: 'ORD-012',
    digits: '0083',
    tracking: true,
  })
})
it('checks independent sessions and rejects status reuse in the same session', () => {
  const first = new MockTools()
  const second = new MockTools()
  first.input(valid, true)
  second.input(invalid, true)
  expect(first.invoke(lookupName, args)).toEqual(success)
  expect(second.invoke(lookupName, { ...args, phone_digits: '9999' })).toEqual(denied)
  first.input(invalid, true)
  expect(first.invoke(lookupName, args)).toEqual(denied)
  second.input(valid, true)
  expect(second.invoke(lookupName, { order_id: 'ord 103', phone_digits: '१ १ ७ ७' })).toEqual(
    success,
  )
})
it.each(['Track ORD-103 1177', 'Track ORD-103 9999'])(
  'does not carry a complete pair across turns %#',
  (text) => {
    const tools = new MockTools()
    tools.input(text, true)
    tools.endTurn()
    tools.input('1177', true)
    expect(tools.invoke(lookupName, args)).toEqual(denied)
  },
)
it('expires unfinished tracking context and clears it on unrelated input', () => {
  vi.useFakeTimers()
  for (const unrelated of [false, true]) {
    const t = new MockTools()
    t.input('Track ORD-103', true)
    t.endTurn()
    if (unrelated) {
      t.input('My order… um… obrigado?', true)
      t.endTurn()
    } else vi.advanceTimersByTime(31000)
    t.input('1177', true)
    expect(t.invoke(lookupName, args)).toEqual(denied)
  }
})
it('expires a transcript even when the provider omits its turn boundary', () => {
  vi.useFakeTimers()
  const tools = new MockTools()
  tools.input(valid, true)
  vi.advanceTimersByTime(31000)
  expect(tools.invoke(lookupName, args)).toEqual(denied)
})
