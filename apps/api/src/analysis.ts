import type { Action, LineRecord, Detail, Reason } from '@aria/shared'

// History only. Never pass this representation back to the live evidence gate.
export function redact(text: string) {
  return text
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\ufeff]/gu, '')
    .replace(
      /(?:password|passcode|access code|manager code|api[\s_-]*key|secret|bearer|token|credentials?|address|my name is|मेरा नाम|पासवर्ड|पता|cvv|otp|\bpin\b)[\s\S]*/iu,
      '[private]',
    )
    .replace(
      /(?:https?:\/\/|postgres(?:ql)?:\/\/|AIza|sk-|ghp_|eyJ)[^\s]+|(?<!\S)[^\s@]+@[^\s@]+/giu,
      '[private]',
    )
    .replace(
      /(?<![\p{L}\p{M}])(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|double|triple|डबल|ट्रिपल|शून्य|shunya|छे|che|chhah|ek|do|teen|chaar|char|paanch|panch|chhe|saat|aath|nau|शून्य|ज़?[ीि]रो|सिफर|छ|एक|दो|तीन|चार|पांच|पाँच|छह|छः|सात|आठ|नौ|सौ)(?![\p{L}\p{M}])/giu,
      '[number]',
    )
    .replace(/\p{Nd}+/gu, '[number]')
    .replace(/(?:\[number\][\s.,+()-]*){2,}/gu, '[number] ')
    .replace(/\p{Cc}/gu, ' ')
    .trim()
    .slice(0, 16000)
}
export function sentiment(text: string): Detail['sentiment'] {
  if (!text.replace(/\[(?:number|private)\]/g, '').match(/\p{L}/u)) return 'Unknown'
  if (
    /unhappy|angry|frustrat|disappoint|terrible|awful|horrible|hate|not (?:good|happy|satisfied)|bad service|very bad|नाराज़|नाराज|परेशान|बेकार|बहुत खराब|खुश नहीं|bura|bekaar|pareshan|naraz|khush nahi|kharab/i.test(
      text,
    )
  )
    return 'Negative'
  if (
    /thank|great|happy|excellent|perfect|satisfied|धन्यवाद|शुक्रिया|बहुत अच्छा|खुश|shukriya|dhanyavaad|bahut ach|khush/i.test(
      text,
    )
  )
    return 'Positive'
  return 'Neutral'
}
function language(text: string): Detail['language'] {
  const clean = text.replace(/\[(?:number|private)\]|\bord\b/gi, '')
  const hindi = /[\u0900-\u097f]/u.test(clean)
  const latin = /[a-z]{2}/i.test(clean)
  const mixed =
    /\b(mera|meri|mujhe|hai|karna|kya|kab|kahan|kaise|chahiye|nahi|bahut|karo|shukriya)\b/i.test(
      clean,
    )
  return mixed || (hindi && latin) ? 'Hinglish' : hindi ? 'Hindi' : latin ? 'English' : 'Unknown'
}
function intent(text: string, tools: Action[]): Detail['intent'] {
  if (
    tools.some((t) => t.name === 'cancel_order' || t.outcome === 'confirmation_required') ||
    /cancel|रद्द|कैंसल/i.test(text)
  )
    return 'Cancel order'
  if (tools.some((t) => t.reason === 'damaged') || /damaged|broken|leaking|टूट|toota/i.test(text))
    return 'Damage'
  if (/return|refund|वापस|रिटर्न|wapas/i.test(text)) return 'Returns'
  if (
    tools.some((t) => t.name === 'get_order_details') ||
    /track|where.{0,80}order|ऑर्डर.{0,80}कहाँ|order.{0,80}kahan/i.test(text)
  )
    return 'Order tracking'
  if (/shipping|deliver|डिलीवरी|शिपिंग/i.test(text)) return 'Shipping'
  if (/payment|paid|भुगतान|cod\b/i.test(text)) return 'Payment'
  if (/product|serum|cream|toner|sunscreen|उत्पाद/i.test(text)) return 'Product'
  if (tools.some((t) => t.reason === 'requested') || /human|agent|इंसान/i.test(text))
    return 'Human help'
  return 'Unknown'
}
export function analyze(lines: LineRecord[], tools: Action[], reason: Reason) {
  const text = lines
    .filter((l) => l.speaker === 'customer')
    .map((l) => l.text)
    .join(' ')
    .slice(0, 64000)
  const topic = intent(text, tools)
  const responseIndex = lines.findIndex((l) => l.speaker === 'aria' && !l.interrupted)
  const closing = lines
    .slice(responseIndex + 1)
    .filter((l) => l.speaker === 'customer')
    .at(-1)
  const resolved =
    responseIndex >= 0 &&
    closing?.speaker === 'customer' &&
    /^(?:thanks?[,! ]+|thank you[,! ]+)?(?:that (?:solved|fixed) it|issue resolved|problem solved|समस्या हल हो गई|problem solve ho gayi)[.!। ]*$/i.test(
      closing.text,
    )
  const cancelled = tools.find(
    (t) =>
      t.name === 'cancel_order' &&
      t.status === 'success' &&
      t.outcome === 'cancelled' &&
      t.verified &&
      t.orderStatus === 'Cancelled',
  )
  const transfer = tools.find(
    (t) =>
      t.name === 'transfer_to_human' && t.status === 'success' && t.outcome === 'handoff_recorded',
  )
  const last = tools.filter((t) => t.name !== 'transfer_to_human').at(-1)
  const failed = last?.outcome === 'verification_failed'
  const outcome: Detail['outcome'] = transfer
    ? 'Escalated'
    : cancelled
      ? 'Cancelled'
      : reason === 'provider' || reason === 'error'
        ? 'Error'
        : failed
          ? 'Verification failed'
          : !text && !tools.length
            ? 'Abandoned'
            : (last && last.status !== 'success') ||
                /still (?:need|waiting)|not resolved|हल नहीं/i.test(text)
              ? 'Unresolved'
              : resolved
                ? 'Resolved'
                : 'Unknown'
  const concerns: Record<Detail['intent'], string> = {
    'Order tracking': 'Customer asked about order status.',
    'Cancel order': 'Customer asked about cancellation.',
    Returns: /refund/i.test(text)
      ? 'Customer asked about refunds.'
      : 'Customer asked about returns.',
    Damage: 'Customer reported a product issue.',
    Shipping: /shipping/i.test(text)
      ? 'Customer asked about shipping.'
      : 'Customer asked about delivery.',
    Payment: 'Customer asked about payment.',
    Product: 'Customer asked about a product.',
    'Human help': 'Customer requested human assistance.',
    Unknown: 'Concern unclear.',
  }
  const parts = [concerns[topic]]
  if (last?.verified)
    parts.push(
      'Verified order ' +
        (last.order ?? '') +
        (last.orderStatus ? ' · ' + last.orderStatus : '') +
        '.',
    )
  if (last?.outcome === 'confirmation_required' && !cancelled)
    parts.push('Cancellation confirmation was required. No cancellation recorded.')
  if (last?.outcome === 'cancellation_not_allowed') parts.push('Cancellation was not permitted.')
  if (last?.outcome === 'verification_incomplete') parts.push('Verification incomplete.')
  if (failed) parts.push('Verification failed.')
  if (cancelled) parts.push('Cancellation confirmed for ' + cancelled.order + '.')
  if (transfer) parts.push('Simulated handoff recorded (' + transfer.reason + ').')
  if (outcome === 'Unknown' || outcome === 'Unresolved') parts.push('Resolution unconfirmed.')
  if (outcome === 'Resolved') parts.push('Caller reported resolution.')
  if (outcome === 'Error' || outcome === 'Abandoned')
    parts.push('Call ended without a confirmed resolution.')
  return {
    intent: topic,
    language: language(text),
    sentiment: sentiment(text),
    outcome,
    summary: parts.join(' '),
  }
}
