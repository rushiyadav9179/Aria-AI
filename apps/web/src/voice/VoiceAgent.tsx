import { useEffect, useRef } from 'react'
import { AudioLines, Mic, MicOff, Phone, PhoneOff } from 'lucide-react'
import { toneSchema } from '@aria/shared'
import { ManagerPanel } from './ManagerPanel'
import { useVoice } from './useVoice'

const time = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
const ms = (n: number | null) => (n == null ? '—' : Math.round(n) + ' ms')
const button =
  'inline-flex items-center justify-center rounded-lg px-3 min-h-11 gap-2 font-medium disabled:opacity-45 disabled:cursor-not-allowed'
const card = 'rounded-2xl border border-stone-200 bg-white p-5 sm:p-6'

export function VoiceAgent({
  api,
  openRecord,
}: {
  api: string
  openRecord?: (id: string) => void
}) {
  const manager = useVoice(api)
  const { view: v, settings, start, end, mute, change, meter } = manager
  const connected = v.connection === 'connected'
  const busy = connected || v.connection === 'connecting'
  const transcript = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = transcript.current
    if (el) el.scrollTop = el.scrollHeight
  }, [v.lines])
  const state =
    v.connection === 'connecting'
      ? 'Connecting…'
      : connected
        ? v.preview
          ? 'Voice preview'
          : v.call
        : v.error
          ? 'Call failed'
          : v.call === 'ended'
            ? 'Session ended'
            : 'Ready to call'
  return (
    <section aria-labelledby="voice-title" className="mt-6 text-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 id="voice-title" className="text-2xl font-semibold">
          Voice Agent
        </h1>
        <div className="flex items-center gap-3 text-stone-600">
          <span className="flex items-center gap-2 capitalize">
            <span
              className={
                'size-2 rounded-full ' +
                (connected ? 'bg-emerald-600' : busy ? 'bg-amber-500' : 'bg-stone-400')
              }
            />
            {v.connection}
          </span>
          <span className="font-mono tabular-nums">{time(v.seconds)}</span>
        </div>
      </div>
      {!busy && v.callId && openRecord && (
        <button
          className={button + ' mb-4 bg-teal-50 text-teal-900'}
          onClick={() => openRecord(v.callId!)}
        >
          View call record
        </button>
      )}
      {v.error && (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900"
        >
          {v.error}
        </p>
      )}
      <div className="grid items-stretch gap-5 md:grid-cols-[minmax(340px,2fr)_3fr]">
        <div className={card}>
          <div className="flex items-center justify-center gap-3 py-3">
            <span className="grid size-12 place-items-center rounded-full bg-teal-50 text-teal-800">
              <AudioLines aria-hidden />
            </span>
            <p aria-live="polite" className="text-xl font-semibold capitalize">
              {state}
            </p>
          </div>
          <div className="my-4 flex gap-2">
            {busy ? (
              <button
                onClick={end}
                className={button + ' flex-1 bg-red-700 text-white hover:bg-red-800'}
              >
                <PhoneOff size={17} aria-hidden />
                {v.preview ? 'Stop preview' : 'End Call'}
              </button>
            ) : (
              <button
                disabled={manager.loading || manager.dirty || manager.stale}
                onClick={() => start()}
                className={button + ' flex-1 bg-teal-800 text-white hover:bg-teal-900'}
              >
                <Phone size={17} aria-hidden />
                Start Call
              </button>
            )}
            <button
              onClick={mute}
              disabled={!connected || v.preview}
              aria-pressed={v.muted}
              className={button + ' border border-stone-300'}
            >
              {v.muted ? <MicOff size={17} aria-hidden /> : <Mic size={17} aria-hidden />}
              {v.muted ? 'Unmute' : 'Mute'}
            </button>
          </div>
          {!busy && (manager.dirty || manager.stale) && (
            <a className="mb-3 block text-teal-800 underline" href="#manager">
              Save or reload settings before starting
            </a>
          )}
          <label className="flex items-center gap-3 text-stone-600">
            Mic level
            <meter
              ref={meter}
              className="min-w-0 flex-1"
              min={0}
              max={60}
              high={56}
              optimum={40}
              defaultValue={0}
            />
          </label>
          <hr className="my-5 border-stone-200" />
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Voice controls</h2>
            <a href="#manager" className="text-teal-800 underline">
              All settings
            </a>
          </div>
          <p className="mt-1 text-xs text-stone-600">
            {connected && !v.preview
              ? 'Live · Speed now, tone requested for next reply'
              : 'Save below to use on future calls'}
          </p>
          <fieldset
            className="my-5"
            disabled={
              manager.loading ||
              manager.stale ||
              !manager.loaded ||
              (busy && (!connected || v.preview))
            }
          >
            <legend className="mb-2 font-semibold">Tone</legend>
            <div className="flex rounded-lg border border-stone-300">
              {toneSchema.options.map((t) => (
                <label
                  key={t}
                  className="flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-lg text-xs has-checked:bg-teal-50 has-checked:font-semibold has-checked:text-teal-900 has-focus-visible:outline-2 sm:text-sm"
                >
                  <input
                    className="sr-only"
                    name="tone"
                    type="radio"
                    checked={settings.tone === t}
                    onChange={() => change({ tone: t })}
                  />
                  {t}
                </label>
              ))}
            </div>
          </fieldset>
          <label htmlFor="speed" className="flex justify-between font-semibold">
            Speed <span>{settings.speed.toFixed(1)}×</span>
          </label>
          <input
            className="mt-2 w-full accent-teal-800"
            type="range"
            id="speed"
            disabled={
              manager.loading ||
              manager.stale ||
              !manager.loaded ||
              (busy && (!connected || v.preview))
            }
            min={0.7}
            max={1.3}
            step={0.1}
            value={settings.speed}
            onChange={(e) => change({ speed: e.target.valueAsNumber })}
          />
        </div>
        <div className={card + ' flex min-w-0 flex-col'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Live transcript</h2>
            <span className="text-stone-600">Last latency · {ms(v.metrics.total)}</span>
          </div>
          <div
            ref={transcript}
            role="log"
            aria-label="Conversation"
            className="mt-4 max-h-[440px] min-h-48 flex-1 space-y-4 overflow-auto break-words"
          >
            {!v.lines.length && (
              <p className="mt-12 text-center text-stone-500">
                {connected ? 'Waiting for speech…' : 'Transcripts appear here during a call.'}
              </p>
            )}
            {v.lines.map(({ speaker, text }, i) => (
              <div key={i} className="leading-relaxed">
                <strong className={speaker === 'aria' ? 'text-teal-800' : 'text-stone-600'}>
                  {speaker === 'aria' ? 'Aria' : 'You'}
                </strong>
                <p>{text}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 border-t border-stone-200 pt-4 text-xs text-stone-600">
            Calls send audio to Gemini. Use sample customer details only. Previews also use quota.
          </p>
        </div>
      </div>
      <ManagerPanel manager={manager} busy={busy} />
      {v.order && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-950"
        >
          Verified order <strong>{v.order.id}</strong> · {v.order.status}
        </p>
      )}
      {v.handoff && (
        <section
          role="status"
          className="mt-4 rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-950"
        >
          <h3 className="font-semibold">Simulated handoff · {v.handoff.reason}</h3>
          <p>
            Customer · {v.handoff.customer ?? 'Unverified'} · Order ·{' '}
            {v.handoff.order ?? 'Not verified'}
          </p>
          <p>{v.handoff.summary}</p>
          <p>No representative has been contacted.</p>
        </section>
      )}
      <details className="mt-4 rounded-xl border border-stone-200 bg-white p-4">
        <summary className="cursor-pointer font-semibold">Technical diagnostics</summary>
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          {Object.entries({
            'Provider path': ms(v.metrics.provider),
            'First transcript': ms(v.metrics.firstText),
            'Playback buffer': ms(v.metrics.buffer),
            'Frame gaps': v.metrics.gaps,
            'Peak socket backlog': v.metrics.backlog + ' B',
            'Clipped samples': v.clips,
            'Track → context → PCM': v.rates,
            'Queue at onset': v.queued + ' ms',
            'Playback mode': settings.speed === 1 ? 'Direct' : 'Overlap-add stretch',
          }).map(([label, value]) => (
            <div key={label}>
              <dt className="text-stone-600">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 break-words">
          Speech end to output (ms) · {v.samples.join(', ') || '—'}
        </p>
        {v.events.map((message, i) => (
          <p key={i}>{message}</p>
        ))}
      </details>
    </section>
  )
}
