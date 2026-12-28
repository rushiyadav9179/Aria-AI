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

export type VoiceConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error'
export type CallStatus = 'idle' | 'listening' | 'thinking' | 'speaking' | 'ended' | 'failed'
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
