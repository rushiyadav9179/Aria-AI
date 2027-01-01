import type { Handoff, ToolName, ToolOutcome } from '@aria/shared'
import type { PoolClient } from 'pg'
import { transaction } from '../db/pool.js'
import { repositories, toolMetadata, type OrderStatus } from '../db/repositories.js'

export type Pair = { order_id: string; phone_digits: string }
export type Grant = { pair: Pair; ref: string; version: string }
export type Result = {
  outcome: ToolOutcome
  verified: boolean
  error?: string
  next?: string
  candidate?: string
  status?: OrderStatus
  order?: string
  items?: { name: string; quantity: number; price_paise: number }[]
  total_paise?: number
  payment?: string | null
  note?: string | null
  simulated?: boolean
}
export type Response = {
  result: Result
  grant?: Grant
  handoff?: Handoff
  verifiedOrderFound?: boolean
  verifiedOrderQueryMs?: number
}
export type Operation =
  | { kind: 'lookup'; pair: Pair; cancel: boolean; previous?: Grant }
  | { kind: 'cancel'; grant: Grant }
  | { kind: 'handoff'; reason: Handoff['reason']; grant?: Grant }
  | { kind: 'deny'; result: Result }
export type Request = {
  callId?: string
  session: string
  correlation: string
  name: ToolName | 'unknown'
  args: Record<string, unknown>
  operation: Operation
  active: () => boolean
  started: number
}
export type Execution = Response & { acquireMs: number; queryMs: number; durationMs: number }
export type Store = (input: Request) => Promise<Execution>
export function failure(outcome: ToolOutcome, next?: string): Result {
  const error =
    outcome === 'verification_failed'
      ? 'Verification failed'
      : outcome === 'verification_incomplete'
        ? 'Verification incomplete'
        : undefined
  return { verified: false, outcome, ...(error ? { error } : {}), ...(next ? { next } : {}) }
}
const summaries = {
  damaged: 'Customer reported a damaged or defective item. Review replacement requirements.',
  requested: 'Customer requested a conversation with a support representative.',
  uncovered: 'Customer needs help beyond the available Aura policies.',
}

export async function perform(
  db: PoolClient,
  op: Operation,
  active: () => boolean,
): Promise<Response> {
  if (!active()) return { result: failure('interrupted') }
  if (op.kind === 'deny') return { result: op.result }
  const repo = repositories(db)
  if (op.kind === 'handoff') {
    const { reason, grant } = op
    const queryStarted = performance.now()
    const order = grant
      ? await repo.orders.verified(grant.pair.order_id, grant.pair.phone_digits)
      : null
    const identified = order && order.id === grant?.ref && order.version === grant.version
    return {
      result: { outcome: 'handoff_recorded', verified: !!identified, simulated: true },
      handoff: {
        reason,
        summary: summaries[reason],
        ...(identified ? { order: order.order_id, customer: order.customer_name } : {}),
      },
      ...(grant
        ? {
            verifiedOrderFound: !!order,
            verifiedOrderQueryMs: performance.now() - queryStarted,
          }
        : {}),
    }
  }
  const pair = op.kind === 'lookup' ? op.pair : op.grant.pair
  const queryStarted = performance.now()
  const order = await repo.orders.verified(pair.order_id, pair.phone_digits, op.kind === 'cancel')
  const verifiedOrderQueryMs = performance.now() - queryStarted
  if (!order || (op.kind === 'cancel' && op.grant.ref !== order.id))
    return {
      result: failure('verification_failed'),
      verifiedOrderFound: !!order,
      verifiedOrderQueryMs,
    }
  if (
    op.kind === 'lookup' &&
    op.previous &&
    (op.previous.ref !== order.id || op.previous.version !== order.version)
  )
    return {
      result: failure('verification_failed'),
      verifiedOrderFound: true,
      verifiedOrderQueryMs,
    }
  const base = { verified: true, status: order.status, order: order.order_id }
  const grant = { pair, ref: order.id, version: order.version }
  if (op.kind === 'lookup' && !op.cancel) {
    return {
      grant,
      verifiedOrderFound: true,
      verifiedOrderQueryMs,
      result: {
        ...base,
        outcome: 'lookup_success',
        total_paise: order.total_paise,
        items: order.items ?? [],
        payment: order.payment,
        note: order.delivery_note,
      },
    }
  }
  if (order.status !== 'Processing')
    return {
      verifiedOrderFound: true,
      verifiedOrderQueryMs,
      result: {
        ...base,
        outcome: order.status === 'Cancelled' ? 'already_cancelled' : 'cancellation_not_allowed',
      },
    }
  if (op.kind === 'lookup')
    return {
      grant,
      verifiedOrderFound: true,
      verifiedOrderQueryMs,
      result: { ...base, outcome: 'confirmation_required' },
    }
  if (order.version !== op.grant.version)
    return {
      result: failure('verification_incomplete', 'repeat_request'),
      verifiedOrderFound: true,
      verifiedOrderQueryMs,
    }
  if (!active())
    return {
      result: failure('interrupted'),
      verifiedOrderFound: true,
      verifiedOrderQueryMs,
    }
  const changed = await repo.orders.compareAndSet(pair.order_id, 'Processing', 'Cancelled')
  return changed
    ? {
        result: { ...base, status: 'Cancelled', outcome: 'cancelled' },
        verifiedOrderFound: true,
        verifiedOrderQueryMs,
      }
    : {
        result: failure('temporary_failure'),
        verifiedOrderFound: true,
        verifiedOrderQueryMs,
      }
}

export async function audit(db: PoolClient, request: Request, response: Response) {
  const { result, handoff } = response
  const failed = ![
    'lookup_success',
    'confirmation_required',
    'cancelled',
    'handoff_recorded',
    'already_cancelled',
  ].includes(result.outcome)
  const meta = toolMetadata({
    toolName: request.name,
    status: result.outcome === 'interrupted' ? 'cancelled' : failed ? 'failure' : 'success',
    durationMs: Math.round(performance.now() - request.started),
    args: request.args,
    result,
  })
  await db.query(
    `INSERT INTO tool_execution_logs
 (session_id,correlation_id,tool_name,sanitized_arguments,sanitized_result,status,duration_ms,outcome,error_category,handoff_reason,call_id,verified_order,order_status)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$13,$11,$12)`,
    [
      request.session,
      request.correlation,
      meta.toolName,
      meta.arguments,
      meta.result,
      meta.status,
      meta.durationMs,
      result.outcome,
      failed ? result.outcome : null,
      handoff?.reason ?? null,
      request.callId && result.verified ? (result.order ?? handoff?.order ?? null) : null,
      request.callId && result.verified ? (result.status ?? null) : null,
      request.callId ?? null,
    ],
  )
}

export function createStore(schema = 'aria', beforeQuery?: () => Promise<void>): Store {
  return async (request) => {
    let acquireMs = 0,
      queryMs = 0
    const response = await transaction(
      async (db) => {
        if (beforeQuery) await beforeQuery()
        const start = performance.now()
        const value = await perform(db, request.operation, request.active)
        queryMs = performance.now() - start
        await audit(db, request, value)
        // Interruption during the update or audit still permits rollback until COMMIT starts.
        if (
          !request.active() &&
          (value.result.outcome === 'cancelled' || value.result.outcome === 'handoff_recorded')
        )
          throw Error('Action interrupted')
        return value
      },
      undefined,
      false,
      (ms) => {
        acquireMs = ms
      },
      schema,
    )
    return { ...response, acquireMs, queryMs, durationMs: performance.now() - request.started }
  }
}
export const postgresStore = createStore()
