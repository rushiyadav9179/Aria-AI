import { analyticsQuery, analyticsSchema, type RangeKey } from '@aria/shared'
import { transaction } from './db/pool.js'
import { localRouter } from './settings.js'

const windows = { today: 1, '7d': 7, '30d': 30, all: null }
export function percentage(part: number, total: number) {
  return total ? Math.round((1000 * part) / total) / 10 : null
}

// Keep the call and tool aggregates separate so multiple executions cannot multiply a call.
const sql = `WITH calls AS (
 SELECT id,ended_at,duration_ms,(started_at AT TIME ZONE 'UTC')::date AS day,
 coalesce(intent,'Unknown') AS intent,coalesce(sentiment,'Unknown') AS sentiment,
 coalesce(language,'Unknown') AS language,outcome
 FROM call_records WHERE session_id IS NOT NULL AND started_at<=now()
 AND ($1::int IS NULL OR started_at>=((now() AT TIME ZONE 'UTC')::date-($1::int-1))::timestamp AT TIME ZONE 'UTC')
), days AS (
 SELECT day,count(*) AS calls FROM calls GROUP BY day
), tools AS (
 SELECT count(*) FILTER(WHERE t.status='success')::int AS success,
 count(*) FILTER(WHERE t.status='failure')::int AS failure,
 count(DISTINCT c.id) FILTER(WHERE c.ended_at IS NOT NULL AND t.tool_name='transfer_to_human'
 AND t.status='success' AND t.outcome='handoff_recorded')::int AS escalated
 FROM tool_execution_logs t JOIN calls c ON c.id=t.call_id
), totals AS (
 SELECT count(*)::int AS total,count(ended_at)::int AS ended,
 count(ended_at) FILTER(WHERE outcome<>'Unknown')::int AS known,
 count(ended_at) FILTER(WHERE outcome='Resolved')::int AS resolved,
 round(avg(duration_ms))::float8 AS "averageMs" FROM calls
)
SELECT totals.*,tools.*,
 (SELECT jsonb_object_agg(intent,n) FROM (SELECT intent,count(*) n FROM calls GROUP BY intent) x) AS intents,
 (SELECT jsonb_object_agg(sentiment,n) FROM (SELECT sentiment,count(*) n FROM calls GROUP BY sentiment) x) AS sentiments,
 (SELECT jsonb_object_agg(language,n) FROM (SELECT language,count(*) n FROM calls GROUP BY language) x) AS languages,
 (SELECT jsonb_object_agg(outcome,n) FROM (SELECT outcome,count(*) n FROM calls WHERE ended_at IS NOT NULL
 AND outcome IN ('Escalated','Error','Unresolved','Verification failed') GROUP BY outcome) x) AS "followUp",
 (SELECT jsonb_agg(jsonb_build_object('day',d::date,'calls',coalesce(days.calls,0)) ORDER BY d)
 FROM generate_series(coalesce((now() AT TIME ZONE 'UTC')::date-($1::int-1),(SELECT min(day) FROM days))::timestamp,
 (now() AT TIME ZONE 'UTC')::date::timestamp,interval '1 day') d LEFT JOIN days ON days.day=d::date) AS daily
 FROM totals CROSS JOIN tools`

export function analyticsStore(schema = 'aria') {
  return (range: RangeKey) =>
    transaction(
      async (db) => {
        const {
          rows: [r],
        } = await db.query(sql, [windows[range]])
        const { success, failure } = r
        return analyticsSchema.parse({
          ...r,
          intents: r.intents ?? {},
          sentiments: r.sentiments ?? {},
          languages: r.languages ?? {},
          followUp: r.followUp ?? {},
          daily: r.daily ?? [],
          resolutionRate: percentage(r.resolved, r.known),
          escalationRate: percentage(r.escalated, r.ended),
          tools: {
            success,
            failure,
            successRate: percentage(success, success + failure),
            failureRate: percentage(failure, success + failure),
          },
        })
      },
      undefined,
      false,
      undefined,
      schema,
    )
}
export function analyticsRoutes(origin: string, read: ReturnType<typeof analyticsStore>) {
  const router = localRouter(origin)
  router.get('/', async (req, res) => {
    const parsed = analyticsQuery.safeParse(req.query)
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: { code: 'INVALID_QUERY', message: 'Choose a supported date range.' },
      })
      return
    }
    try {
      res.json({ ok: true, data: await read(parsed.data.range) })
    } catch {
      res
        .status(503)
        .json({ ok: false, error: { code: 'UNAVAILABLE', message: 'Analytics unavailable.' } })
    }
  })
  return router
}
