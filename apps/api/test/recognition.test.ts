import { MockTools } from './mock-tools.js'
import { it, expect, vi } from 'vitest'
import { lookupName, Verification } from '../src/intelligence/tools.js'
import { classifyIntent, parseEvidence } from '../src/intelligence/evidence.js'

const displayed = 'p o r d 1 0 3 my phone number digits are 1 1 7 7'
const pair = { order_id: 'ORD-103', phone_digits: '1177' }
const verified = { verified: true, status: 'Processing' }
const denied = { verified: false, error: 'Verification failed' }
function say(t: MockTools, text: string) {
  t.input(text, true)
  t.endTurn()
}
it.each([displayed, 'ORT103', 'मेरा ऑर्डर ORT103 ट्रैक करो।', 'PORD103'])(
  'flags ambiguous identifier without accepting it %#',
  (text) => {
    const t = new MockTools()
    t.input(text, true)
    expect(t.invoke(lookupName, pair)).toEqual(denied)
    expect(parseEvidence(text)).toMatchObject({ ambiguous: true })
  },
)
it('replays the failed transcript and separate retry without inferring missing tracking intent', () => {
  const t = new MockTools()
  t.input(displayed, true)
  expect(t.invoke(lookupName, pair)).toEqual(denied)
  t.endTurn()
  say(t, 'ORD103')
  t.input('Phone number is 1177.', true)
  expect(t.invoke(lookupName, pair)).toEqual(denied)
})
it('recovers after a denied lookup when tracking was explicitly established', () => {
  const t = new MockTools()
  say(t, 'Track my order.')
  t.input(displayed, true)
  expect(t.invoke(lookupName, pair)).toEqual(denied)
  t.endTurn()
  say(t, 'ORD103')
  t.input('Phone number is 1177.', true)
  expect(t.invoke(lookupName, pair)).toEqual(verified)
})
it('retains the working explicit three-turn sequence', () => {
  const t = new MockTools()
  say(t, 'Track my order.')
  say(t, 'O R D 1 0 3')
  t.input('1177.', true)
  expect(t.invoke(lookupName, pair)).toEqual(verified)
})
it('does not infer tracking from the reported incomplete question', () => {
  const t = new MockTools()
  t.input('My order… um… obrigado?', true)
  expect(t.invoke(lookupName, pair)).toEqual(denied)
})

it.each([
  'ORD-103',
  'ORD103',
  'ord103',
  'ORD 103',
  'O R D 1 0 3',
  'O-R-D-1-0-3',
  'ORD one zero three',
  'O R D one zero three',
  'ORD एक शून्य तीन',
  'ORD१०३',
  'ORD١٠٣',
  'ORD۱۰۳',
  'ＯＲＤ１０３',
])('normalizes order spelling %#', (text) => {
  expect(parseEvidence(text)?.order).toBe('ORD-103')
  expect(parseEvidence(text)?.digits).toBeUndefined()
})
it.each(['1177', '1 1 7 7', 'One one seven seven', 'एक एक सात सात', '११७७'])(
  'collects the suffix separately %#',
  (text) => {
    const t = new MockTools()
    expect(t.state).toBe('intent_unknown')
    say(t, 'Track my order.')
    expect(t.state).toBe('awaiting_order')
    say(t, 'ORD103.')
    expect(t.state).toBe('awaiting_suffix')
    t.input(text, true)
    expect(t.invoke(lookupName, pair)).toEqual(verified)
    expect(t.state).toBe('verified')
    t.endTurn()
    t.input('Track ORD103 phone digits 9999', true)
    expect(t.state).not.toBe('verified')
    expect(t.invoke(lookupName, pair)).toEqual(denied)
    expect(t.state).toBe('verification_failed')
  },
)
it.each([
  '1177',
  '11 77',
  '1,177',
  'one one seven seven',
  'double one double seven',
  'um 1177',
  'yes 1177',
  'sorry, 1177',
  'ek ek saat saat',
  'एक एक सात सात',
  'वन वन सेवन सेवन',
])('extracts an exact four-digit credential from %s', (suffix) => {
  expect(parseEvidence('Track ORD103 phone digits ' + suffix)).toMatchObject({
    order: 'ORD-103',
    digits: '1177',
    tracking: true,
  })
})
it.each(['11773', '11', '1177 8890'])(
  'retains the confirmed order and rejects malformed suffix %s without consuming the next valid input',
  (suffix) => {
    const t = new MockTools()
    say(t, 'Track ORD103')
    t.input(suffix, true)
    expect(t.invoke(lookupName, pair)).toEqual(denied)
    expect(t.state).toBe('awaiting_suffix')
    expect(t.reason).toBe('suffix_length')
    t.endTurn()
    t.input('1177', true)
    expect(t.invoke(lookupName, pair)).toEqual(verified)
  },
)
it('does not carry credentials from an ambiguous ID to a different exact order', () => {
  const t = new MockTools()
  say(t, 'Track ORT103 1177')
  say(t, 'ORD104')
  expect(t.state).toBe('awaiting_suffix')
  t.input('1177', true)
  expect(t.pair).toEqual({ order_id: 'ORD-104', phone_digits: '1177' })
})
it('retains the order after a wrong credential result and accepts the corrected suffix', () => {
  const evidence = new Verification(undefined, true)
  evidence.input('Track ORD103 9999', true)
  expect(evidence.authorize(lookupName, { order_id: 'ORD-103', phone_digits: '9999' })).toEqual({
    order_id: 'ORD-103',
    phone_digits: '9999',
  })
  evidence.complete(false)
  evidence.input('1177', true)
  expect(evidence.pair).toEqual({ order_id: 'ORD-103', phone_digits: '1177' })
})
it('starts a fresh suffix deadline after an ambiguous ID is explicitly clarified', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const evidence = new Verification(undefined, true)
    evidence.input('Track ORT103', true)
    evidence.endTurn('Did you mean ORD-103?')
    evidence.input('ORD103', true)
    evidence.endTurn()
    vi.advanceTimersByTime(31_000)
    evidence.input('1177', true)
    expect(evidence.pair).toEqual({ order_id: 'ORD-103', phone_digits: '1177' })
  } finally {
    vi.useRealTimers()
  }
})
it('does not renew the fresh suffix deadline when a malformed credential arrives', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const evidence = new Verification(undefined, true)
    evidence.input('Track ORD103', true)
    evidence.endTurn()
    vi.advanceTimersByTime(110_000)
    evidence.input('11773', true)
    evidence.endTurn()
    vi.advanceTimersByTime(11_000)
    evidence.input('1177', true)
    expect(evidence.pair).toBeUndefined()
    expect(evidence.state).toBe('intent_unknown')
  } finally {
    vi.useRealTimers()
  }
})
it('marks a tracking ambiguity as pending but never as verified order state', () => {
  const evidence = new Verification(undefined, true)
  evidence.input('Track ORT103', true)
  evidence.endTurn()
  expect(evidence.hasPendingOrder).toBe(true)
  expect(evidence.pair).toBeUndefined()
})
it('keeps four-digit order numbers separate from phone evidence', () => {
  expect(parseEvidence('Track ORD-1177')).toEqual({
    tracking: true,
    order: 'ORD-1177',
    digits: undefined,
  })
  expect(parseEvidence('Track ORD-0012 my phone digits are 0 0 1 2')).toMatchObject({
    order: 'ORD-0012',
    digits: '0012',
  })
})
it('requires explicit ID restatement after Hindi ambiguity and drops any earlier suffix', () => {
  const t = new MockTools()
  say(t, 'मेरा ऑर्डर ORT103 ट्रैक करो।')
  expect(t.state).toBe('clarify_identifier')
  say(t, 'ओ आर डी एक शून्य तीन')
  expect(t.state).toBe('awaiting_suffix')
  t.input('एक एक सात सात', true)
  expect(t.invoke(lookupName, pair)).toEqual(verified)
})
it.each(['yes', 'हाँ', '1177', 'yes 1177', 'ORT103 1177'])(
  'cannot verify ambiguous input by assent or model guesses %#',
  (answer) => {
    const t = new MockTools()
    say(t, 'Track PORD103 1177')
    t.input(answer, true)
    expect(t.invoke(lookupName, pair)).toEqual(denied)
  },
)
it('retries from tracking intent only after a wrong suffix', () => {
  const t = new MockTools()
  t.input('Track ORD103 9999', true)
  expect(t.invoke(lookupName, { ...pair, phone_digits: '9999' })).toEqual(denied)
  t.endTurn()
  say(t, 'ORD103')
  t.input('Phone number is 1177.', true)
  expect(t.invoke(lookupName, pair)).toEqual(verified)
})
it('discards unrelated context, including an order question in a different session', () => {
  const t = new MockTools(),
    other = new MockTools()
  say(t, 'Track my order')
  say(t, 'ORD103')
  say(t, 'My order… um… obrigado?')
  for (const call of [t, other]) {
    call.input('Phone number is 1177', true)
    expect(call.invoke(lookupName, pair)).toEqual(denied)
  }
})
it('only traces categorical decisions and timing', () => {
  const log: string[] = []
  const t = new MockTools((message) => log.push(message))
  t.input('Track ORD103 my phone digits are 1177', true)
  t.invoke(lookupName, pair)
  expect(log.join(' ')).toContain('verification_pending')
  expect(log.join(' ')).toContain('tool verified')
  expect(log.join(' ')).not.toMatch(/ORD103|1177|my phone|Processing/)
})
it.each([
  ['My order… um… obrigado?', 'general'],
  ['refund status', 'refund'],
  ['मुझे ऑर्डर रद्द करना है', 'cancellation'],
  ['Return ORD103', 'return'],
  ['track my order', 'tracking'],
  ['um…', 'unknown'],
])('classifies customer intent %#', (text, expected) => {
  expect(classifyIntent(text!)).toBe(expected)
})
