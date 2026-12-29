import { CallHistory } from './CallHistory'
import { VoiceAgent } from './voice/VoiceAgent'
import { useEffect, useState } from 'react'
import { AudioLines, ChartNoAxesCombined, History, Mic, RefreshCw } from 'lucide-react'
import { healthSchema } from '@aria/shared'

const pages = [
  {
    title: 'Voice Agent',
    icon: Mic,
    description: '',
  },
  { title: 'Call History', icon: History, description: '' },
  {
    title: 'Analytics',
    icon: ChartNoAxesCombined,
    description: 'Call analytics are not available yet.',
  },
]
const api = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:4000').replace(/\/$/, '')
const labels = { loading: 'Checking API…', connected: 'API connected', error: 'API unavailable' }
function Connection() {
  const [state, setState] = useState<keyof typeof labels>('loading')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    const timer = setTimeout(() => controller.abort(), 5000)
    async function check() {
      try {
        const result = await fetch(api + '/api/health', {
          signal: controller.signal,
          cache: 'no-store',
        })
        if (!result.ok) throw Error('Health check failed')
        healthSchema.parse(await result.json())
        if (!disposed) setState('connected')
      } catch {
        if (!disposed) setState('error')
      } finally {
        clearTimeout(timer)
      }
    }
    void check()
    return () => {
      disposed = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [attempt])
  return (
    <div className="flex items-center gap-3 text-sm">
      <span role="status" className="flex items-center gap-2">
        <span
          className={
            'size-2 rounded-full ' +
            { loading: 'bg-amber-500', connected: 'bg-emerald-600', error: 'bg-red-600' }[state]
          }
        />
        {labels[state]}
      </span>
      {state !== 'loading' && (
        <button
          className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-teal-800 hover:bg-teal-50"
          aria-label={state === 'error' ? 'Retry connection' : 'Refresh connection'}
          onClick={() => {
            setState('loading')
            setAttempt((n) => n + 1)
          }}
        >
          <RefreshCw size={16} aria-hidden />
          {state === 'error' ? 'Retry' : null}
        </button>
      )}
    </div>
  )
}
export function App() {
  const [record, select] = useState<string>()
  const [page, setPage] = useState(pages[0]!)
  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-5">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-teal-800 p-2 text-white">
              <AudioLines aria-hidden size={25} />
            </span>
            <span className="text-2xl font-semibold tracking-tight">Aria</span>
            <span className="hidden border-l border-stone-300 pl-3 text-sm text-stone-600 sm:inline">
              Aura Skincare
            </span>
          </div>
          <Connection />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 py-5 sm:py-7">
        <nav
          aria-label="Workspace"
          className="flex flex-wrap gap-1 border-b border-stone-300 sm:gap-5"
        >
          {pages.map((item) => (
            <button
              key={item.title}
              aria-current={page === item ? 'page' : undefined}
              onClick={() => {
                select(undefined)
                setPage(item)
              }}
              className="flex items-center gap-2 border-b-2 border-transparent px-1 py-3 text-sm font-medium text-stone-600 hover:text-teal-800 aria-[current=page]:border-teal-700 aria-[current=page]:text-teal-800 sm:px-3"
            >
              <item.icon size={17} className="hidden sm:block" aria-hidden />
              {item.title}
            </button>
          ))}
        </nav>
        {page === pages[0] ? (
          <VoiceAgent
            api={api}
            openRecord={(id) => {
              select(id)
              setPage(pages[1]!)
            }}
          />
        ) : page === pages[1] ? (
          <CallHistory api={api} initial={record} />
        ) : (
          <section
            aria-labelledby="title"
            className="mt-7 rounded-2xl border border-stone-200 bg-white px-6 py-16 text-center sm:py-24"
          >
            <div className="mx-auto mb-5 grid size-16 place-items-center rounded-full bg-teal-50 text-teal-800">
              <page.icon size={30} aria-hidden />
            </div>
            <h1 id="title" className="text-3xl font-semibold tracking-tight">
              {page.title}
            </h1>
            <p className="mt-3 text-stone-600">{page.description}</p>
          </section>
        )}
      </main>
    </>
  )
}
