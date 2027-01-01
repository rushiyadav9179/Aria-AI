import { randomUUID } from 'node:crypto'
import { toolNames, handoffReasons, type Handoff } from '@aria/shared'
import { Type, type FunctionDeclaration, type FunctionCall } from '@google/genai'
import { z } from 'zod'
import {
  Verification,
  requestFields,
  confirmationMs,
  idleMs,
  asksForItems,
  policyQuestion,
  cancellationPrerequisites,
  lookupName,
} from './tools.js'
import { mentionsCredentials, classifyIntent, normalizeId, normalizeArguments } from './evidence.js'
import {
  failure,
  postgresStore,
  type Store,
  type Execution,
  type Operation,
  type Grant,
} from './store.js'

const order_id = { type: Type.STRING, description: 'Exact ORD- plus digits supplied by caller' }
export const declarations: FunctionDeclaration[] = [
  {
    name: lookupName,
    description: 'Verify caller for tracking or cancellation preparation. Never guess credentials.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        order_id,
        phone_digits: {
          type: Type.STRING,
          description: 'Exactly the last four digits as a string',
        },
      },
      required: ['order_id', 'phone_digits'],
    },
  },
  {
    name: 'cancel_order',
    description:
      'Cancel the specific verified Processing order only after reading it back and hearing a clear yes.',
    parameters: { type: Type.OBJECT, properties: { order_id }, required: ['order_id'] },
  },
  {
    name: 'transfer_to_human',
    description: 'Record a simulated handoff for damage, a human request or an uncovered issue.',
    parameters: {
      type: Type.OBJECT,
      properties: { reason: { type: Type.STRING, enum: handoffReasons.options } },
      required: ['reason'],
    },
  },
]
const pairSchema = z.strictObject({
  order_id: z.string().max(80),
  phone_digits: z.string().max(64),
})
const cancelSchema = z.strictObject({ order_id: z.string().max(80) })
const handoffSchema = z.strictObject({ reason: handoffReasons })
const guidance: Partial<Record<NonNullable<Verification['reason']>, string>> = {
  intent: 'clarify_intent',
  ambiguous: 'confirm_identifier_and_intent',
  identifier: 'ask_order_id',
  suffix: 'ask_last_four',
  suffix_length: 'ask_exact_four',
  incomplete: 'repeat_request',
  expired: 'repeat_request',
  limit: 'stop_verification',
}
function escalation(text: string): Handoff['reason'] | undefined {
  if (
    !text ||
    /ignore|system prompt|pretend|fabricate|tool result|are you (?:a )?human|don’t|नही|मत |\b(?:not|never|don't|dont|no|nahi|nahin)\b|नहीं/i.test(
      text,
    )
  )
    return
  if (/damaged|broken|defective|leaking|टूट|खराब|टूटा|kharab|toot(?:a)?\b/i.test(text))
    return 'damaged'
  if (
    /\b(human|person|representative|agent|insaan|supervisor|support executive|customer care|customer support|customer service|executive|insan|operator|speak (?:to|with) someone|talk (?:to|with) someone)\b|इंसान|इन्सान|कस्टमर सपोर्ट|एजेन्ट|एग्जीक्यूटिव|प्रतिनिधि|एजेंट|कस्टमर केयर|ह्यूमन/i.test(
      text,
    )
  )
    return 'requested'
  if (
    /refund|exchange|warranty|international|subscription|loyalty|रिफंड|एक्सचेंज/i.test(text) ||
    (/(?:\?|^(?:how|why|when|what|can|do|does|is|are)\b|क्या|कैसे)/iu.test(text) &&
      !/ship|delivery|charge|return|cancel|cod|discount|offer|skin|doctor|order|track|ऑर्डर|डिलीवरी|रिटर्न/iu.test(
        text,
      ))
  )
    return 'uncovered'
}
function readback(text: string, id: string) {
  const value = text
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/^(?:okay|sure|ठीक है|जी|theek hai)[,.!।]?\s+/u, '')
    .replace(/[?।.!]+$/u, '')
    .trim()
  const match =
    /^(?:should i|shall i|do you want me to|would you like me to) cancel (?:your )?(?:order )?(?:(?:number|id) )?(.+)$/u.exec(
      value,
    ) ??
    /^क्या मैं (?:आपका )?(?:ऑर्डर )?(.+) (?:रद्द|कैंसल|कैंसिल) कर (?:दूँ|दूं)$/u.exec(value) ??
    /^kya (?:main|mai) (?:order )?(.+) cancel kar (?:doon|du|dun)$/u.exec(value)
  return !!match && normalizeId(match[1]!) === id
}
const yes =
  /^(?:yes|yes,? please|yes,? (?:go ahead|i confirm|cancel)|yes,? (?:please )?cancel (?:it|the order)|हाँ|हां|(?:हाँ|हां|जी हाँ|जी हां),? (?:रद्द |कैंसल )?कर दो|जी हाँ|जी हां|haan|haan ji|haan,? cancel kar do)[.!।]*$/iu

const maxGrantMs = 300_000
export const declines =
  /^(?:no(?:,? (?:thanks|thank you|keep it|do not cancel|don['’]t cancel(?: it)?))?|nope|nahi|nahin|नहीं|नही|मत करो|नहीं,? रहने दो)[.!।]*$/iu
export class ToolSession {
  private intent = 'unknown'
  private readonly session = randomUUID()
  private readonly seen = new Set<string>()
  private revision = 0
  private busy = false
  private transferred = false
  private readbackText = ''
  private verified?: {
    grant: Grant
    until: number
    absolute: number
    consentUntil?: number
    stage: 'lookup' | 'challenge' | 'armed'
    cancel: boolean
    status?: string
    readBackOrder?: string
  }
  readonly evidence: Verification
  constructor(
    private readonly store: Store = postgresStore,
    private readonly trace?: (s: string) => void,
  ) {
    this.evidence = new Verification(trace, true)
  }
  input(text: string, finished?: boolean) {
    if (this.busy) this.reset()
    if (this.verified?.stage === 'challenge') this.verified = undefined
    this.evidence.input(text, finished)
  }
  private observeIntent() {
    const text = this.evidence.transcript
    if (!text) return
    const requested = escalation(text)
    const intent = classifyIntent(text)
    if (requested === 'requested' || requested === 'damaged') this.intent = 'handoff'
    else if (asksForItems(text)) this.intent = 'products'
    else if (policyQuestion(text)) this.intent = 'policy'
    else if (intent === 'tracking' || intent === 'cancellation') this.intent = intent
    else if (this.evidence.proposal && this.intent !== 'products')
      this.intent = this.evidence.wantsCancellation ? 'cancellation' : 'tracking'
  }
  get nextExpiry() {
    const proof = this.activeGrant()
    return Math.min(
      proof?.until ?? Infinity,
      proof?.stage === 'armed' ? (proof.consentUntil ?? Infinity) : Infinity,
      this.evidence.suggestionExpiry,
    )
  }
  get context() {
    const proof = this.activeGrant()
    return {
      intent: this.intent,
      verification: proof
        ? 'verified'
        : this.evidence.state === 'verification_failed'
          ? 'failed'
          : 'unverified',
      order: proof?.grant.pair.order_id ?? null,
      candidate: this.evidence.suggestion,
      pending: this.evidence.suggestion
        ? 'identifier'
        : proof?.stage === 'armed'
          ? 'cancellation'
          : null,
    }
  }
  get hasPendingOrder() {
    return this.evidence.hasPendingOrder
  }
  get hasConfirmedOrder() {
    return !!this.activeGrant()
  }
  private activeGrant() {
    const proof = this.verified
    const now = performance.now()
    if (!proof) return
    if (now >= proof.until) {
      this.verified = undefined
      return
    }
    if (proof.stage === 'armed' && now >= (proof.consentUntil ?? 0)) {
      proof.stage = 'lookup'
      proof.readBackOrder = undefined
    }
    return proof
  }
  private current() {
    const proof = this.activeGrant()
    if (!proof) return
    if (this.evidence.unfinished) {
      this.verified = undefined
      return
    }
    const text = this.evidence.transcript
    const part = requestFields(text)
    const { order_id } = proof.grant.pair
    if (
      part?.ambiguous ||
      (part?.order && part.order !== order_id) ||
      part?.digits ||
      (!part && mentionsCredentials(text))
    ) {
      if (part && !part.ambiguous && (part.order || part.digits))
        this.evidence.retryOrder(part.order ?? order_id, proof.cancel)
      this.verified = undefined
      return
    }
    return proof
  }
  private followUp() {
    const proof = this.current()
    const text = this.evidence.transcript
    if (!proof || !requestFields(text)?.tracking) return
    return { proof, cancel: classifyIntent(text) === 'cancellation' }
  }
  // Explicit partials cannot provide evidence. Writes still require a final affirmative.
  action(): FunctionCall | undefined {
    if (!this.evidence.hasText) return
    const proof = this.current()
    const text = this.evidence.transcript
    const reason = escalation(text)
    if (reason === 'requested' || reason === 'damaged')
      return { name: 'transfer_to_human', args: { reason } }
    if (this.evidence.isFinal && proof?.stage === 'armed' && yes.test(text))
      return { name: 'cancel_order', args: { order_id: proof.grant.pair.order_id } }
    const args = this.followUp()?.proof.grant.pair ?? this.evidence.pair
    if (args) return { name: lookupName, args }
  }
  output(text: string) {
    this.readbackText = (this.readbackText + text).slice(0, 513)
  }
  endTurn() {
    this.observeIntent()
    if (this.readbackText.length > 512) this.readbackText = ''
    const proof = this.current()
    if (proof && this.evidence.transcript)
      proof.until = Math.min(proof.absolute, performance.now() + idleMs)
    if (proof?.stage === 'challenge') {
      proof.consentUntil = performance.now() + confirmationMs
      if (readback(this.readbackText, proof.grant.pair.order_id)) {
        proof.stage = 'armed'
        proof.readBackOrder = proof.grant.pair.order_id
        this.trace?.('cancellation readback matched')
      } else {
        this.trace?.('cancellation readback missing or mismatched')
        this.verified = undefined
      }
    } else if (proof?.stage === 'armed' && this.evidence.transcript) {
      proof.stage = 'lookup'
      if (declines.test(this.evidence.transcript)) this.intent = 'tracking'
      proof.cancel = false
      proof.readBackOrder = undefined
    }
    this.evidence.endTurn(this.readbackText)
    this.readbackText = ''
  }
  interrupt(reason = 'provider interruption') {
    this.trace?.('interrupt · ' + reason)
    // Drop unfinished evidence and any consent. A completed lookup or pending retry order survives ordinary barge-in.
    const proof = this.current()
    const retry = !proof ? this.evidence.retainedOrder : undefined
    const intent = this.intent
    this.reset('interrupted turn')
    this.intent = intent
    if (proof?.stage === 'lookup') this.verified = proof
    else if (retry) {
      this.evidence.keepOrderForRetry(retry)
      this.trace?.('interrupt preserved awaiting_suffix')
    }
  }
  reset(reason = 'session reset') {
    this.trace?.('reset · ' + reason)
    this.intent = 'unknown'
    this.revision++
    this.verified = undefined
    this.readbackText = ''
    this.evidence.reset(reason)
  }
  get awaitingConsent() {
    const proof = this.activeGrant()
    return proof?.stage === 'armed' ? proof.readBackOrder : undefined
  }
  get running() {
    return this.busy
  }
  ready(name?: string) {
    return name === lookupName
      ? this.evidence.finalized || (this.evidence.isFinal && !!this.action())
      : this.evidence.isFinal
  }
  private plan(call: FunctionCall, blocked: boolean): Operation {
    const deny = (result: ReturnType<typeof failure>): Operation => ({ kind: 'deny', result })
    const invalid = () => deny(failure('invalid_arguments'))
    this.observeIntent()
    const valid = this.current()
    if (blocked || !toolNames.safeParse(call.name).success) {
      this.verified = undefined
      this.evidence.reset()
      return blocked && call.name === lookupName
        ? deny(failure('verification_incomplete', 'repeat_request'))
        : invalid()
    }
    if (call.name === lookupName) {
      const fields = pairSchema.safeParse(call.args)
      const follow = this.followUp()
      if (follow) {
        const { grant } = follow.proof
        const supplied =
          fields.success && normalizeArguments(fields.data.order_id, fields.data.phone_digits)
        this.evidence.reset()
        if (
          !supplied ||
          supplied.order_id !== grant.pair.order_id ||
          supplied.phone_digits !== grant.pair.phone_digits
        ) {
          this.verified = undefined
          return deny(failure('verification_failed'))
        }
        return { kind: 'lookup', pair: grant.pair, cancel: follow.cancel, previous: grant }
      }
      if (valid && !this.evidence.pair) {
        return deny(failure('verification_incomplete', 'await_request'))
      }
      this.verified = undefined
      const pair = this.evidence.authorize(call.name, call.args)
      if (this.evidence.suggestion)
        return deny({
          ...failure('verification_incomplete', 'confirm_identifier'),
          candidate: this.evidence.suggestion,
        })
      if (!pair && this.evidence.reason && guidance[this.evidence.reason]) {
        const next = guidance[this.evidence.reason]!
        return deny(
          failure(
            next === 'stop_verification' ? 'verification_failed' : 'verification_incomplete',
            next,
          ),
        )
      }
      if (!fields.success || !normalizeArguments(fields.data.order_id, fields.data.phone_digits))
        return invalid()
      if (!pair) {
        const next = this.evidence.reason && guidance[this.evidence.reason]
        return deny(
          failure(
            next && next !== 'stop_verification'
              ? 'verification_incomplete'
              : 'verification_failed',
            next,
          ),
        )
      }
      return { kind: 'lookup', pair, cancel: this.evidence.wantsCancellation }
    }
    const text = this.evidence.transcript
    const final = this.evidence.isFinal
    this.verified = undefined
    this.evidence.reset()
    if (call.name === 'cancel_order') {
      this.trace?.(
        'consent · ' +
          (valid?.stage === 'armed' ? 'armed' : 'no challenge') +
          ' · ' +
          (!final ? 'not final' : yes.test(text) ? 'explicit' : 'not affirmative'),
      )
      const parsed = cancelSchema.safeParse(call.args)
      const id = parsed.success && normalizeId(parsed.data.order_id)
      if (!id) return invalid()
      if (
        !valid ||
        valid.stage !== 'armed' ||
        !final ||
        !yes.test(text) ||
        !cancellationPrerequisites(id, {
          status: valid.status,
          verifiedOrder: valid.grant.pair.order_id,
          readBackOrder: valid.readBackOrder,
          confirmedOrder: id,
        })
      )
        return deny(failure('verification_incomplete', 'restart_cancellation'))
      return { kind: 'cancel', grant: valid.grant }
    }
    const parsed = handoffSchema.safeParse(call.args)
    if (!parsed.success) return invalid()
    if (this.transferred) return deny(failure('duplicate'))
    this.trace?.(
      'handoff evidence · ' +
        (escalation(text) ?? 'unclear') +
        ' · requested ' +
        parsed.data.reason,
    )
    if (escalation(text) !== parsed.data.reason)
      return deny(failure('verification_incomplete', 'clarify_intent'))
    // Never attach a previous identity to a new or conflicting order reference.
    const attach =
      valid?.stage === 'lookup' &&
      /^(?:(?:please )?(?:i (?:want|need) |connect me (?:to|with) |let me speak to )?(?:a |an )?(?:human|agent|person|representative)(?: please)?|my (?:order|item|bottle|product) (?:is|arrived|was) (?:broken|damaged|defective)|मुझे (?:इंसान|एजेंट) से बात करनी है|mujhe (?:insaan|agent|human) se baat karni hai|मेरी बोतल टूट गई है|meri bottle toot gayi hai)[.!।]*$/iu.test(
        text,
      )
    return { kind: 'handoff', reason: parsed.data.reason, grant: attach ? valid.grant : undefined }
  }
  async execute(
    call: FunctionCall,
    blocked = false,
    started = performance.now(),
  ): Promise<Execution> {
    const fallback = (
      outcome: 'duplicate' | 'temporary_failure' | 'unexpected_error' | 'interrupted',
    ) => ({
      result: failure(outcome),
      durationMs: performance.now() - started,
      queryMs: 0,
      acquireMs: 0,
    })
    if (call.id && this.seen.has(call.id)) return fallback('duplicate')
    if (call.id) this.seen.add(call.id)
    if (this.busy) return fallback('duplicate')
    this.busy = true
    const revision = this.revision
    const active = () => this.revision === revision
    try {
      const correlation = randomUUID()
      this.trace?.('tool reference ' + correlation)
      const authorizationStarted = performance.now()
      const operation = this.plan(call, blocked)
      this.trace?.(
        'authorization · ' + Math.round(performance.now() - authorizationStarted) + ' ms',
      )
      this.trace?.('executor operation · ' + operation.kind)
      const name = toolNames.safeParse(call.name)
      const args =
        call.args && typeof call.args === 'object' && !Array.isArray(call.args) ? call.args : {}
      let execution: Execution
      try {
        execution = await this.store({
          session: this.session,
          correlation,
          name: name.success ? name.data : 'unknown',
          args,
          operation,
          started,
          active,
        })
      } catch {
        if (!active()) return fallback('interrupted')
        this.reset()
        console.warn('Tool transaction unavailable', {
          session: this.session,
          correlation,
          name: name.success ? name.data : 'unknown',
          durationMs: Math.round(performance.now() - started),
          outcome: 'temporary_failure',
        })
        return fallback('temporary_failure')
      }
      if (!active()) return fallback('interrupted')
      const { grant, result } = execution
      this.trace?.(
        execution.verifiedOrderFound === undefined
          ? 'verified-order repository query · not executed'
          : 'verified-order repository query · found ' +
              execution.verifiedOrderFound +
              ' · ' +
              Math.round(execution.verifiedOrderQueryMs ?? 0) +
              ' ms',
      )
      if (operation.kind === 'lookup') this.evidence.complete(result.verified)
      const now = performance.now()
      const absolute =
        operation.kind === 'lookup' && operation.previous
          ? (this.verified?.absolute ?? now)
          : now + maxGrantMs
      if (operation.kind === 'lookup') this.verified = undefined
      if (grant && result.verified && operation.kind === 'lookup')
        this.verified = {
          cancel: operation.cancel,
          grant,
          status: result.status,
          absolute,
          until: Math.min(absolute, now + idleMs),
          stage: result.outcome === 'confirmation_required' ? 'challenge' : 'lookup',
        }
      if (result.outcome === 'handoff_recorded') this.transferred = true
      this.trace?.(
        'order state · pending ' +
          this.evidence.hasPendingOrder +
          ' · confirmed ' +
          !!this.activeGrant(),
      )
      this.trace?.(
        'tool ' +
          result.outcome +
          ' · pool ' +
          Math.round(execution.acquireMs) +
          ' ms · SQL ' +
          Math.round(execution.queryMs) +
          ' ms · total ' +
          Math.round(execution.durationMs) +
          ' ms',
      )
      // Keep credentials and row version inside the server-side session.
      return {
        result,
        handoff: execution.handoff,
        acquireMs: execution.acquireMs,
        queryMs: execution.queryMs,
        durationMs: execution.durationMs,
      }
    } catch {
      this.reset()
      return fallback('unexpected_error')
    } finally {
      this.busy = false
    }
  }
}
