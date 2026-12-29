const digits = new Map<string, string>()
for (const list of [
  'zero one two three four five six seven eight nine',
  'शून्य एक दो तीन चार पांच छह सात आठ नौ',
  'जीरो एक दो तीन चार पाँच छः सात आठ नौ',
  'zero ek do teen chaar paanch chhe saat aath nau',
])
  list.split(' ').forEach((word, index) => digits.set(word, String(index)))
digits.set('ज़ीरो', '0')

// Keep punctuation between digit groups so two spoken fields cannot become one.
function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966))
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16))
    .replace(/\bp[\s.-]*o[\s.-]*r[\s.-]*d(?=\d|\b)/g, 'pord')
    .replace(/\bo[\s.-]*r[\s.-]*t(?=\d|\b)/g, 'ort')
    .replace(/\bo[\s.-]*r[\s.-]*d\b|ओ[\s.-]*आर[\s.-]*डी/g, 'ord')
    .replace(/\bkar do\b/g, 'karo')
    .replace(/\b(?:last|ending) (?:four|4)\b/g, 'last')
    .replace(/(?:आखिरी|अंतिम|आख़िरी) (?:चार|4)/g, 'अंतिम')
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine) hundred (?:and )?(?=one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b)/g,
      '$1 zero ',
    )
    .replace(/(एक|दो|तीन|चार|पांच|छह|सात|आठ|नौ) सौ (?=एक|दो|तीन|चार|पांच|छह|सात|आठ|नौ)/g, '$1 zero ')
    .replace(/([.,?!:।])/g, ' $1 ')
    .replace(/[\s'’‐‑–—-]+/g, ' ')
    .trim()
    .split(' ')
    .map((token) => digits.get(token) ?? token)
    .join(' ')
    .replace(/(?:^| )\d(?: \d){2,}(?= |$)/g, (run) => ' ' + run.trim().replaceAll(' ', ''))
    .replace(/[.,?!:।]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeId(order: string) {
  if (!/^[\p{L}\p{M}\p{Nd}\s‐‑–—-]+$/u.test(order)) return
  const id = /^ord ?(\d{3,12})$/.exec(normalize(order))
  return id ? 'ORD-' + id[1] : undefined
}

export function normalizeArguments(order: string, phone: string) {
  if (
    !/^[\p{L}\p{M}\d०-९٠-٩۰-۹０-９\s‐‑–—-]+$/u.test(order) ||
    !/^[\p{L}\p{M}\d०-९٠-٩۰-۹０-９\s]+$/u.test(phone)
  )
    return
  const id = normalizeId(order)
  const suffix = normalize(phone)
  if (!id || !/^\d{4}$/.test(suffix)) return
  return { order_id: id, phone_digits: suffix }
}

// This grammar only authorizes a mock lookup. It never filters audio or captions.
const allowed = new Set(
  (
    'hi hello aria please can could you i want to know tell me check the track tracking where is s my order status of for id and number it last digits are phone mobile ending in ends with thanks ' +
    'mera mere mujhe ka ki ke kya hai hain kahan kaha batao batayein karo karna aakhri digit meri se bataiye kar ' +
    'मेरा मेरे मेरी मुझे का की के क्या है हैं कहाँ कहां बताओ बताइए करो ऑर्डर स्टेटस ट्रैक फोन फ़ोन मोबाइल नंबर नम्बर आखिरी अंतिम अंक आईडी और डिजिट डिजिट्स कृपया करें बताएं'
  ).split(' '),
)

export type Intent = 'tracking' | 'cancellation' | 'return' | 'refund' | 'general' | 'unknown'

export function classifyIntent(text: string): Intent {
  const value = text.normalize('NFKC').toLowerCase()
  if (/\b(?:cancel|cancellation)\b|रद्द|कैंसल/u.test(value)) return 'cancellation'
  if (/\brefund\b|रिफंड|पैसे वापस/u.test(value)) return 'refund'
  if (/\b(?:returns?|wapas|damage[d]?|defective)\b|वापस|रिटर्न|खराब/u.test(value)) return 'return'
  if (
    /\b(?:track|tracking|status|kahan|kaha)\b|स्टेटस|ट्रैक|कहाँ|कहां/u.test(value) ||
    /\bwhere(?:'s|’s| is| are)? (?:my |the )?(?:order|ord\b|ord\d)/.test(value)
  )
    return 'tracking'
  return /\border\b|ऑर्डर/u.test(value) ? 'general' : 'unknown'
}

export function parseEvidence(text: string) {
  const normalized = normalize(text)
  const pattern = /\b(pord|ort|ord) ?(\d{3,12})\b/g
  const orders = [...normalized.matchAll(pattern)]
  const rest = normalized.replace(pattern, ' ').split(/ +/).filter(Boolean)
  const numbers = rest.filter((token) => /^\d{4}$/.test(token))
  if (
    orders.length > 1 ||
    numbers.length > 1 ||
    rest.some((token) => !allowed.has(token) && !/^\d{4}$/.test(token))
  )
    return
  const tracking = classifyIntent(text) === 'tracking'
  const identifier = orders[0]
  if (identifier && identifier[1] !== 'ord') return { tracking, ambiguous: true as const }
  return { tracking, order: identifier ? 'ORD-' + identifier[2] : undefined, digits: numbers[0] }
}
