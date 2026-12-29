import {
  action,
  detailSchema,
  historyQuery,
  line,
  listSchema,
  type LineRecord,
  type Reason,
  type Detail,
} from '@aria/shared'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import { transaction } from './db/pool.js'
import { localRouter } from './settings.js'
import { analyze, redact } from './analysis.js'

const fields = `c.id,c.session_id AS session,c.started_at AS start,c.ended_at AS "end",
 coalesce(c.duration_ms, greatest(0,extract(epoch FROM(now()-c.started_at))*1000))::float8 AS duration,
 CASE WHEN c.ended_at IS NULL THEN 'Active' WHEN c.status='failed' THEN 'Failed'
 WHEN c.termination IN ('disconnect','page_exit','shutdown','stale') THEN 'Disconnected' ELSE 'Completed' END AS state,
 c.termination AS reason,coalesce(c.language,'Unknown') AS language,
 coalesce(c.intent,'Unknown') AS intent,coalesce(c.sentiment,'Unknown') AS sentiment,
 coalesce(c.outcome,'Unknown') AS outcome,c.analysis,c.truncated,
 (SELECT count(*)::int FROM tool_execution_logs WHERE call_id=c.id) AS count`

async function timeline(db: PoolClient, id: string) {
  const { rows } = await db.query(
    `SELECT speaker,content AS text,sequence_no AS seq,created_at AS at,interrupted
 FROM transcripts WHERE call_id=$1 ORDER BY sequence_no`,
    [id],
  )
  const result = await db.query(
    `SELECT tool_name AS name,created_at AS at,duration_ms AS duration,
 status,outcome,correlation_id AS correlation,error_category AS error,handoff_reason AS reason,
 verified_order AS "order",order_status AS "orderStatus",sanitized_arguments AS args,(sanitized_result->>'verified')::boolean AS verified
 FROM tool_execution_logs WHERE call_id=$1 ORDER BY created_at,id`,
    [id],
  )
  return {
    lines: rows.map((r) => line.parse({ ...r, at: r.at.toISOString(), text: redact(r.text) })),
    tools: result.rows.map((r) => action.parse({ ...r, at: r.at.toISOString() })),
  }
}
export function historyStore(schema = 'aria') {
  const run = <T>(fn: (db: PoolClient) => Promise<T>) =>
    transaction(fn, undefined, false, undefined, schema)
  return {
    create: (id: string, session: string, start: Date, snapshot: Detail['snapshot']) =>
      run(async (db) => {
        await db.query(
          `INSERT INTO call_records(id,session_id,started_at,status,voice_snapshot,analysis)
 VALUES($1,$2,$3,'listening',$4,'pending')`,
          [id, session, start, snapshot],
        )
      }),
    append: (id: string, lines: LineRecord[]) =>
      run(async (db) => {
        await db.query(
          `INSERT INTO transcripts(call_id,speaker,content,sequence_no,created_at,interrupted)
 SELECT $1,speaker,text,seq,at,interrupted FROM jsonb_to_recordset($2::jsonb)
 AS t(speaker text,text text,seq integer,at timestamptz,interrupted boolean)
 ON CONFLICT(call_id,sequence_no) DO NOTHING`,
          [id, JSON.stringify(lines.map((l) => ({ ...l, text: redact(l.text) })))],
        )
      }),
    finish: (id: string, reason: Reason, end: Date, truncated: boolean) =>
      run(async (db) => {
        const found = await db.query(
          `UPDATE call_records SET ended_at=greatest(started_at,$2),termination=$3,
 status=CASE WHEN $3 IN ('provider','error') THEN 'failed' ELSE 'ended' END,truncated=$4
 WHERE id=$1 AND ended_at IS NULL`,
          [id, end, reason, truncated],
        )
        return found.rowCount === 1
      }),
    process: async (id: string) => {
      try {
        return await run(async (db) => {
          const { rows } = await db.query(
            "SELECT termination FROM call_records WHERE id=$1 AND analysis='pending' AND ended_at IS NOT NULL FOR UPDATE",
            [id],
          )
          if (!rows.length) return false
          const { lines, tools } = await timeline(db, id)
          const result = analyze(lines, tools, rows[0].termination)
          await db.query(
            `UPDATE call_records SET analysis='completed',intent=$2,language=nullif($3,'Unknown'),sentiment=$4,outcome=$5,summary=$6 WHERE id=$1`,
            [id, result.intent, result.language, result.sentiment, result.outcome, result.summary],
          )
          return true
        })
      } catch {
        await run(async (db) => {
          await db.query(
            "UPDATE call_records SET analysis='failed' WHERE id=$1 AND analysis='pending' AND ended_at IS NOT NULL",
            [id],
          )
        })
        return false
      }
    },
    recover: () =>
      run(async (db) => {
        await db.query(`UPDATE call_records c SET ended_at=greatest(started_at,(SELECT max(created_at) FROM transcripts WHERE call_id=c.id),
 (SELECT max(created_at) FROM tool_execution_logs WHERE call_id=c.id)),status='ended',termination='stale',truncated=true
 WHERE session_id IS NOT NULL AND ended_at IS NULL AND started_at < now()-interval '61 minutes'`)
        const { rows } = await db.query(
          "SELECT id FROM call_records WHERE analysis='pending' AND ended_at IS NOT NULL ORDER BY started_at LIMIT 10",
        )
        return rows.map((r) => String(r.id))
      }),
    list: (input: z.output<typeof historyQuery>) =>
      run(async (db) => {
        const { q, date, sentiment, outcome, intent, language, page, size } = input
        const { rows } = await db.query(
          `SELECT ${fields} FROM call_records c WHERE session_id IS NOT NULL
 AND ($1::date IS NULL OR (started_at >= $1::date::timestamp AT TIME ZONE 'UTC' AND started_at < ($1::date+1)::timestamp AT TIME ZONE 'UTC'))
 AND ($2::text IS NULL OR coalesce(sentiment,'Unknown')=$2)
 AND ($3::text IS NULL OR coalesce(outcome,'Unknown')=$3)
 AND ($4::text IS NULL OR coalesce(intent,'Unknown')=$4)
 AND ($5::text IS NULL OR coalesce(language,'Unknown')=$5)
 AND ($6::text IS NULL OR strpos(lower(concat_ws(' ',id::text,summary,intent)),lower($6))>0)
 ORDER BY started_at DESC,id DESC LIMIT $7 OFFSET $8`,
          [date, sentiment, outcome, intent, language, q, size + 1, (page - 1) * size],
        )
        return listSchema.parse({
          more: rows.length > size,
          rows: rows.slice(0, size).map((r) => ({
            ...r,
            start: r.start.toISOString(),
            end: r.end?.toISOString() ?? null,
          })),
        })
      }),
    detail: (id: string) =>
      run(async (db) => {
        await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        const {
          rows: [r],
        } = await db.query(
          `SELECT ${fields},summary,voice_snapshot AS snapshot FROM call_records c WHERE id=$1 AND session_id IS NOT NULL`,
          [id],
        )
        if (!r) return null
        const { lines, tools } = await timeline(db, id)
        const last = tools.filter((t) => t.name !== 'transfer_to_human').at(-1)
        return detailSchema.parse({
          ...r,
          start: r.start.toISOString(),
          end: r.end?.toISOString() ?? null,
          lines,
          tools,
          verified: last?.verified ?? false,
          order: last?.verified ? last.order : null,
          simulated: tools.some((t) => t.outcome === 'handoff_recorded'),
        })
      }),
  }
}
export type HistoryStore = ReturnType<typeof historyStore>
export function historyRoutes(origin: string, store: HistoryStore) {
  const router = localRouter(origin)
  router.get(['/', '/:id'], async (req, res) => {
    const id = req.params.id
    const query = historyQuery.safeParse(req.query)
    if (
      !query.success ||
      (id && (!z.uuid().safeParse(id).success || Object.keys(req.query).length))
    ) {
      res
        .status(400)
        .json({ ok: false, error: { code: 'INVALID_QUERY', message: 'Invalid call or filter.' } })
      return
    }
    try {
      const data = id ? await store.detail(z.uuid().parse(id)) : await store.list(query.data)
      if (!data) {
        res
          .status(404)
          .json({ ok: false, error: { code: 'NOT_FOUND', message: 'Call unavailable.' } })
        return
      }
      res.json({ ok: true, data })
    } catch {
      res
        .status(503)
        .json({ ok: false, error: { code: 'UNAVAILABLE', message: 'Call history unavailable.' } })
    }
  })
  return router
}
