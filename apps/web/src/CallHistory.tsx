import { managerFetch } from './access'
import { useState, useEffect, useRef } from 'react'
import {
  RefreshCw,
  ChevronRight,
  ArrowLeft,
  Search,
  Phone,
  MessagesSquare,
  Wrench,
} from 'lucide-react'
import {
  listSchema,
  detailSchema,
  sentiments,
  outcomes,
  intents,
  languages,
  type Detail,
} from '@aria/shared'
const btn =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white px-3 text-sm font-medium hover:bg-stone-50 disabled:opacity-50'
const panel = 'rounded-2xl border border-stone-200 bg-white p-4 sm:p-6'
const input =
  'min-h-10 w-full min-w-0 rounded-lg border border-stone-300 bg-white px-2 text-sm font-normal'
const when = (date: string) =>
  new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
function time(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return (
    String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
  )
}
function badge(value: string) {
  return (
    <span
      className={
        'inline-flex rounded-full px-2.5 py-1 text-xs font-medium ' +
        (['Active', 'Resolved', 'Positive', 'Completed', 'success'].includes(value)
          ? 'bg-teal-50 text-teal-900'
          : ['Negative', 'Failed', 'failure', 'Error', 'Verification failed'].includes(value)
            ? 'bg-red-50 text-red-900'
            : 'bg-stone-100 text-stone-700')
      }
    >
      {value}
    </span>
  )
}
type List = ReturnType<typeof listSchema.parse>
export function CallHistory({ api, initial }: { api: string; initial?: string }) {
  const [id, select] = useState(initial)
  const [filters, apply] = useState('')
  const [page, go] = useState(1)
  const [tick, refresh] = useState(0)
  const [data, set] = useState<List | Detail | 'error' | 'missing'>()
  const heading = useRef<HTMLHeadingElement>(null)
  const url = api + '/api/calls' + (id ? '/' + id : '?page=' + page + '&' + filters)
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    set(undefined)
    const timer = setTimeout(() => controller.abort(), 12000)
    async function load() {
      try {
        const res = await managerFetch(url, { cache: 'no-store', signal: controller.signal })
        if (res.status === 404) {
          if (!disposed) set('missing')
          return
        }
        if (!res.ok) throw Error()
        const json = await res.json()
        if (!disposed) set((id ? detailSchema : listSchema).parse(json.data))
      } catch {
        if (!disposed) set('error')
      } finally {
        clearTimeout(timer)
      }
    }
    void load()
    return () => {
      disposed = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [url, id, tick])
  function open(value?: string) {
    select(value)
    heading.current?.focus()
  }
  return (
    <section className="mt-6 space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold" tabIndex={-1} ref={heading}>
          {id ? 'Call details' : 'Call History'}
        </h1>
        <div className="flex gap-2">
          {id && (
            <button className={btn} onClick={() => open()}>
              <ArrowLeft size={16} />
              All calls
            </button>
          )}
          <button className={btn} onClick={() => refresh((n) => n + 1)}>
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
      </div>
      <form
        hidden={!!id}
        className={panel}
        onReset={() => {
          go(1)
          apply('')
        }}
        onSubmit={(e) => {
          e.preventDefault()
          const params = new URLSearchParams()
          new FormData(e.currentTarget).forEach((v, k) => {
            if (v) params.set(k, String(v))
          })
          go(1)
          apply(params.toString())
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <label className="space-y-1 font-medium sm:col-span-2 lg:col-span-4">
            <span>Search</span>
            <input
              name="q"
              maxLength={80}
              className={input}
              placeholder="Call ID, intent or summary"
            />
          </label>
          <label className="min-w-0 space-y-1 font-medium lg:col-span-2">
            <span>Date (UTC)</span>
            <input className={input} type="date" name="date" />
          </label>
          {Object.entries({
            Intent: intents.options,
            Language: languages.options,
            Sentiment: sentiments.options,
            Outcome: outcomes.options,
          }).map(([label, options]) => (
            <label key={label} className="min-w-0 space-y-1 font-medium">
              <span>{label}</span>
              <select className={input} name={label.toLowerCase()}>
                <option value="">All</option>
                {options.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          ))}
          <div className="flex flex-wrap items-end justify-end gap-2 sm:col-span-2">
            <button type="reset" className={btn}>
              Clear
            </button>
            <button className="flex min-h-10 items-center gap-2 rounded-lg bg-teal-800 px-4 font-medium text-white">
              <Search size={16} />
              Apply filters
            </button>
          </div>
        </div>
      </form>
      {!data ? (
        <p role="status" className={panel}>
          Loading calls…
        </p>
      ) : typeof data === 'string' ? (
        <p role="alert" className={panel}>
          {data === 'missing'
            ? 'Record unavailable. If the call just ended, refresh shortly.'
            : 'Unable to load call history. Check the API and refresh.'}
        </p>
      ) : 'rows' in data ? (
        <>
          <div className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
            {data.rows.length === 0 && (
              <p className="p-8 text-center text-stone-600">
                {filters ? 'No matching calls.' : 'No calls recorded yet.'}
              </p>
            )}
            {data.rows.map((r) => (
              <button
                key={r.id}
                className="grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-xl p-4 text-left hover:bg-teal-50/50 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
                onClick={() => open(r.id)}
              >
                <span className="min-w-0">
                  <strong className="text-base">{r.intent}</strong>
                  <span className="mt-1 block">{when(r.start)}</span>
                  <span className="block break-all font-mono text-xs text-stone-500">{r.id}</span>
                </span>
                <span>
                  {badge(r.state)}
                  <span className="mt-1 block">
                    {time(r.duration)} · {r.language}
                  </span>
                </span>
                <span>
                  {badge(r.outcome)}
                  <span className="mt-1 block text-xs">Sentiment · {r.sentiment}</span>
                </span>
                <span>
                  {r.count} {r.count === 1 ? 'tool' : 'tools'}
                  <span className="mt-1 block text-xs">Analysis · {r.analysis}</span>
                </span>
                <ChevronRight size={18} aria-hidden className="hidden sm:block" />
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <button className={btn} disabled={page === 1} onClick={() => go(page - 1)}>
              Previous
            </button>
            Page {page}
            <button className={btn} disabled={!data.more} onClick={() => go(page + 1)}>
              Next
            </button>
          </div>
        </>
      ) : (
        <RecordPanel call={data} />
      )}
    </section>
  )
}
function RecordPanel({ call: c }: { call: Detail }) {
  const s = c.snapshot
  return (
    <>
      <section className={panel}>
        <div className="flex flex-wrap items-center gap-2">
          <Phone size={18} className="text-teal-800" />
          <h2 className="mr-auto text-xl font-semibold">{c.intent}</h2>
          {badge(c.state)}
          {badge(c.outcome)}
        </div>
        <p className="my-2 break-all font-mono text-xs text-stone-600">{c.id}</p>
        <p className="rounded-xl bg-teal-50 p-4 leading-relaxed text-teal-950">
          {c.summary ??
            (c.analysis === 'pending'
              ? 'Summary pending. Refresh after the call ends.'
              : 'Summary unavailable.')}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Object.entries({
            Started: when(c.start),
            Duration: time(c.duration),
            Language: c.language,
            Sentiment: c.sentiment,
            Verification: c.verified ? 'Verified' : 'Not verified',
            Order: c.order ?? '—',
            Handoff: c.simulated ? 'Simulated' : 'None',
            Termination: c.reason ?? 'In progress',
          }).map(([key, v]) => (
            <div key={key}>
              <dt className="text-xs text-stone-500">{key}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 border-t border-stone-200 pt-3 text-stone-600">
          At start · {s.voice} · {s.speed}× · {s.tone} · {s.language} · {s.responseLength} replies
          {s.customized ? ' · Custom guidance' : ''}
        </p>
      </section>
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={panel + ' min-w-0 space-y-4'}>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <MessagesSquare size={18} />
            Transcript
          </h2>
          <p className="text-xs text-stone-600">
            Times from call start. Generated speech may have been interrupted. Sensitive details are
            masked where detected.
          </p>
          {c.truncated && <p role="alert">Some transcript content is unavailable.</p>}
          {!c.lines.length && <p>No finalized speech yet.</p>}
          {c.lines.map((l) => (
            <div
              key={l.seq}
              className={
                'max-w-[94%] rounded-xl p-3 ' +
                (l.speaker === 'aria' ? 'ml-auto bg-teal-50' : 'bg-stone-100')
              }
            >
              <div className="mb-1 flex flex-wrap gap-2 text-xs">
                <strong>{l.speaker === 'aria' ? 'Aria' : 'Customer'}</strong>
                <time dateTime={l.at} title={when(l.at)}>
                  {time(Date.parse(l.at) - Date.parse(c.start))}
                </time>
                {l.interrupted && 'Interrupted'}
              </div>
              <p className="whitespace-pre-wrap break-words leading-relaxed">{l.text}</p>
            </div>
          ))}
        </section>
        <section className={panel + ' min-w-0 space-y-4'}>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Wrench size={18} />
            Tool timeline ({c.tools.length})
          </h2>
          {!c.tools.length && <p>No tools used.</p>}
          {c.tools.map((t) => (
            <article
              key={t.correlation}
              className="space-y-2 break-words border-t border-stone-200 pt-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{t.name}</strong>
                {badge(t.status)}
              </div>
              <p>
                {t.outcome.replaceAll('_', ' ')} {t.reason && '· ' + t.reason}{' '}
                {t.orderStatus && '· ' + t.orderStatus}
              </p>
              <p className="text-xs text-stone-600">
                {when(t.at)} · {t.duration} ms
              </p>
              <details className="text-xs">
                <summary className="cursor-pointer text-teal-800">Execution details</summary>
                <p>Order ID supplied · {String(t.args.hasOrderId)}</p>
                <p>Digits supplied · {String(t.args.hasPhoneDigits)}</p>
                <p>Verified · {String(t.verified)}</p>
                <p>Error · {t.error ?? 'None'}</p>
                <p className="break-all">Reference · {t.correlation}</p>
              </details>
            </article>
          ))}
        </section>
      </div>
    </>
  )
}
