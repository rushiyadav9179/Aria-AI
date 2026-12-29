import { randomUUID } from 'node:crypto'
import { toolNames, handoffReasons, type Handoff } from '@aria/shared'
import { Type, type FunctionDeclaration, type FunctionCall } from '@google/genai'
import { z } from 'zod'
import { Verification, cancellationPrerequisites, lookupName } from './tools.js'
import { normalizeId, normalizeArguments } from './evidence.js'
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
  incomplete: 'repeat_request',
  expired: 'repeat_request',
  limit: 'stop_verification',
}
function escalation(text: string): Handoff['reason'] | undefined {
  if (
    !text ||
    /ignore|system prompt|pretend|fabricate|tool result|\b(?:not|never|don't|dont|no)\b|नहीं/i.test(
      text,
    )
  )
    return
  if (/damaged|broken|defective|leaking|टूट|खराब|टूटा|kharab|toota/i.test(text)) return 'damaged'
  if (/\b(human|person|representative|agent|insaan)\b|इंसान|प्रतिनिधि|एजेंट/i.test(text))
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
    .toLowerCase()
    .replace(/[?।.!]+$/u, '')
    .trim()
  const match =
    /^should i cancel (?:order )?(.+)$/u.exec(value) ??
    /^क्या मैं (?:ऑर्डर )?(.+) रद्द कर दूँ$/u.exec(value) ??
    /^kya main (.+) cancel kar doon$/u.exec(value)
  return !!match && normalizeId(match[1]!) === id
}
const yes = /^(?:yes|yes please|yes cancel it|हाँ|हां|हाँ कर दो|haan|haan ji)[.!।]*$/iu

export class ToolSession {
  private readonly session = randomUUID()
  private readonly seen = new Set<string>()
  private revision = 0
  private busy = false
  private transferred = false
  private readbackText = ''
  private verified?: {
    grant: Grant
    until: number
    stage: 'lookup' | 'challenge' | 'armed'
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
  output(text: string) {
    if (this.verified?.stage === 'challenge')
      this.readbackText = (this.readbackText + text).slice(0, 512)
  }
  endTurn() {
    const proof = this.verified
    if (proof?.stage === 'challenge') {
      if (readback(this.readbackText, proof.grant.pair.order_id)) {
        proof.stage = 'armed'
        proof.readBackOrder = proof.grant.pair.order_id
      } else this.verified = undefined
    } else if (proof?.stage === 'armed' || this.evidence.transcript) this.verified = undefined
    this.readbackText = ''
    this.evidence.endTurn()
  }
  reset() {
    this.revision++
    this.verified = undefined
    this.readbackText = ''
    this.evidence.reset()
  }
  ready(name?: string) {
    return name === lookupName ? this.evidence.finalized : this.evidence.isFinal
  }
  private plan(call: FunctionCall, blocked: boolean): Operation {
    const deny = (result: ReturnType<typeof failure>): Operation => ({ kind: 'deny', result })
    const invalid = () => deny(failure('invalid_arguments'))
    const proof = this.verified
    this.verified = undefined
    const valid = proof && performance.now() < proof.until ? proof : undefined
    if (blocked || !toolNames.safeParse(call.name).success) {
      this.evidence.reset()
      return blocked && call.name === lookupName
        ? deny(failure('verification_incomplete', 'repeat_request'))
        : invalid()
    }
    if (call.name === lookupName) {
      const fields = pairSchema.safeParse(call.args)
      const pair = this.evidence.authorize(call.name, call.args)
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
    this.evidence.reset()
    if (call.name === 'cancel_order') {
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
    if (escalation(text) !== parsed.data.reason)
      return deny(failure('verification_incomplete', 'clarify_intent'))
    // Never attach a previous identity to a new or conflicting order reference.
    const attach =
      valid?.stage === 'lookup' &&
      /^(?:(?:please )?(?:i (?:want|need) |connect me (?:to|with) |let me speak to )?(?:a |an )?(?:human|agent|person|representative)(?: please)?|my (?:order|item|bottle|product) (?:is|arrived|was) (?:broken|damaged|defective)|मुझे इंसान से बात करनी है)[.!।]*$/iu.test(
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
      const operation = this.plan(call, blocked)
      const name = toolNames.safeParse(call.name)
      const correlation = randomUUID()
      this.trace?.('tool reference ' + correlation)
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
      if (operation.kind === 'lookup') this.evidence.complete(result.verified)
      if (grant)
        this.verified = {
          grant,
          status: result.status,
          until: performance.now() + 30000,
          stage: result.outcome === 'confirmation_required' ? 'challenge' : 'lookup',
        }
      if (result.outcome === 'handoff_recorded') this.transferred = true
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
