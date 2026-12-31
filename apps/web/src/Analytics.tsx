import { managerFetch } from './access'
import { useEffect, useState } from 'react'
import { Activity, Clock3, Headphones, Phone, RefreshCw, CheckCircle2 } from 'lucide-react'
import { periods, analyticsSchema, type AnalyticsData, type RangeKey } from '@aria/shared'

const panel = 'min-w-0 rounded-2xl border border-stone-200 bg-white p-5'
const hint = 'text-xs text-stone-600'
const pct = (n: number | null) => (n === null ? '—' : n + '%')
function Breakdown({
  title,
  counts,
  total,
}: {
  title: string
  counts: Record<string, number>
  total: number
}) {
  const items = Object.entries(counts).sort((a, b) => b[1] - a[1])
  return (
    <section className={panel}>
      <h2 className="mb-4 text-base font-semibold">{title}</h2>
      {items.length === 0 && <p className={hint}>No matching calls</p>}
      {items.map(([label, n]) => (
        <div key={label} className="mt-3">
          <div className="mb-1 flex justify-between gap-2">
            <span>{label}</span>
            <span className="tabular-nums">
              {n} · {Math.round((n * 100) / total)}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-stone-100">
            <div
              className={
                'h-full rounded-full ' +
                (label === 'Negative'
                  ? 'bg-rose-500'
                  : label === 'Unknown'
                    ? 'bg-stone-400'
                    : 'bg-teal-700')
              }
              style={{ width: (n * 100) / total + '%' }}
            />
          </div>
        </div>
      ))}
    </section>
  )
}
function Report({ data: d }: { data: AnalyticsData }) {
  const follow = Object.values(d.followUp).reduce((n, v) => n + v, 0)
  const metrics = [
    {
      label: 'Total calls',
      value: d.total,
      icon: Phone,
      note: d.ended + ' ended · ' + (d.total - d.ended) + ' active',
    },
    {
      label: 'Resolution rate',
      value: pct(d.resolutionRate),
      icon: CheckCircle2,
      note: d.resolved + ' resolved / ' + d.known + ' known outcomes',
    },
    {
      label: 'Average duration',
      value: d.averageMs === null ? '—' : (d.averageMs / 1000).toFixed(1) + ' s',
      icon: Clock3,
      note: 'Across ' + d.ended + ' ended calls',
    },
    {
      label: 'Escalation rate',
      value: pct(d.escalationRate),
      icon: Headphones,
      note: d.escalated + ' simulated / ' + d.ended + ' ended calls',
    },
  ]
  const max = d.daily.reduce((n, v) => Math.max(n, v.calls), 1)
  const t = d.tools
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map(({ label, value, icon: Icon, note }) => (
          <section key={label} className={panel}>
            <h2 className="flex items-center justify-between font-medium">
              {label}
              <Icon size={17} className="text-teal-700" aria-hidden />
            </h2>
            <p className="my-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
            <p className={hint}>{note}</p>
          </section>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className={panel}>
          <h2 className="font-semibold text-base">Daily call volume</h2>
          <p className={hint}>
            UTC · {d.daily[0]?.day} to {d.daily.at(-1)?.day}
          </p>
          <div
            tabIndex={0}
            role="region"
            aria-label="Calls per UTC day"
            className="mt-4 flex gap-1 overflow-x-auto sm:gap-2 pb-2"
          >
            {d.daily.map(({ day, calls }) => (
              <div
                className="min-w-8 flex-1 text-center text-[10px] sm:min-w-10 sm:text-xs"
                key={day}
                title={day + ' · ' + calls + ' calls'}
              >
                <div className="flex h-32 flex-col items-center justify-end gap-1 border-b border-stone-200">
                  <strong>{calls}</strong>
                  <div
                    className="w-2/3 max-w-12 rounded-t bg-teal-700"
                    style={{ height: (100 * calls) / max + 'px' }}
                  />
                </div>
                <time dateTime={day} className="mt-2 block text-stone-600">
                  <span className="sr-only">{day.slice(0, 5)}</span>
                  {day.slice(5)}
                </time>
              </div>
            ))}
          </div>
        </section>
        <section className={panel}>
          <h2 className="text-base font-semibold">Tool executions</h2>
          <p className={'mt-1 ' + hint}>
            {t.success + t.failure} finished · interruptions excluded
          </p>
          {(
            [
              ['Success', t.success, t.successRate],
              ['Failure', t.failure, t.failureRate],
            ] as const
          ).map(([label, n, rate]) => (
            <div
              key={label}
              className="mt-5 flex items-center justify-between border-t border-stone-200 pt-3"
            >
              <span>
                {label} · {n}
              </span>
              <strong className="text-xl">{pct(rate)}</strong>
            </div>
          ))}
        </section>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Breakdown title="Most common intents" counts={d.intents} total={d.total} />
        <Breakdown title="Customer sentiment" counts={d.sentiments} total={d.total} />
        <Breakdown title="Languages" counts={d.languages} total={d.total} />
        <Breakdown title={'For follow-up · ' + follow} counts={d.followUp} total={d.total} />
      </div>
      <p className={hint}>
        Dates use UTC call starts. Breakdown percentages use all calls. Language, sentiment and
        intent are estimates. Only Resolved counts toward resolution. Cancelled is a separate known
        outcome. A dash means no eligible records.
      </p>
    </>
  )
}
export function Analytics({ api }: { api: string }) {
  const [range, choose] = useState<RangeKey>('7d')
  const [attempt, retry] = useState(0)
  const [data, set] = useState<AnalyticsData | 'error'>()
  useEffect(() => {
    let disposed = false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    set(undefined)
    async function load() {
      try {
        const res = await managerFetch(api + '/api/analytics?range=' + range, {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!res.ok) throw Error()
        const result = analyticsSchema.parse((await res.json()).data)
        if (!disposed) set(result)
      } catch {
        if (!disposed) set('error')
      } finally {
        clearTimeout(timer)
      }
    }
    void load()
    return () => {
      disposed = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [range, attempt, api])
  return (
    <section className="mt-6 min-w-0 space-y-4 overflow-x-clip text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Analytics</h1>
        <div className="flex flex-wrap gap-2">
          <select
            className="min-h-10 rounded-lg border border-stone-300 bg-white px-3"
            aria-label="Date range"
            value={range}
            onChange={(e) => choose(e.target.value as RangeKey)}
          >
            {Object.entries(periods).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <button
            className="flex min-h-10 items-center gap-2 rounded-lg border border-stone-300 bg-white px-3"
            onClick={() => retry((n) => n + 1)}
          >
            <RefreshCw size={16} aria-hidden />
            Refresh
          </button>
        </div>
      </div>
      {!data ? (
        <p role="status" className={panel}>
          Loading analytics…
        </p>
      ) : data === 'error' ? (
        <p role="alert" className={panel}>
          Unable to load analytics. Check the API and refresh.
        </p>
      ) : data.total === 0 ? (
        <div className={panel + ' py-14 text-center'}>
          <Activity className="mx-auto mb-3 text-teal-700" aria-hidden />
          <h2 className="text-lg font-semibold">No calls in this period</h2>
          <p className="mt-1 text-stone-600">Choose another date range or refresh after a call.</p>
        </div>
      ) : (
        <Report data={data} />
      )}
    </section>
  )
}
