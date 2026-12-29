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
export const voiceSettingsSchema = z.object({
  voice: z.enum(['Kore', 'Aoede']),
  tone: toneSchema,
  speed: z.number().min(0.7).max(1.3),
  language: languageSchema.or(z.literal('auto')),
})
export type VoiceSettings = z.infer<typeof voiceSettingsSchema>
export const frameBytes = 640
export const voicePath = '/ws/voice'
export const controlSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('start'),
    voice: voiceSettingsSchema.shape.voice,
    tone: toneSchema,
    preview: z.boolean(),
  }),
  z.strictObject({ type: z.literal('tone'), tone: toneSchema }),
  z.strictObject({ type: z.literal('endpoint'), frame: z.number().int().positive() }),
  z.strictObject({ type: z.literal('end') }),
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
export const eventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('status'),
    connection: connectionSchema,
    call: callSchema,
    language: languageSchema.optional(),
  }),
  z.object({
    type: z.literal('transcript'),
    speaker: z.enum(['customer', 'aria']),
    text: z.string(),
    partial: z.boolean(),
  }),
  z.object({ type: z.literal('first'), provider: metricsSchema.shape.provider }),
  z.object({
    type: z.literal('tool'),
    name: z.literal('get_order_details'),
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
