const digits = new Map<string, string>()
for (const list of [
  'zero one two three four five six seven eight nine',
  'शून्य एक दो तीन चार पांच छह सात आठ नौ',
  'जीरो एक दो तीन चार पाँच छः सात आठ नौ',
  'zero ek do teen chaar paanch chhe saat aath nau',
])
  list.split(' ').forEach((word, index) => digits.set(word, String(index)))
for (const word of ['ज़ीरो', 'ज़िरो', 'जिरो', 'सिफर']) digits.set(word, '0')
for (const [word, digit] of Object.entries({
  oh: '0',
  shunya: '0',
  char: '4',
  panch: '5',
  che: '6',
  chhah: '6',
  वन: '1',
  सेवन: '7',
  छ: '6',
  छे: '6',
}))
  digits.set(word, digit)

// Keep punctuation between digit groups so two spoken fields cannot become one.
function normalize(text: string) {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966))
      .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16))
      .replace(/\bp[\s.-]*o[\s.-]*r[\s.-]*d(?=\d|\b)/g, 'pord')
      .replace(/\bo[\s.-]*r[\s.-]*t(?=\d|\b)/g, 'ort')
      .replace(/\bq[\s.-]*r[\s.-]*d(?=\d|\b)|क्यू[\s.-]*आर[\s.-]*डी/g, 'qrd')
      .replace(/\bo[\s.-]*r[\s.-]*d(?=\d|\b)|ओ[\s.-]*आर[\s.-]*डी/g, 'ord')
      .replace(/\b(?:phone|mobile) number'?s\b/g, 'phone number is')
      .replace(/\bo[\s.-]*i[\s.-]*d(?=\d|\b)|ओ[\s.-]*आई[\s.-]*डी/g, 'oid')
      .replace(/\br[\s.-]*d(?=\d|\b)|आर[\s.-]*डी/g, 'rd')
      .replace(/ओ[\s.-]*आर[\s.-]*टी/g, 'ort')
      .replace(/कर दो(?=\s|[।.!?]|$)/g, 'करो')
      .replace(/\bkar do\b/g, 'karo')
      .replace(/\b(?:aakhri|akhri|last) (?:chaar|char)\b/g, 'last')
      .replace(/(?:लास्ट|आखरी|आख़िरी|आखिरी|अंतिम) (?:चार|4)/g, 'अंतिम')
      .replace(/\bek (?:sau|sow) (?=ek\b|do\b|teen\b|chaar\b|paanch\b|chhe\b)/g, 'ek zero ')
      .replace(/\b(?:last|ending) (?:four|4)\b/g, 'last')
      .replace(
        /\b(one|two|three|four|five|six|seven|eight|nine) hundred (?:and )?(?=one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b)/g,
        '$1 zero ',
      )
      .replace(
        /(एक|दो|तीन|चार|पांच|छह|सात|आठ|नौ) सौ (?=एक|दो|तीन|चार|पांच|छह|सात|आठ|नौ)/g,
        '$1 zero ',
      )
      .replace(/(?<!\d)\d(?:,\s*\d){2,}(?!\d)/g, (group) => group.replace(/,\s*/g, ''))
      .replace(/(?<!\d)\d{1,3}(?:,\d{3})+(?!\d)/g, (group) => group.replace(/,/g, ''))
      .replace(/([.,?!:।])/g, ' $1 ')
      .replace(/[\s'’‐‑–—-]+/g, ' ')
      .trim()
      .split(' ')
      .map((token) => digits.get(token) ?? token)
      .join(' ')
      .replace(
        /(?:^| )(double|triple|डबल|ट्रिपल) (\d)(?= |$)/g,
        (_, repeat: string, digit: string) =>
          ' ' + digit.repeat(repeat === 'double' || repeat === 'डबल' ? 2 : 3),
      )
      // Combine only contiguous short groups. Never split a longer run into two fields.
      .replace(/(?:^| )\d{1,2}(?: \d{1,2})+(?= |$)/g, (run) => ' ' + run.trim().replaceAll(' ', ''))
      .replace(/[.,?!:।]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

export function digitCount(text: string) {
  return normalize(text).match(/\d/g)?.length ?? 0
}

// Includes spoken digits even inside malformed or mixed-language credentials.
export function mentionsCredentials(text: string) {
  return /\p{N}|\b(?:ord|ort|qrd|oid|rd|pord|phone|digits?|another|different)\b|फोन|फ़ोन|अंक|ओ आर|क्यू आर/iu.test(
    normalize(text.replace(/^(?:do you|do i) /i, '')),
  )
}

export function normalizeId(order: string) {
  order = order.trim().replace(/^o\.\s*r\.\s*d\.?(?=[\s\d०-९-])/iu, 'ORD')
  if (!/^[\p{L}\p{M}\p{Nd}\s‐‑–—-]+$/u.test(order)) return
  const id = /^ord ?(\d{3,12})$/.exec(normalize(order))
  return id ? 'ORD-' + id[1] : undefined
}

export function normalizeArguments(order: string, phone: string) {
  if (!/^[\p{L}\p{M}\d०-९٠-٩۰-۹０-９\s]+$/u.test(phone)) return
  const id = normalizeId(order)
  const suffix = normalize(phone)
  if (!id || !/^\d{4}$/.test(suffix)) return
  return { order_id: id, phone_digits: suffix }
}

// This grammar only collects caller evidence. It never filters audio or captions.
const allowed = new Set(
  (
    'now instead then again also that same go ahead hi hello aria please okay ok yeah sure yes um uh hmm er ah oh sorry so just actually would like need to get find out details your me help me with its this on regarding can could you i want to know tell me check the track tracking where is s my order status of for id and number it last digit digits are phone mobile ending in ends with thanks ' +
    'ab usko isko ise haan ji aur apna apne apni krna mera mere mujhe ka ki ke kya hai hain kahan kaha batao batayein karo karna aakhri akhri digit meri karwana janna jaanna number bata dena dijiye kijiye chahata chahta chahti hoon hu se bataiye kar ' +
    'अब उसको इसको इसे इस कर हैलो जी हाँ हां अपना अपने अपनी मेरा मेरे मेरी मुझे का की के क्या है हैं कहाँ कहां बताओ बताइए करो ऑर्डर स्टेटस ट्रैक फोन फ़ोन मोबाइल नंबर नम्बर आखिरी अंतिम अंक आईडी और डिजिट डिजिट्स कृपया करें बताएं करना चाहती चाहता हूँ हूं दीजिए बताइये जाँच पता लास्ट डिजिट आखरी'
  ).split(' '),
)

export type Intent = 'tracking' | 'cancellation' | 'return' | 'refund' | 'general' | 'unknown'
export type EvidencePart = {
  tracking: boolean
  order?: string
  digits?: string
  ambiguous?: boolean
  candidate?: string
  invalidDigits?: boolean
}

export function classifyIntent(text: string): Intent {
  const value = text.normalize('NFKC').toLowerCase()
  if (/\b(?:cancel|cancellation)\b|रद्द|कैंसल|कैंसिल/u.test(value)) return 'cancellation'
  if (/\brefund\b|रिफंड|पैसे वापस/u.test(value)) return 'refund'
  if (/\b(?:returns?|wapas|damage[d]?|defective)\b|वापस|रिटर्न|खराब/u.test(value)) return 'return'
  if (
    /\b(?:track|tracking|status|kahan|kaha)\b|स्टेटस|ट्रैक|कहाँ|कहां/u.test(value) ||
    /\bwhere(?:'s|’s| is| are)? (?:my |the )?(?:order|ord\b|ord\d)/.test(value)
  )
    return 'tracking'
  return /\border\b|ऑर्डर/u.test(value) ? 'general' : 'unknown'
}

export function parseEvidence(text: string): EvidencePart | undefined {
  const normalized = normalize(text)
  const pattern = /\b(pord|ort|qrd|oid|rd|ord) ?(\d{3,12})\b/g
  const orders = [...normalized.matchAll(pattern)]
  const rest = normalized.replace(pattern, ' ').split(/ +/).filter(Boolean)
  const numeric = rest.filter((token) => /^\d+$/.test(token))
  const numbers = numeric.filter((token) => /^\d{4}$/.test(token))
  const invalidDigits = numeric.length > 0 && (numeric.length !== 1 || numbers.length !== 1)
  if (orders.length > 1 || rest.some((token) => !allowed.has(token) && !/^\d+$/.test(token))) return
  const tracking = classifyIntent(text) === 'tracking'
  const identifier = orders[0]
  if (identifier && identifier[1] !== 'ord')
    return {
      tracking,
      ambiguous: true as const,
      candidate: identifier[1] === 'pord' ? undefined : 'ORD-' + identifier[2],
      digits: invalidDigits ? undefined : numbers[0],
      ...(invalidDigits ? { invalidDigits: true } : {}),
    }
  return {
    tracking,
    order: identifier ? 'ORD-' + identifier[2] : undefined,
    digits: invalidDigits ? undefined : numbers[0],
    ...(invalidDigits ? { invalidDigits: true } : {}),
  }
}
