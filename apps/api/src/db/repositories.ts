import {
  callSchema,
  languageSchema,
  metricsSchema,
  savedVoice,
  type VoiceSettings,
  type SupportedLanguage,
  type CallStatus,
  type Metrics,
} from '@aria/shared'
import type { PoolClient } from 'pg'
import { z } from 'zod'

const customerId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const orderId = z.string().regex(/^ORD-[0-9]{3,12}$/)
const digits = z.string().regex(/^[0-9]{4}$/)
const status = z.enum(['Processing', 'Out for Delivery', 'Shipped', 'Delivered', 'Cancelled'])
const uuid = z.uuid()
const revisionSql = '(extract(epoch from updated_at)*1000000)::bigint::text'
const columns = `voice,speed::float8 AS speed,tone,language,
CASE WHEN response_length='detailed' THEN 'detailed' ELSE 'short' END AS "responseLength",
custom_instructions AS "customInstructions", ${revisionSql} AS revision`
const updateSchema = z.strictObject({
  status: callSchema,
  language: languageSchema.optional(),
  sentiment: z.string().trim().min(1).max(40).optional(),
  summary: z.string().max(4000).optional(),
  outcome: z.string().max(240).optional(),
  metrics: metricsSchema.optional(),
})
const transcriptSchema = z.strictObject({
  speaker: z.enum(['customer', 'aria']),
  sequence: z.int().nonnegative().max(2147483647),
  content: z.string().trim().min(1).max(16000),
})
const executionSchema = z.strictObject({
  toolName: z.enum(['get_order_details', 'cancel_order', 'transfer_to_human', 'unknown']),
  status: z.enum(['success', 'failure', 'cancelled']),
  durationMs: z.int().nonnegative().max(2147483647),
  args: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()),
})

export type OrderStatus = z.infer<typeof status>

export type Customer = { id: string; name: string; created_at: Date }
export type Product = {
  id: string
  name: string
  description: string
  price_paise: number
  created_at: Date
}
export type Order = {
  id: string
  order_id: string
  customer_id: string
  status: OrderStatus
  total_paise: number
  payment: string | null
  delivery_note: string | null
  ordered_at: Date | null
  cancelled_at: Date | null
  updated_at: Date
  created_at: Date
}
export type Item = {
  order_ref: string
  product_id: string
  quantity: number
  unit_price_paise: number
}
export type CallRecord = {
  id: string
  started_at: Date
  ended_at: Date | null
  duration_ms: string | null
  status: CallStatus
  language: SupportedLanguage | null
  sentiment: string | null
  summary: string | null
  outcome: string | null
  latency_metrics: Metrics | null
}

// Never store raw tool inputs or output strings. This allowlist also discards nested fields.
export function toolMetadata(input: z.input<typeof executionSchema>) {
  const { toolName, status, durationMs, args, result } = executionSchema.parse(input)
  return {
    toolName,
    status,
    durationMs,
    arguments: {
      hasOrderId: typeof args.order_id === 'string',
      hasPhoneDigits: typeof args.phone_digits === 'string',
    },
    result: { verified: result.verified === true },
  }
}

// Bind all repositories to the caller's transaction and its private search path.
export function repositories(db: Pick<PoolClient, 'query'>) {
  return {
    customers: {
      async get(id: string) {
        return (
          await db.query<Customer>('SELECT id,name,created_at FROM customers WHERE id=$1', [
            customerId.parse(id),
          ])
        ).rows[0]
      },
      async verify(id: string, last4: string) {
        const result = await db.query('SELECT 1 FROM customers WHERE id=$1 AND phone_last4=$2', [
          customerId.parse(id),
          digits.parse(last4),
        ])
        return result.rowCount === 1
      },
    },
    products: {
      async get(id: string) {
        return (
          await db.query<Product>('SELECT * FROM products WHERE id=$1', [customerId.parse(id)])
        ).rows[0]
      },
      async list() {
        return (await db.query<Product>('SELECT * FROM products ORDER BY id')).rows
      },
    },
    orders: {
      async get(id: string) {
        return (
          await db.query<Order>('SELECT * FROM orders WHERE order_id=$1', [orderId.parse(id)])
        ).rows[0]
      },
      async verified(id: string, last4: string, lock = false) {
        if (!orderId.safeParse(id).success || !digits.safeParse(last4).success) return null
        const { rows } = await db.query<
          Order & {
            version: string
            customer_name: string
            items: { name: string; quantity: number; price_paise: number }[]
          }
        >(
          `SELECT o.*,o.xmin::text as version,c.name customer_name,(SELECT jsonb_agg(jsonb_build_object('name',p.name,'quantity',i.quantity,'price_paise',i.unit_price_paise) ORDER BY p.id) FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.order_ref=o.id) items FROM orders o JOIN customers c ON c.id=o.customer_id
          WHERE o.order_id=$1 AND c.phone_last4=$2 ${lock ? 'FOR UPDATE OF o FOR SHARE OF c' : ''}`,
          [id, last4],
        )
        return rows[0] ?? null
      },
      // Compare and set under a single row lock. This primitive makes no eligibility decision.
      async compareAndSet(id: string, expected: OrderStatus, next: OrderStatus) {
        const result = await db.query<Order>(
          `UPDATE orders SET status=$3,
          cancelled_at=CASE WHEN $3='Cancelled' THEN clock_timestamp() ELSE NULL END,
          updated_at=clock_timestamp()
          WHERE order_id=$1 AND status=$2 AND status<>'Cancelled' AND status<>$3 AND ($3<>'Cancelled' OR status='Processing') RETURNING *`,
          [orderId.parse(id), status.parse(expected), status.parse(next)],
        )
        return result.rows[0] ?? null
      },
    },
    orderItems: {
      async list(id: string) {
        return (
          await db.query<Item>(
            `SELECT i.* FROM order_items i JOIN orders o ON i.order_ref=o.id
        WHERE o.order_id=$1 ORDER BY i.product_id`,
            [orderId.parse(id)],
          )
        ).rows
      },
    },
    voiceSettings: {
      async get() {
        const { rows } = await db.query(`SELECT ${columns} FROM voice_settings WHERE singleton`)
        return rows[0] ? savedVoice.parse(rows[0]) : null
      },
      async update(revision: string, patch: Partial<VoiceSettings>) {
        const { rows } = await db.query(
          `UPDATE voice_settings SET
 voice=coalesce($1,voice),speed=coalesce($2,speed),tone=coalesce($3,tone),language=coalesce($4,language),
 response_length=coalesce($5,response_length),custom_instructions=coalesce($6,custom_instructions),
 updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
 WHERE singleton AND ${revisionSql}=$7 RETURNING ${columns}`,
          [
            patch.voice,
            patch.speed,
            patch.tone,
            patch.language,
            patch.responseLength === 'short' ? 'brief' : patch.responseLength,
            patch.customInstructions,
            revision,
          ],
        )
        return rows[0] ? savedVoice.parse(rows[0]) : null
      },
    },
    calls: {
      async create(language?: SupportedLanguage) {
        return (
          await db.query<CallRecord>(
            `INSERT INTO call_records(status,language) VALUES('idle',$1) RETURNING *`,
            [languageSchema.optional().parse(language) ?? null],
          )
        ).rows[0]!
      },
      async update(id: string, input: z.input<typeof updateSchema>) {
        const v = updateSchema.parse(input)
        return (
          (
            await db.query<CallRecord>(
              `UPDATE call_records SET status=$2,
        ended_at=CASE WHEN $2 IN ('ended','failed') THEN clock_timestamp() END,
        language=coalesce($3,language),sentiment=coalesce($4,sentiment),summary=coalesce($5,summary),
        outcome=coalesce($6,outcome),latency_metrics=coalesce($7::jsonb,latency_metrics)
        WHERE id=$1 AND ended_at IS NULL RETURNING *`,
              [uuid.parse(id), v.status, v.language, v.sentiment, v.summary, v.outcome, v.metrics],
            )
          ).rows[0] ?? null
        )
      },
    },
    transcripts: {
      async insert(call: string, input: z.input<typeof transcriptSchema>) {
        const v = transcriptSchema.parse(input)
        return (
          await db.query<{ id: string }>(
            `INSERT INTO transcripts(call_id,speaker,content,sequence_no)
        VALUES($1,$2,$3,$4) RETURNING id`,
            [uuid.parse(call), v.speaker, v.content, v.sequence],
          )
        ).rows[0]!.id
      },
    },
    logs: {
      async insert(call: string, input: z.input<typeof executionSchema>) {
        const v = toolMetadata(input)
        return (
          await db.query<{ id: string }>(
            `INSERT INTO tool_execution_logs(call_id,tool_name,sanitized_arguments,sanitized_result,status,duration_ms)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
            [uuid.parse(call), v.toolName, v.arguments, v.result, v.status, v.durationMs],
          )
        ).rows[0]!.id
      },
    },
  }
}
