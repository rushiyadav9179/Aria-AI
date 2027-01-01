import { Access, DemoReset } from './ManagerAccess'
import { managerCode, setManagerCode } from './access'
import { ManagerPanel } from './voice/ManagerPanel'
import { useVoice } from './voice/useVoice'
import { ArrowUpRight, ArrowLeft, SlidersHorizontal, PhoneOff, MicOff, Mic } from 'lucide-react'
import type { MouseEvent } from 'react'
import { Analytics } from './Analytics'
import { CallHistory } from './CallHistory'
import { VoiceAgent } from './voice/VoiceAgent'
import { useEffect, useState } from 'react'
import { ChartNoAxesCombined, History, RefreshCw } from 'lucide-react'
import { healthSchema } from '@aria/shared'

const pages = [
  { path: '/manager', title: 'Voice settings', icon: SlidersHorizontal },
  { path: '/manager/history', title: 'Call History', icon: History },
  { path: '/manager/analytics', title: 'Analytics', icon: ChartNoAxesCombined },
] as const
function locationState() {
  const page = pages.find((p) => p.path === window.location.pathname.replace(/\/$/, ''))
  return { page, record: window.history.state?.record as string | undefined }
}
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
  const [{ page, record }, setLocation] = useState(locationState)
  const [unlocked, unlock] = useState(() => !!managerCode())
  const manager = useVoice(api, unlocked)
  const v = manager.view
  const busy = v.connection === 'connecting' || v.connection === 'connected'
  useEffect(() => {
    const pop = () => setLocation(locationState())
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  useEffect(() => {
    document.title = (page?.title ?? 'Talk to Aria') + ' · Aura Skincare'
    document.getElementById('content')?.focus({ preventScroll: true })
    document.documentElement.scrollTop = 0
  }, [page, record])
  function navigate(path: string, id?: string) {
    window.history.pushState({ record: id }, '', path)
    setLocation(locationState())
  }
  function follow(e: MouseEvent<HTMLAnchorElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    navigate(e.currentTarget.pathname)
  }
  return (
    <>
      <header className="mast">
        <div className="wrap">
          <a href="/" onClick={follow} className="wordmark" aria-label="Aura Skincare home">
            <svg
              width="39"
              height="42"
              viewBox="0 0 40 44"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              aria-hidden="true"
            >
              <path d="M20 40C5 27 14 12 20 4c7 10 14 24 0 36Zm0 0C8 38 3 29 2 16c12 4 18 12 18 24Zm0 0c12-2 17-11 18-24-12 4-18 12-18 24Zm0-22v22" />
            </svg>
            <span>
              Aura<small>Skincare</small>
            </span>
          </a>
          <div className="flex items-center gap-5">
            <div className="health">
              <Connection />
            </div>
            <a className="switch" href={page ? '/' : '/manager'} onClick={follow}>
              {page ? (
                <>
                  <ArrowLeft size={16} />
                  Customer portal
                </>
              ) : (
                <>
                  Manager portal
                  <ArrowUpRight size={16} />
                </>
              )}
            </a>
          </div>
        </div>
      </header>
      <main className={'wrap ' + (page ? 'management' : 'customer')} id="content" tabIndex={-1}>
        {!page ? (
          <VoiceAgent
            reset={<DemoReset api={api} busy={busy} needsCode={!unlocked} />}
            manager={manager}
            busy={busy}
            openManager={follow}
            openRecord={(id) => navigate('/manager/history', id)}
          />
        ) : (
          <>
            <aside>
              <h2>Manager portal</h2>
              <nav aria-label="Manager navigation">
                {pages.map(({ path, title, icon: Icon }) => (
                  <a
                    key={path}
                    href={path}
                    onClick={follow}
                    aria-current={page.path === path ? 'page' : undefined}
                  >
                    <Icon size={18} aria-hidden />
                    {title}
                  </a>
                ))}
              </nav>
              <p className="mt-6 hidden text-xs leading-5 text-stone-600 lg:block">
                Local demo · Settings and records are shared.
              </p>
              {unlocked && (
                <button
                  className="mt-4 text-sm underline disabled:opacity-50"
                  disabled={busy}
                  title={busy ? 'End the call before locking' : undefined}
                  onClick={() => {
                    setManagerCode()
                    window.location.reload()
                  }}
                >
                  Lock manager
                </button>
              )}
            </aside>
            <div className="min-w-0">
              {busy && (
                <div className="ongoing">
                  <span className="mr-auto flex items-center gap-2 capitalize" aria-live="polite">
                    <i />
                    {v.preview
                      ? 'Voice preview'
                      : v.connection === 'connecting'
                        ? 'Connecting'
                        : v.call}
                  </span>
                  {!v.preview && (
                    <button
                      aria-label={v.muted ? 'Unmute' : 'Mute'}
                      disabled={v.connection !== 'connected'}
                      onClick={manager.mute}
                    >
                      {v.muted ? <MicOff size={17} /> : <Mic size={17} />}
                    </button>
                  )}
                  <button className="text-red-800" onClick={manager.end}>
                    <PhoneOff size={16} />
                    {v.preview ? 'Stop preview' : 'End Call'}
                  </button>
                </div>
              )}
              {v.error && (
                <p role="alert" className="mt-4 text-sm text-red-800">
                  {v.error}
                </p>
              )}
              {!unlocked ? (
                <Access api={api} unlock={() => unlock(true)} />
              ) : page === pages[0] ? (
                <>
                  <ManagerPanel manager={manager} busy={busy} />
                  <DemoReset api={api} busy={busy} />
                </>
              ) : page === pages[1] ? (
                <CallHistory key={record} api={api} initial={record} />
              ) : (
                <Analytics api={api} />
              )}
            </div>
          </>
        )}
      </main>
    </>
  )
}
