import { classifyIntent, parseEvidence, normalizeArguments } from './evidence.js'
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

type Context = { tracking: boolean; order?: string; digits?: string; ambiguous?: boolean }
type Reason =
  | 'intent'
  | 'identifier'
  | 'suffix'
  | 'ambiguous'
  | 'incomplete'
  | 'expired'
  | 'arguments'
  | 'mismatch'
  | 'limit'
  | 'unsupported'
const lifetime = 30000

export class Verification {
  private turn = ''
  private cancel = false
  get wantsCancellation() {
    return this.cancel
  }
  get transcript() {
    return this.hasText ? this.turn.trim() : ''
  }
  get isFinal() {
    return this.finished && this.hasText
  }
  private incomplete = false
  private finished = false
  private expires = 0
  private context?: Context
  private attempts = 0
  private phase: VerificationState = 'intent_unknown'
  private afterLookup = false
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
      this.reset()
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
      if (!this.expires) this.expires = this.receivedAt + lifetime
      if (this.phase === 'verified' || this.phase === 'verification_failed')
        this.transition('intent_unknown')
    }
    const boundary = this.finished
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
  reset() {
    this.context = undefined
    this.cancel = false
    this.expires = 0
    this.clearTurn()
    this.afterLookup = false
    this.rejection = undefined
    this.transition('intent_unknown')
  }
  private evaluate(): Context | undefined {
    if (!this.hasText || performance.now() >= this.expires) return
    const cancel = this.allowCancellation && classifyIntent(this.turn) === 'cancellation'
    const part = parseEvidence(
      cancel ? this.turn.replace(/\bcancel\b|रद्द|कैंसल/giu, 'track') : this.turn,
    )
    if (!part) return
    const prior = this.context
    const tracking = part.tracking || !!prior?.tracking
    if (part.ambiguous) return { tracking, ambiguous: true }
    // A correction must contain an explicit canonical identifier. Never authorize a bare yes.
    if (prior?.ambiguous && !part.order) return { tracking, ambiguous: true }
    if (part.tracking) return part
    if (!part.order && !part.digits) return
    if (!tracking) return { tracking: false }
    if (part.order && prior?.order && part.order !== prior.order) return
    return { tracking, order: part.order ?? prior?.order, digits: part.digits ?? prior?.digits }
  }
  private collect() {
    this.expire()
    const intent = classifyIntent(this.turn)
    const current = this.evaluate()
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
      this.transition('clarify_identifier')
    } else if (current?.tracking && reason) {
      this.context = current
      this.transition(current.order ? 'awaiting_suffix' : 'awaiting_order')
    } else {
      this.expires = 0
      this.transition(reason ? 'intent_unknown' : 'verification_pending')
    }
    return { current, reason }
  }
  endTurn() {
    // Provider turnComplete commonly follows a tool response. Do not consume a retry twice.
    if (this.afterLookup) {
      this.afterLookup = false
      return
    }
    const { reason } = this.collect()
    if (!reason) this.reset()
  }
  authorize(name: unknown, args: unknown) {
    const { current, reason } = this.collect()
    this.afterLookup = true
    const reject = (why: Reason, retainIntent = false) => {
      this.rejection = why
      this.trace?.('tool rejected · ' + why)
      if (!reason || why === 'limit' || why === 'unsupported') {
        this.context = retainIntent ? { tracking: true } : undefined
        this.expires = retainIntent ? performance.now() + lifetime : 0
        this.transition('verification_failed')
      }
      return undefined
    }
    if (name !== lookupName) {
      reject('unsupported')
      return undefined
    }
    if (++this.attempts > 3) return reject('limit')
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
    if (!success) {
      this.context = { tracking: true }
      this.expires = performance.now() + lifetime
    }
    this.transition(success ? 'verified' : 'verification_failed')
    this.trace?.(success ? 'tool verified' : 'tool rejected · mismatch')
  }
}
