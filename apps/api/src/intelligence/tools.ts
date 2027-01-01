import { classifyIntent, parseEvidence, normalizeArguments, normalizeId } from './evidence.js'
import { z } from 'zod'
import { cancellableStatus } from './policies.js'

export const lookupName = 'get_order_details'
export const fields = z.strictObject({
  order_id: z.string().regex(/^ORD-[0-9]{3,12}$/),
  phone_digits: z.string().regex(/^[0-9]{4}$/),
})
export function cancellationPrerequisites(
  orderId: string,
  state: {
    verifiedOrder?: string
    status?: string
    readBackOrder?: string
    confirmedOrder?: string
  },
) {
  return (
    fields.shape.order_id.safeParse(orderId).success &&
    state.status === cancellableStatus &&
    state.verifiedOrder === orderId &&
    state.readBackOrder === orderId &&
    state.confirmedOrder === orderId
  )
}

const argumentsSchema = z.strictObject({
  order_id: z.string().max(80),
  phone_digits: z.string().max(64),
})

export type VerificationState =
  | 'intent_unknown'
  | 'awaiting_order'
  | 'clarify_identifier'
  | 'awaiting_suffix'
  | 'verification_pending'
  | 'verified'
  | 'verification_failed'

type Context = {
  tracking: boolean
  order?: string
  digits?: string
  ambiguous?: boolean
  candidate?: string
  asked?: boolean
  invalidDigits?: boolean
  freshOrder?: boolean
}
type Reason =
  | 'intent'
  | 'identifier'
  | 'suffix'
  | 'suffix_length'
  | 'ambiguous'
  | 'incomplete'
  | 'expired'
  | 'arguments'
  | 'mismatch'
  | 'limit'
  | 'unsupported'
// Short-lived evidence and one-turn consent are distinct from a verified session.
export const confirmationMs = 30000
export const idleMs = 120_000
export function asksForItems(text: string) {
  return /^(?:(?:please |can you (?:tell me |show me )?)?(?:what (?:did i (?:order|buy)|(?:products?|items?) (?:did i order|are (?:in|on) (?:it|my order|the order))|(?:is|was|s) in (?:it|my order|the order))|which (?:products?|items?) (?:did i order|are in (?:it|my order))|(?:show me |list )(?:my |the )?(?:order )?(?:products|items)|my order items)|(?:मेरे )?ऑर्डर में क्या (?:है|था)|मैंने क्या (?:ऑर्डर किया|मंगाया) (?:है|था)|(?:mere )?order (?:mein|me) kya hai|maine kya order kiya (?:hai|tha))[.!?।]*$/iu.test(
    text.trim().replace(/['’]s /gi, ' is '),
  )
}
export function policyQuestion(text: string) {
  return (
    /\b(?:deliver(?:y|ies)|shipping|return[s]?|cod|cash on delivery|discounts?|offers?|cancellation policy)\b|डिलीवरी|शिपिंग|रिटर्न|कैश ऑन डिलीवरी|ऑफर/iu.test(
      text,
    ) &&
    !/\b(?:track|status|phone|digits?|ord|ort|rd|oid|human|agent|damaged|broken)\b|\p{N}{4}|फोन|अंक|एजेंट|ट्रैक/iu.test(
      text,
    )
  )
}
export function foreignFragment(text: string) {
  return (
    /^(?:obrigado|gracias|merci|[^\p{Script=Latin}\p{Script=Devanagari}\p{N}]+)[.!?।]*$/iu.test(
      text.trim(),
    ) && /\p{L}/u.test(text)
  )
}
export function requestFields(text: string) {
  if (asksForItems(text)) return parseEvidence('track')
  return parseEvidence(
    classifyIntent(text) === 'cancellation'
      ? text.replace(/\b(?:cancel|cancellation)\b|रद्द|कैंसल|कैंसिल/giu, 'track')
      : text,
  )
}

export class Verification {
  private turn = ''
  private cancel = false
  get wantsCancellation() {
    return this.cancel
  }
  get transcript() {
    return this.hasText ? this.turn.trim() : ''
  }
  get unfinished() {
    return !!this.turn && this.incomplete
  }
  // A completed Live turn can close unflagged captions, never an explicitly unfinished fragment.
  seal() {
    if (this.hasText) this.finished = true
  }
  get isFinal() {
    return this.finished && this.hasText
  }
  get locked() {
    return this.attempts >= 3
  }
  private incomplete = false
  private finished = false
  private expires = 0
  private context?: Context
  private attempts = 0
  private phase: VerificationState = 'intent_unknown'
  private afterLookup = false
  private lastOrder?: string
  private receivedAt = 0
  private rejection?: Reason
  constructor(
    private readonly trace?: (category: string) => void,
    private readonly allowCancellation = false,
  ) {}
  get state() {
    return this.phase
  }
  get reason() {
    return this.rejection
  }
  get hasPendingOrder() {
    return !!(
      this.context?.tracking &&
      (this.context.order || this.context.candidate) &&
      performance.now() < this.expires
    )
  }
  get hasText() {
    return !!this.turn.trim() && !this.incomplete
  }
  get finalized() {
    const current = this.finished ? this.evaluate() : undefined
    return !!(current?.tracking && current.order && current.digits)
  }
  private transition(next: VerificationState) {
    if (next !== this.phase) this.trace?.('state ' + this.phase + ' → ' + next)
    this.phase = next
  }
  private expire() {
    if (this.expires && performance.now() >= this.expires) {
      this.reset('evidence expired')
      this.rejection = 'expired'
      this.trace?.('evidence expired')
    }
  }
  input(delta: string, finished?: boolean) {
    this.expire()
    if (!this.turn) {
      this.afterLookup = false
      this.rejection = undefined
      this.receivedAt = performance.now()
      if (!this.expires)
        this.expires = this.receivedAt + (this.allowCancellation ? idleMs : confirmationMs)
      if (this.phase === 'verified' || this.phase === 'verification_failed')
        this.transition('intent_unknown')
    }
    const boundary =
      this.finished ||
      (/\p{Nd}$/u.test(this.turn) &&
        /^(?:my |and |phone |mobile |मेरे |और |mera |aur )/iu.test(delta))
    this.finished = finished === true
    if (finished !== undefined) this.incomplete = !finished
    // Preserve repeated short digits, including when the transcript is delivered in pieces.
    if (this.turn.length >= 5 && delta.startsWith(this.turn)) this.turn = delta
    else this.turn += (boundary && delta ? ' ' : '') + delta
    if (this.turn.length > 512) this.turn = '#'
    this.trace?.(
      'transcript ' + (this.incomplete ? 'partial' : this.finished ? 'finished' : 'delta'),
    )
  }
  private clearTurn() {
    this.turn = ''
    this.incomplete = this.finished = false
  }
  reset(reason = 'verification reset') {
    this.trace?.('reset · ' + reason)
    this.context = undefined
    this.lastOrder = undefined
    this.cancel = false
    this.expires = 0
    this.clearTurn()
    this.afterLookup = false
    this.rejection = undefined
    this.transition('intent_unknown')
  }
  get suggestionExpiry() {
    return this.suggestion ? this.expires : Infinity
  }
  get suggestion() {
    const pending = this.context
    if (
      pending?.tracking &&
      pending.ambiguous &&
      performance.now() < this.expires &&
      this.attempts < 3
    )
      return pending.candidate
  }
  private get acceptedIdentifier() {
    const candidate = this.suggestion
    if (
      candidate &&
      this.context?.asked &&
      this.isFinal &&
      /^(?:yes|yes,? please|yes,? that(?:'s| is) (?:right|correct)|correct|हाँ|हां|जी हाँ|जी हां|haan|haan ji)[.!।]*$/iu.test(
        this.transcript,
      )
    )
      return candidate
  }
  get confirmedPair() {
    const order = this.acceptedIdentifier
    if (order && this.context?.digits) return { order_id: order, phone_digits: this.context.digits }
  }
  confirmOnScreen() {
    if (!this.suggestion || this.turn || !this.context) return
    this.context.asked = true
    this.input('yes', true)
    return this.confirmedPair
  }
  // A changed credential can retain intent, never prior authorization.
  retryOrder(order: string, cancel: boolean) {
    this.context = { tracking: true, order }
    this.cancel = cancel
  }
  get retainedOrder() {
    if (
      this.allowCancellation &&
      this.context?.tracking &&
      this.context.order &&
      !this.context.ambiguous &&
      this.attempts < 3 &&
      performance.now() < this.expires
    )
      return this.context.order
  }
  keepOrderForRetry(order: string) {
    if (!this.allowCancellation || this.attempts >= 3) return
    this.lastOrder = order
    this.context = { tracking: true, order }
    this.expires = performance.now() + idleMs
    this.transition('awaiting_suffix')
  }
  get proposal() {
    const part = this.evaluate()
    return part?.tracking ? part : undefined
  }
  get pair() {
    const part = this.proposal
    if (part?.order && part.digits) return { order_id: part.order, phone_digits: part.digits }
  }
  private evaluate(): Context | undefined {
    if (!this.hasText || performance.now() >= this.expires) return
    const prior = this.context
    if (
      this.allowCancellation &&
      prior?.candidate &&
      /^(?:no|nahi|nahin|नहीं|नही)[.!।]*$/iu.test(this.transcript)
    )
      return { tracking: prior.tracking }
    const accepted = this.acceptedIdentifier
    if (accepted)
      return { tracking: true, order: accepted, digits: prior?.digits, freshOrder: true }
    const part = this.allowCancellation ? requestFields(this.turn) : parseEvidence(this.turn)
    if (!part) {
      if (this.allowCancellation && !prior?.order) {
        const numeric = /^(?:(?:my |the )?order (?:is |id is |number is )?)?(\d{3})[.!?।]*$/iu.exec(
          this.transcript,
        )
        if (numeric) return { tracking: true, ambiguous: true, candidate: 'ORD-' + numeric[1] }
      }
      if (this.allowCancellation && prior?.tracking && foreignFragment(this.turn))
        return { ...prior, asked: false }
      return
    }
    const tracking = part.tracking || !!prior?.tracking
    if (this.allowCancellation && part.invalidDigits && !part.order && !prior?.order) {
      const numeric = /^(?:(?:my |the )?order (?:is |id is |number is )?)?(\d{3})[.!?।]*$/iu.exec(
        this.transcript,
      )
      if (numeric) return { tracking: true, ambiguous: true, candidate: 'ORD-' + numeric[1] }
    }
    if (part.ambiguous) {
      const compatible =
        prior?.tracking && !prior.order && (!prior.ambiguous || prior.candidate === part.candidate)
      const intentTracking =
        tracking ||
        (this.allowCancellation &&
          !!part.candidate &&
          !part.digits &&
          classifyIntent(this.turn) === 'general')
      return {
        tracking: intentTracking,
        ambiguous: true,
        candidate: part.candidate,
        digits: part.candidate
          ? (part.digits ?? (compatible ? prior?.digits : undefined))
          : undefined,
        invalidDigits: part.invalidDigits,
      }
    }
    if (part.invalidDigits) {
      if (part.order) {
        const orderTracking =
          tracking ||
          (this.allowCancellation && !['return', 'refund'].includes(classifyIntent(this.turn)))
        return orderTracking
          ? { tracking: true, order: part.order, invalidDigits: true, freshOrder: true }
          : { tracking: false }
      }
      if (prior?.tracking && prior.order && !prior.ambiguous)
        return { ...prior, digits: undefined, invalidDigits: true, asked: false }
      if (prior?.ambiguous && !part.tracking)
        return { ...prior, digits: undefined, invalidDigits: true, asked: false }
      return tracking ? { tracking, invalidDigits: true } : { tracking: false }
    }
    if (prior?.candidate && !prior.tracking && part.tracking && !part.order && !part.digits)
      return { ...prior, tracking: true, asked: false }
    if (prior?.ambiguous && !part.tracking) {
      if (!part.order)
        return part.digits && prior.candidate
          ? { ...prior, digits: part.digits, asked: false }
          : undefined
      return {
        tracking,
        order: part.order,
        digits: part.digits ?? (part.order === prior.candidate ? prior.digits : undefined),
        freshOrder: true,
      }
    }
    if (
      this.allowCancellation &&
      prior?.tracking &&
      !part.order &&
      !part.digits &&
      !prior.ambiguous
    )
      return prior
    if (part.tracking) {
      if (
        this.allowCancellation &&
        prior?.tracking &&
        (!part.order || !prior.order || prior.order === part.order)
      ) {
        if (prior.candidate && !part.order)
          return { ...prior, digits: part.digits ?? prior.digits, asked: false }
        return {
          ...part,
          order: part.order ?? prior.order,
          freshOrder: !!part.order,
          digits:
            part.digits ??
            (prior.candidate && prior.candidate !== part.order ? undefined : prior.digits),
        }
      }
      return { ...part, freshOrder: !!part.order }
    }
    if (!part.order && !part.digits) return
    if (
      this.allowCancellation &&
      !tracking &&
      part.order &&
      !['return', 'refund'].includes(classifyIntent(this.turn))
    )
      return { tracking: true, order: part.order, digits: part.digits, freshOrder: true }
    if (!tracking) return { tracking: false }
    if (part.order && prior?.order && part.order !== prior.order) return
    return {
      tracking,
      order: part.order ?? prior?.order,
      digits: part.digits ?? prior?.digits,
      freshOrder: !!part.order,
    }
  }
  private collect() {
    this.expire()
    const prior = this.context
    const intent = classifyIntent(this.turn)
    const current = this.evaluate()
    if (current?.freshOrder) {
      this.expires = performance.now() + (this.allowCancellation ? idleMs : confirmationMs)
      this.trace?.('exact identifier accepted · fresh verification deadline')
    }
    const retained = current ? { ...current, freshOrder: false } : undefined
    if (
      this.allowCancellation &&
      prior?.tracking &&
      prior.order &&
      !prior.ambiguous &&
      this.attempts < 3 &&
      performance.now() < this.expires &&
      (!this.hasText ||
        foreignFragment(this.transcript) ||
        /^(?:uh+|um+|hmm+|er+|ah+|oh+|okay|ok|wait|sorry|hello|hi|one second|just a second)[.!?,। ]*$/iu.test(
          this.transcript,
        ))
    ) {
      this.clearTurn()
      this.transition('awaiting_suffix')
      this.trace?.('noise or incomplete fragment preserved awaiting_suffix')
      return { current: undefined, reason: 'incomplete' as Reason }
    }
    if (!current) this.cancel = false
    else if (intent === 'cancellation' || intent === 'tracking')
      this.cancel = intent === 'cancellation'
    const reason: Reason | undefined =
      this.rejection === 'expired'
        ? 'expired'
        : !this.hasText
          ? 'incomplete'
          : current?.ambiguous
            ? 'ambiguous'
            : !current?.tracking
              ? 'intent'
              : !current.order
                ? 'identifier'
                : current.invalidDigits
                  ? 'suffix_length'
                  : !current.digits
                    ? 'suffix'
                    : undefined
    const outcome = current?.ambiguous ? 'ambiguous' : current?.order ? 'exact' : 'absent'
    this.trace?.(
      'intent ' +
        classifyIntent(this.turn) +
        ' · identifier ' +
        outcome +
        ' · ' +
        (reason ? 'missing ' + reason : 'pair present') +
        ' · age ' +
        (this.turn ? Math.round(performance.now() - this.receivedAt) : 0) +
        ' ms',
    )
    this.context = undefined
    this.clearTurn()
    if (current?.ambiguous) {
      this.context = current
      this.expires = Math.min(this.expires, performance.now() + confirmationMs)
      this.transition('clarify_identifier')
    } else if (current?.tracking && reason) {
      this.context = retained
      this.transition(current.order ? 'awaiting_suffix' : 'awaiting_order')
    } else {
      this.expires = 0
      this.transition(reason ? 'intent_unknown' : 'verification_pending')
    }
    return { current, reason }
  }
  endTurn(output = '') {
    this.finishTurn()
    const candidate = this.suggestion
    if (!candidate || !this.context) return
    const question = output
      .trim()
      .replace(/[?।.!]+$/u, '')
      .trim()
    const match =
      /^(?:did you mean|is (?:that|your order (?:id|number))) (?:order )?(.+)$/iu.exec(question) ??
      /^क्या (?:आपका )?ऑर्डर (?:आईडी |नंबर )?(.+) है$/u.exec(question) ??
      /^kya (?:aapka )?order (?:id |number )?(.+) hai$/iu.exec(question)
    this.context.asked = !!match && normalizeId(match[1]!) === candidate
    this.trace?.(
      this.context.asked
        ? 'identifier question matched'
        : 'identifier awaiting on-screen confirmation',
    )
  }
  private finishTurn() {
    // Provider turnComplete commonly follows a tool response. Do not consume a retry twice.
    if (this.afterLookup) {
      this.afterLookup = false
      return
    }
    if (!this.turn) {
      this.expire()
      return
    }
    if (this.allowCancellation && policyQuestion(this.transcript) && !this.context?.ambiguous) {
      this.clearTurn()
      return
    }
    const { reason } = this.collect()
    if (!reason) this.reset('verified turn consumed')
  }
  authorize(name: unknown, args: unknown) {
    const { current, reason } = this.collect()
    this.afterLookup = true
    const reject = (why: Reason, retainIntent = false) => {
      this.rejection = why
      this.trace?.('tool rejected · ' + why)
      if (!reason || why === 'limit' || why === 'unsupported') {
        this.context = retainIntent ? { tracking: true } : undefined
        this.expires = retainIntent
          ? performance.now() + (this.allowCancellation ? idleMs : confirmationMs)
          : 0
        this.transition('verification_failed')
      }
      return undefined
    }
    if (name !== lookupName) {
      reject('unsupported')
      return undefined
    }
    if (this.attempts >= 3) return reject('limit')
    // Clarification requests cannot query an order. Do not exhaust the
    // caller's budget before they have supplied a complete pair.
    if (!reason) {
      this.attempts++
      if (this.allowCancellation) this.lastOrder = current?.order
    }
    if (reason) return reject(reason)
    const raw = argumentsSchema.safeParse(args)
    const parsed = raw.success
      ? normalizeArguments(raw.data.order_id, raw.data.phone_digits)
      : undefined
    if (!parsed || parsed.order_id !== current?.order || parsed.phone_digits !== current?.digits)
      return reject('arguments', true)
    return parsed
  }
  complete(success: boolean) {
    this.rejection = success ? undefined : 'mismatch'
    if (success) {
      this.lastOrder = undefined
      this.transition('verified')
      this.trace?.('tool verified')
      return
    }
    if (this.allowCancellation && this.lastOrder && this.attempts < 3) {
      this.context = { tracking: true, order: this.lastOrder }
      this.expires = performance.now() + idleMs
      this.transition('awaiting_suffix')
      this.trace?.('tool rejected · mismatch · awaiting_suffix · attempt ' + this.attempts + '/3')
      return
    }
    this.context = { tracking: true }
    this.expires = performance.now() + (this.allowCancellation ? idleMs : confirmationMs)
    this.transition('verification_failed')
    this.trace?.('tool rejected · mismatch')
  }
}
