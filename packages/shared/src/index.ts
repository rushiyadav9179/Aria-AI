export * from './analytics.js'
export * from './history.js'
import { z } from 'zod'

export const apiErrorSchema = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string().min(1), message: z.string().min(1) }),
})
export type ApiError = z.infer<typeof apiErrorSchema>
export type ApiResponse<T> = { ok: true; data: T } | ApiError
export const healthSchema = z.object({
  ok: z.literal(true),
  data: z.object({ service: z.literal('aria-api'), status: z.literal('healthy') }),
})
export type Health = z.infer<typeof healthSchema>

export const connectionSchema = z.enum(['disconnected', 'connecting', 'connected', 'error'])
export type VoiceConnectionStatus = z.infer<typeof connectionSchema>
export const callSchema = z.enum(['idle', 'listening', 'thinking', 'speaking', 'ended', 'failed'])
export type CallStatus = z.infer<typeof callSchema>
export const languageSchema = z.enum(['English', 'Hindi', 'Hinglish'])
export const toneSchema = z.enum(['Friendly', 'Formal', 'Empathetic'])
export type SupportedLanguage = z.infer<typeof languageSchema>
export type SupportedTone = z.infer<typeof toneSchema>
export const instructionLimit = 2000
// A small directive grammar keeps arbitrary text and secrets out of storage and prompts.
export function compileInstructions(text: string) {
  const result = new Set<string>()
  let offer = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^use simple words\.?$/i.test(line)) result.add('Use plain vocabulary.')
    else if (/^avoid jargon\.?$/i.test(line)) result.add('Avoid technical jargon.')
    else if (/^keep responses polite and avoid technical terminology\.?$/i.test(line))
      result.add('Be polite and avoid technical jargon.')
    else {
      const m =
        /^(?:tell customers about this week[’']s offer, |offer: )?([1-9]\d?)% off orders (above|of at least) ₹([1-9]\d{0,5})\.?$/i.exec(
          line,
        )
      if (!m || offer) return null
      offer = true
      result.add(
        'Approved manager offer: ' +
          m[1] +
          '% off orders ' +
          m[2]!.toLowerCase() +
          ' ₹' +
          m[3] +
          '.',
      )
    }
  }
  if (!offer) result.add('No approved discounts.')
  return [...result].join('\n')
}
export const voiceSettingsSchema = z.strictObject({
  responseLength: z.enum(['short', 'detailed']),
  customInstructions: z
    .string()
    .trim()
    .max(instructionLimit)
    .refine((v) => compileInstructions(v) !== null),
  voice: z.enum(['Kore', 'Aoede']),
  tone: toneSchema,
  speed: z.number().min(0.7).max(1.3),
  language: languageSchema.or(z.literal('auto')),
})
export type VoiceSettings = z.infer<typeof voiceSettingsSchema>
export const defaults: Readonly<VoiceSettings> = Object.freeze({
  voice: 'Kore',
  tone: 'Friendly',
  speed: 1,
  language: 'auto',
  responseLength: 'short',
  customInstructions: '',
})
const revision = z.string().regex(/^\d{1,20}$/)
export const savedVoice = voiceSettingsSchema.extend({ revision })
export type SavedVoice = z.infer<typeof savedVoice>
export const voiceReply = z.strictObject({ ok: z.literal(true), data: savedVoice })
export const resetVoice = z.strictObject({ revision })
export const patchVoice = resetVoice.extend({
  changes: voiceSettingsSchema.partial().refine((v) => Object.keys(v).length > 0),
})
export const frameBytes = 640
export const voicePath = '/ws/voice'
const accessCode = z.string().min(8).max(128).optional()
const exactOrder = z.string().regex(/^ORD-[0-9]{3,12}$/)
const assistance = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('verify'),
    intent: z.enum(['track', 'cancel']),
    order: z
      .string()
      .trim()
      .toUpperCase()
      .transform((v) => v.replace(/^ORD[ ]?(?=\d)/, 'ORD-'))
      .pipe(exactOrder),
    digits: z.string().regex(/^[0-9]{4}$/),
  }),
  z.strictObject({ action: z.literal('human') }),
  z.strictObject({
    action: z.enum(['decision', 'identifier']),
    token: z.uuid(),
    order: exactOrder,
    confirm: z.boolean(),
  }),
])
export type Assistance = z.infer<typeof assistance>
export const controlSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('start'),
    voice: voiceSettingsSchema.shape.voice,
    tone: toneSchema,
    preview: z.boolean(),
    accessCode,
    language: voiceSettingsSchema.shape.language.optional(),
  }),
  z.strictObject({ type: z.literal('assist'), request: assistance }),
  z.strictObject({ type: z.literal('tone'), tone: toneSchema, accessCode }),
  z.strictObject({ type: z.literal('endpoint'), frame: z.number().int().positive() }),
  z.strictObject({ type: z.literal('inactivity'), language: languageSchema, closing: z.boolean() }),
  z.strictObject({
    type: z.literal('end'),
    reason: z.enum(['manual', 'silence', 'page_exit', 'error']).optional(),
  }),
])
export type Control = z.infer<typeof controlSchema>
export type Start = Extract<Control, { type: 'start' }>
export const metricsSchema = z.object({
  provider: z.number().nullable(),
  firstText: z.number().nullable(),
  buffer: z.number().nullable(),
  total: z.number().nullable(),
  gaps: z.number().int().nonnegative(),
  backlog: z.number().int().nonnegative(),
})
export type Metrics = z.infer<typeof metricsSchema>
export const toolNames = z.enum(['get_order_details', 'cancel_order', 'transfer_to_human'])
export const toolOutcomes = z.enum([
  'lookup_success',
  'verification_incomplete',
  'verification_failed',
  'confirmation_required',
  'cancelled',
  'cancellation_not_allowed',
  'already_cancelled',
  'handoff_recorded',
  'invalid_arguments',
  'temporary_failure',
  'unexpected_error',
  'duplicate',
  'interrupted',
])
export const handoffReasons = z.enum(['damaged', 'requested', 'uncovered'])
export const handoffSchema = z.strictObject({
  reason: handoffReasons,
  summary: z.string().max(240),
  customer: z.string().optional(),
  order: z.string().optional(),
})
export type Handoff = z.infer<typeof handoffSchema>
export type ToolName = z.infer<typeof toolNames>
export type ToolOutcome = z.infer<typeof toolOutcomes>
export const eventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(['challenge', 'identifier']), order: exactOrder, token: z.uuid() }),
  z.strictObject({ type: z.literal('feedback'), message: z.string().max(200) }),
  z.strictObject({
    type: z.literal('settings'),
    revision,
    speed: voiceSettingsSchema.shape.speed,
    tone: toneSchema,
  }),
  z.object({
    type: z.literal('status'),
    connection: connectionSchema,
    callId: z.uuid().optional(),
    call: callSchema,
    language: voiceSettingsSchema.shape.language.optional(),
  }),
  z.object({
    type: z.literal('transcript'),
    speaker: z.enum(['customer', 'aria']),
    text: z.string(),
    partial: z.boolean(),
    localVoice: languageSchema.optional(),
  }),
  z.object({ type: z.literal('first'), provider: metricsSchema.shape.provider }),
  z.object({
    type: z.literal('tool'),
    name: toolNames,
    outcome: toolOutcomes.optional(),
    durationMs: z.number().nonnegative().optional(),
    order: z.string().optional(),
    status: z.string().optional(),
    handoff: handoffSchema.optional(),
    verified: z.boolean(),
    incomplete: z.boolean().optional(),
  }),
  z.object({ type: z.literal('notice'), message: z.string() }),
  z.object({ type: z.literal('error'), message: z.string() }),
  z.object({ type: z.literal('interrupt') }),
  z.object({ type: z.literal('generated') }),
  z.object({ type: z.literal('done') }),
])
export type VoiceEvent = z.infer<typeof eventSchema>
