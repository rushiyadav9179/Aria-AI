import { z } from 'zod'
export const sentiments = z.enum(['Positive', 'Neutral', 'Negative', 'Unknown'])
export const outcomes = z.enum([
  'Resolved',
  'Unresolved',
  'Escalated',
  'Cancelled',
  'Verification failed',
  'Abandoned',
  'Error',
  'Unknown',
])
export const intents = z.enum([
  'Order tracking',
  'Cancel order',
  'Returns',
  'Damage',
  'Shipping',
  'Payment',
  'Product',
  'Human help',
  'Unknown',
])
export const languages = z.enum(['English', 'Hindi', 'Hinglish', 'Unknown'])
export const reasons = z.enum([
  'manual',
  'silence',
  'page_exit',
  'disconnect',
  'provider',
  'shutdown',
  'time_limit',
  'error',
  'stale',
])
export type Reason = z.infer<typeof reasons>
export const historyQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  size: z.coerce.number().int().min(1).max(50).default(10),
  q: z.string().trim().max(80).optional(),
  date: z.iso
    .date()
    .refine((v) => v >= '0001-01-01')
    .optional(),
  sentiment: sentiments.optional(),
  intent: intents.optional(),
  outcome: outcomes.optional(),
  language: languages.optional(),
})
const row = z.object({
  id: z.uuid(),
  session: z.uuid(),
  start: z.iso.datetime(),
  end: z.iso.datetime().nullable(),
  duration: z.number(),
  state: z.enum(['Active', 'Completed', 'Disconnected', 'Failed']),
  reason: reasons.nullable(),
  language: languages,
  intent: intents,
  sentiment: sentiments,
  outcome: outcomes,
  analysis: z.enum(['pending', 'completed', 'failed']),
  count: z.number(),
  truncated: z.boolean(),
})
export const listSchema = z.object({ rows: z.array(row), more: z.boolean() })
export const line = z.object({
  speaker: z.enum(['customer', 'aria']),
  text: z.string(),
  at: z.iso.datetime(),
  seq: z.number(),
  interrupted: z.boolean(),
})
export type LineRecord = z.infer<typeof line>
export const action = z.object({
  name: z.string(),
  at: z.iso.datetime(),
  duration: z.number(),
  status: z.string(),
  outcome: z.string(),
  correlation: z.uuid(),
  error: z.string().nullable(),
  reason: z.string().nullable(),
  order: z.string().nullable(),
  orderStatus: z.string().nullable(),
  args: z.object({ hasOrderId: z.boolean(), hasPhoneDigits: z.boolean() }),
  verified: z.boolean(),
})
export type Action = z.infer<typeof action>
export const detailSchema = row.extend({
  summary: z.string().nullable(),
  snapshot: z.object({
    voice: z.string(),
    tone: z.string(),
    language: z.string(),
    speed: z.number(),
    responseLength: z.string(),
    customized: z.boolean(),
  }),
  lines: z.array(line),
  tools: z.array(action),
  verified: z.boolean(),
  order: z.string().nullable(),
  simulated: z.boolean(),
})
export type Detail = z.infer<typeof detailSchema>
export const silenceMessages = {
  English: ['Are you still there?', 'I’ll end the call now. Thank you for calling Aura Skincare.'],
  Hindi: [
    'क्या आप अभी भी लाइन पर हैं?',
    'मैं अब कॉल समाप्त कर रही हूँ। ऑरा स्किनकेयर को कॉल करने के लिए धन्यवाद।',
  ],
  Hinglish: ['क्या आप अभी भी लाइन पर हैं?', 'मैं अब कॉल रख रही हूँ। ऑरा स्किनकेयर को कॉल करने के लिए थैंक यू।'],
} as const

// Final transcription events contain deltas. Interim activity is a replaceable hypothesis.
export class Transcript {
  final = ''
  draft = ''
  add(text: string, partial = false) {
    if (partial) this.draft = text
    else {
      // Some providers repeat the whole phrase as it grows. Keep repeated tokens
      // (including digits) when there is no evidence of a cumulative phrase.
      if (this.final.trim().length >= 5 && text.startsWith(this.final)) this.final = text
      else this.final += text
      this.draft = ''
    }
    return this.draft.startsWith(this.final) ? this.draft : this.final + this.draft
  }
}
