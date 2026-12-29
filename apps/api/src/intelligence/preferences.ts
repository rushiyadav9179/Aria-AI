import { compileInstructions, defaults, voiceSettingsSchema } from '@aria/shared'
import { z } from 'zod'

export const styles = {
  Friendly: 'Use warm, conversational wording.',
  Formal: 'Use precise, courteous full sentences without contractions or slang.',
  Empathetic: 'Acknowledge a concern gently before answering, without repeating apologies.',
}
const languages = {
  auto: 'Match the latest clear customer language. Switch naturally on each turn between English, Hindi and Hinglish. Use the grammar of the spoken sentence, including Hindi written in Latin letters. A borrowed word like delivery or an English brand name in a Hindi sentence does not make it Hinglish. हिंदी में पूछे गए सवाल का जवाब सहज हिंदी में दें। Use mixed Hinglish for genuinely mixed speech. For digits, fillers or unclear fragments retain the last clear language.',
  English: 'Reply in English even when the caller switches.',
  Hindi: 'Reply in natural Hindi even when the caller switches. सभी जवाब सहज हिंदी में दें।',
  Hinglish: 'Reply in conversational Hinglish even when the caller switches.',
}
const lengths = {
  short: 'Use one short sentence when possible.',
  balanced: 'Use one or two sentences with the key conditions.',
  detailed: 'Explain the relevant conditions and next step in a few short sentences.',
}
const schema = z.strictObject({
  tone: voiceSettingsSchema.shape.tone.default(defaults.tone),
  language: voiceSettingsSchema.shape.language.default(defaults.language),
  responseLength: voiceSettingsSchema.shape.responseLength
    .or(z.literal('balanced'))
    .default(defaults.responseLength),
  customInstructions: voiceSettingsSchema.shape.customInstructions.default(
    defaults.customInstructions,
  ),
})
export type Preferences = z.input<typeof schema>

export function managerInstructions(input: Preferences) {
  const parsed = schema.safeParse(input)
  const p = parsed.success ? parsed.data : schema.parse({})
  return [
    languages[p.language],
    styles[p.tone],
    lengths[p.responseLength],
    compileInstructions(p.customInstructions),
  ].join('\n')
}
