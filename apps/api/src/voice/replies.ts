import type { SupportedLanguage } from '@aria/shared'
import type { Result } from '../intelligence/store.js'
import type { Verification } from '../intelligence/tools.js'
import { classifyIntent } from '../intelligence/evidence.js'
import { declines } from '../intelligence/executor.js'
import { policies } from '../intelligence/policies.js'
import { foreignFragment, policyQuestion } from '../intelligence/tools.js'

// Switch language in auto mode only on reliable evidence, never isolated digits, noise or single artifacts.
export function replyLanguage(text: string, previous: SupportedLanguage): SupportedLanguage {
  const value = text.trim()
  if (!value || /^[\p{N}\s.,!?।-]+$/u.test(value)) return previous
  const devanagariWords = value.match(/[\u0905-\u0939\u0958-\u095f]{2,}/gu)?.length ?? 0
  if (devanagariWords >= 2) return 'Hindi'
  if (
    /\b(?:mera|mujhe|aapka|karo|karna|chahiye|batao|bataiye|nahi|nahin|haan|kitne|kaise|kahan|kya)\b/i.test(
      value,
    )
  ) {
    const hinglishMarkers =
      value.match(
        /\b(?:mera|mere|mujhe|aapka|karo|karna|kar|hai|hain|haan|nahi|nahin|kya|kitne|kaise|kahan|batao|bataiye|chahiye|mein|me|se|ke|ko|ka|order|delivery|return|cancel|cod)\b/gi,
      )?.length ?? 0
    if (hinglishMarkers >= 2) return 'Hinglish'
  }
  const englishMarkers =
    value.match(
      /\b(?:my|your|the|is|are|please|want|would|like|track|cancel|need|phone|number|digits|order|human|agent|how|what|when|where|can|could|does|do|delivery|shipping|return|refund)\b/gi,
    )?.length ?? 0
  return englishMarkers >= 2 ? 'English' : previous
}

export function reply(
  language: SupportedLanguage,
  evidence: Verification,
  result?: Result,
  consent?: string,
  intent?: string,
) {
  const line = (en: string, hi: string, mixed: string) =>
    language === 'English' ? en : language === 'Hindi' ? hi : mixed
  const part = evidence.proposal
  const candidate = result?.candidate ?? part?.candidate
  const text = evidence.transcript
  const repeat = line('Could you repeat that?', 'फिर से कहेंगे?', 'Please phir se bolenge?')
  if (
    result?.next === 'stop_verification' ||
    (evidence.locked &&
      !policyQuestion(text) &&
      (result?.outcome === 'verification_incomplete' ||
        /\p{N}{4}|\b(?:ord|ort|qrd|oid|rd|phone|digits?|track|status)\b/iu.test(text)))
  )
    return line(
      'Verification limit reached. Please start a new call to try again.',
      'पुष्टि की सीमा पूरी हो गई है। कृपया नई कॉल शुरू करें।',
      'Verification limit poori ho gayi hai. Please nayi call start karein.',
    )
  if (result?.outcome === 'handoff_recorded')
    return line(
      'Your simulated handoff card is ready.',
      'आपका डेमो हैंडऑफ़ कार्ड तैयार है।',
      'Aapka demo handoff card ready hai.',
    )
  if (result?.verified) {
    const id = result.order
    if (result.outcome === 'confirmation_required' && id)
      return line(
        'Should I cancel order ' + id + '?',
        'क्या मैं ऑर्डर ' + id + ' रद्द कर दूँ?',
        'Kya main ' + id + ' cancel kar doon?',
      )
    if (result.outcome === 'cancelled')
      return line(
        'Your order has been cancelled.',
        'आपका ऑर्डर रद्द हो गया है।',
        'Aapka order cancel ho gaya hai.',
      )
    if (result.outcome === 'already_cancelled')
      return line(
        'Your order was already cancelled.',
        'आपका ऑर्डर पहले ही रद्द हो चुका है।',
        'Aapka order pehle hi cancel ho chuka hai.',
      )
    if (result.outcome === 'cancellation_not_allowed')
      return line(
        'Only Processing orders can be cancelled.',
        'सिर्फ़ प्रोसेसिंग वाले ऑर्डर रद्द हो सकते हैं।',
        'Sirf Processing orders cancel ho sakte hain.',
      )
    if (result.outcome === 'lookup_success' && intent === 'products') {
      const items = result.items?.map((item) => item.quantity + ' × ' + item.name).join(', ')
      return items
        ? line('Your order contains ', 'आपके ऑर्डर में हैं ', 'Aapke order mein hain ') + items + '.'
        : line(
            'The item list is unavailable.',
            'उत्पादों की सूची उपलब्ध नहीं है।',
            'Item list available nahi hai.',
          )
    }
    if (result.outcome === 'lookup_success' && result.status)
      return line(
        'Your order status is ' + result.status + '.',
        'आपके ऑर्डर की स्थिति है ' + result.status + '।',
        'Aapka order status ' + result.status + ' hai.',
      )
  }
  if (result?.outcome === 'verification_failed')
    return line(
      "Those digits don't match. Please try again.",
      'पुष्टि नहीं हुई। वे अंक मेल नहीं खाते, कृपया फिर से कोशिश करें।',
      'Yeh digits match nahi hue. Please phir se try karein.',
    )
  if (result && !['verification_incomplete', 'invalid_arguments'].includes(result.outcome))
    return line(
      'I can’t confirm that result.',
      'मैं इसकी पुष्टि नहीं कर सकती।',
      'Result confirm nahi hua.',
    )
  if (candidate)
    return line(
      'Did you mean ' + candidate + '?',
      'क्या आपका ऑर्डर ' + candidate + ' है?',
      'Kya aapka order ' + candidate + ' hai?',
    )
  if (result?.next === 'ask_exact_four')
    return line(
      'Please provide exactly four digits from your phone number.',
      'कृपया अपने फ़ोन नंबर के ठीक चार अंक बताएं।',
      'Phone number ke bilkul chaar digits batayein.',
    )
  if (result?.next === 'ask_last_four' || part?.order)
    return line(
      'What are the last four digits of your phone number?',
      'आपके फ़ोन नंबर के आखिरी चार अंक क्या हैं?',
      'Phone number ke last four digits kya hain?',
    )
  if (part || result?.next === 'ask_order_id' || result?.next === 'confirm_identifier_and_intent')
    return line('What’s the full order ID?', 'पूरा ऑर्डर नंबर क्या है?', 'Poora order ID kya hai?')
  if (consent && declines.test(text))
    return line(
      'I’ll leave your order unchanged.',
      'मैं आपका ऑर्डर नहीं बदलूँगी।',
      'Order change nahi karungi.',
    )
  if (!result && policyQuestion(text)) return
  if (consent && text)
    return line(
      'Please say yes or no to cancellation.',
      'रद्द करने के लिए हाँ या नहीं कहें।',
      'Cancel karne ke liye haan ya nahi boliye.',
    )
  if (result?.next === 'await_request')
    return line(
      'I still have your order details.',
      'आपके ऑर्डर की जानकारी मेरे पास है।',
      'Aapke order details mere paas hain.',
    )
  if (
    result ||
    foreignFragment(text) ||
    classifyIntent(text) === 'tracking' ||
    /\p{N}{4}|\b(?:ord|ort|oid|rd|phone|digits?|credentials?)\b|फोन|फ़ोन|अंक/iu.test(text) ||
    /\b(?:track|status|human|agent|verify|transfer|handoff|representative|executive|insaan)\b|इंसान|एजेंट|ट्रैक|ह्यूमन/iu.test(
      text,
    )
  )
    return repeat
}

// PCM and captions arrive independently. Block unverified business claims and outcomes.
export function generalReply(text: string) {
  return (
    !!text.trim() &&
    !/credential|verif|validat|approved|authenticated|identit|cancel(?:led|ed|ing)?|hand.?off|hand.?over|transfer(?:red|ring)?|escalat|\bord[- ]?\d|processing|shipped|delivered|your order (?:is|has|was)|ho gaya|ho gya|kar diya|kar dia|safal|पुष्टि|वैरि|वेरि|सत्याप|रद्द|कैंस|सफल|हैंड|ट्रांसफर|ट्रान्सफर|हो ग|कर द|प्रोसेस/iu.test(
      text,
    )
  )
}

// Allow immediate PCM streaming only when the customer turn cannot trigger a protected action.
export function streamableTurn(text: string) {
  const value = text.trim()
  if (!value) return false
  if (
    /credential|\b(?:ord|ort|oid|rd|pord)\b|\p{N}{4}|\b(?:phone|mobile|digits?|track|tracking|status|cancel|cancellation|human|person|agent|representative|executive|supervisor|transfer|handoff|damaged|broken|defective|leaking|refund|exchange|warranty)\b|ऑर्डर|ट्रैक|स्टेटस|फोन|फ़ोन|अंक|रद्द|कैंसल|कैंसिल|इंसान|एजेंट|ह्यूमन|टूट|खराब|रिफंड/iu.test(
      value,
    )
  )
    return false
  return true
}

export function policyFallback(text: string, language: SupportedLanguage) {
  const hi = language === 'Hindi',
    mixed = language === 'Hinglish'
  if (!policyQuestion(text)) return
  if (/cancellation policy/i.test(text))
    return hi
      ? 'सिर्फ प्रोसेसिंग में ऑर्डर रद्द हो सकता है। भेजने के बाद डिलीवरी लेने से मना कर सकते हैं।'
      : mixed
        ? 'Sirf Processing orders cancel ho sakte hain. Ship hone ke baad delivery lene se mana kar sakte hain.'
        : policies.cancellation
  if (/return|रिटर्न/i.test(text))
    return hi
      ? 'डिलीवरी के सात दिन के अंदर सिर्फ बंद, अप्रयुक्त सामान मूल पैकिंग में वापस ले सकते हैं।'
      : mixed
        ? 'Delivery ke 7 din ke andar sirf unopened, unused items original packaging mein return kar sakte hain.'
        : policies.returns
  if (/cod|cash on delivery|कैश ऑन डिलीवरी/i.test(text))
    return hi
      ? 'ढाई हज़ार रुपये तक के ऑर्डर पर डिलीवरी के समय नकद या यूपीआई से भुगतान कर सकते हैं।'
      : mixed
        ? '₹2,500 tak COD available hai. Delivery par cash ya UPI se pay karein.'
        : policies.cod
  if (/shipping|delivery|डिलीवरी|शिपिंग/i.test(text))
    return hi
      ? '₹499 या अधिक पर शिपिंग मुफ्त है, इससे कम पर ₹50 है। डिलीवरी में तीन से पाँच कार्यदिवस लगते हैं।'
      : mixed
        ? '₹499 se shipping free hai, usse kam par ₹50. Delivery mein 3 to 5 business days lagte hain.'
        : policies.shipping
}
