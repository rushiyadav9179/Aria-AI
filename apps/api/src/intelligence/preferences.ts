import { languageSchema, toneSchema } from '@aria/shared'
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
  tone: toneSchema.default('Friendly'),
  language: languageSchema.or(z.literal('auto')).default('auto'),
  responseLength: z.enum(['short', 'balanced', 'detailed']).default('short'),
  customInstructions: z.string().max(2000).default(''),
})
export type Preferences = z.input<typeof schema>

// Compile only known directives. Never interpolate manager prose, even inside quotes.
function custom(text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
  const result = new Set<string>()
  let offer = false
  for (const line of lines) {
    if (!line) continue
    if (/^use simple words\.?$/i.test(line)) result.add('Use plain vocabulary.')
    else if (/^avoid jargon\.?$/i.test(line)) result.add('Avoid technical jargon.')
    else {
      const match =
        /^(?:tell customers about this week[’']s offer, |offer: )?([1-9]\d?)% off orders (above|of at least) ₹([1-9]\d{0,5})\.?$/i.exec(
          line,
        )
      if (!match || offer) return 'No approved custom instructions or discounts.'
      offer = true
      result.add(
        'Approved manager offer: ' +
          match[1] +
          '% off orders ' +
          match[2]!.toLowerCase() +
          ' ₹' +
          match[3] +
          '.',
      )
    }
  }
  if (!offer) result.add('No approved discounts.')
  return [...result].join('\n')
}

export function managerInstructions(input: Preferences) {
  const parsed = schema.safeParse(input)
  const p = parsed.success ? parsed.data : schema.parse({})
  return [
    languages[p.language],
    styles[p.tone],
    lengths[p.responseLength],
    custom(p.customInstructions),
  ].join('\n')
}
