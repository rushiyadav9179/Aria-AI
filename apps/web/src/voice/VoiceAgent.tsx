import type { ReactNode } from 'react'
import { languageSchema, voiceSettingsSchema } from '@aria/shared'
import { useEffect, useRef, type MouseEventHandler } from 'react'
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  MessagesSquare,
  Timer,
  ChevronDown,
  PackageOpen,
  Languages,
} from 'lucide-react'
import type { useVoice } from './useVoice'
import { Botanical } from './Botanical'

// Public, synthetic assessment examples only. Current status comes from verified tools.
const examples = [
  ['ORD-101', '4321', 'Vitamin C Serum (30ml)'],
  ['ORD-102', '8890', 'Hydrating Sunscreen SPF 50'],
  ['ORD-103', '1177', 'Green Tea Face Wash + Toner'],
  ['ORD-104', '5602', 'Night Repair Cream'],
  ['ORD-105', '7345', 'Skincare Gift Box'],
  ['ORD-106', '2468', 'Rose Toner (glass bottle)'],
]
const time = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
const ms = (n: number | null) => (n == null ? '—' : Math.round(n) + ' ms')

export function VoiceAgent({
  manager,
  busy,
  reset,
  openRecord,
  openManager,
}: {
  reset?: ReactNode
  manager: ReturnType<typeof useVoice>
  busy: boolean
  openRecord: (id: string) => void
  openManager: MouseEventHandler<HTMLAnchorElement>
}) {
  const { view: v, settings, start, end, mute, meter } = manager
  const spelling = v.challenge?.action === 'identifier'
  const connected = v.connection === 'connected'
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

  const blocked = manager.dirty || manager.stale
  return (
    <section aria-labelledby="voice-title">
      <div className="call-layout">
        <div className="studio">
          <Botanical />
          <div
            className="orb"
            data-state={connected && !v.muted ? v.call : 'idle'}
            aria-hidden="true"
          >
            {[9, 20, 32, 22, 44, 30, 17, 26, 10].map((height, i) => (
              <i key={i} style={{ height, animationDelay: i * -0.19 + 's' }} />
            ))}
          </div>
          <h1 id="voice-title">
            Talk to <em>Aria</em>
          </h1>
          <p className="intro">Your Aura Skincare voice assistant</p>
          <div className="state">
            <span aria-live="polite">{v.muted ? 'Muted' : state}</span>
            <span className="tabular-nums">{time(v.seconds)}</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {busy ? (
              <button className="dial hangup" onClick={end}>
                <PhoneOff size={19} />
                {v.preview ? 'Stop preview' : 'End Call'}
              </button>
            ) : (
              <button
                className="dial"
                onClick={() => start()}
                disabled={blocked || manager.loading}
              >
                <Phone size={19} />
                Start Call
              </button>
            )}
            {connected && !v.preview && (
              <button
                className="mic"
                aria-pressed={v.muted}
                aria-label={v.muted ? 'Unmute' : 'Mute'}
                onClick={mute}
              >
                {v.muted ? <MicOff size={20} /> : <Mic size={20} />}
              </button>
            )}
          </div>
          {connected && !v.preview ? (
            <meter
              aria-label="Mic level"
              min={0}
              max={60}
              high={56}
              optimum={40}
              ref={meter}
              className="mt-4 w-36"
            />
          ) : blocked ? (
            <a className="mt-4 underline" href="/manager" onClick={openManager}>
              Save or reload manager settings to start
            </a>
          ) : (
            <p className="permission">
              <Mic size={15} aria-hidden />
              {v.preview && busy
                ? 'Preview uses no microphone'
                : busy
                  ? 'Allow microphone access when prompted.'
                  : 'Allow microphone access to speak with Aria.'}
            </p>
          )}
          {v.error && (
            <p role="alert" className="mt-3 max-w-sm text-red-800">
              {v.error}
            </p>
          )}
          {!busy && v.callId && (
            <button className="mt-4 font-medium underline" onClick={() => openRecord(v.callId!)}>
              View call record
            </button>
          )}
        </div>
        <div className="transcript">
          <div className="transcript-title">
            <h2>Live transcript</h2>
            <span title="Speech end to playback">
              <Timer size={16} aria-hidden />
              Latency · {ms(v.metrics.total)}
            </span>
          </div>
          <div ref={transcript} role="log" aria-label="Conversation" className="conversation">
            {!v.lines.length ? (
              <div className="quiet">
                <MessagesSquare size={32} strokeWidth={1.35} aria-hidden />
                <p>{connected ? 'Waiting for speech…' : 'Your conversation will appear here.'}</p>
              </div>
            ) : (
              v.lines.map(({ speaker, text, latencyMs }, i) => (
                <div key={i} className={'line ' + speaker}>
                  <strong>{speaker === 'aria' ? 'Aria' : 'You'}</strong>
                  <p>{text}</p>
                  {speaker === 'aria' && (
                    <small>
                      {latencyMs === undefined
                        ? 'Response time unavailable'
                        : `Response time · ${latencyMs} ms`}
                    </small>
                  )}
                </div>
              ))
            )}
          </div>
          <label className="languages">
            <Languages size={17} aria-hidden /> Call language
            <select
              className="rounded-lg border border-stone-300 bg-white px-2 py-2 text-stone-800 disabled:opacity-70"
              value={manager.callLanguage ?? ''}
              disabled={busy}
              onChange={(e) =>
                manager.setCallLanguage(
                  e.target.value === ''
                    ? undefined
                    : voiceSettingsSchema.shape.language.parse(e.target.value),
                )
              }
            >
              <option value="">Use brand default</option>
              <option value="auto">Auto-detect</option>
              {languageSchema.options.map((language) => (
                <option key={language}>{language}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {connected && !v.preview && (
        <div className="mt-4 text-sm">
          {v.feedback && (
            <p role="status" className="mb-2">
              {v.feedback}
            </p>
          )}
          {v.challenge && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-300 p-3">
              <strong>
                {spelling ? 'Did you mean' : 'Cancel'} {v.challenge.order}?
              </strong>
              <button
                className={
                  'rounded-full px-4 py-3 text-white ' + (spelling ? 'bg-teal-800' : 'bg-red-800')
                }
                onClick={() => manager.assist({ ...v.challenge!, confirm: true })}
              >
                {spelling ? 'Yes, that’s my order' : 'Yes, cancel this order'}
              </button>
              <button
                className="p-3 underline"
                onClick={() => manager.assist({ ...v.challenge!, confirm: false })}
              >
                {spelling ? 'No, different ID' : 'No, keep it'}
              </button>
            </div>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer py-2 font-medium">
              Trouble speaking? Type order details or request a person
            </summary>
            <form
              autoComplete="off"
              className="flex flex-wrap items-end gap-3 py-3"
              onSubmit={(e) => {
                e.preventDefault()
                const form = e.currentTarget
                const data = new FormData(form)
                manager.assist({
                  action: 'verify',
                  intent: data.get('intent') === 'cancel' ? 'cancel' : 'track',
                  order: String(data.get('order'))
                    .trim()
                    .toUpperCase()
                    .replace(/^ORD ?(?=\d)/, 'ORD-'),
                  digits: String(data.get('digits')),
                })
                form.reset()
              }}
            >
              <label>
                Request
                <select
                  name="intent"
                  className="mt-1 block rounded-lg border border-stone-300 bg-white p-2"
                >
                  <option value="track">Track order</option>
                  <option value="cancel">Request cancellation</option>
                </select>
              </label>
              <label>
                Order ID
                <input
                  required
                  name="order"
                  maxLength={16}
                  pattern="[Oo][Rr][Dd][ \-]?[0-9]{3,12}"
                  title="Use ORD103 or ORD-103."
                  placeholder="ORD103 or ORD-103"
                  className="mt-1 block w-40 rounded-lg border border-stone-300 bg-white p-2"
                />
              </label>
              <label>
                Last four phone digits
                <input
                  required
                  name="digits"
                  autoComplete="off"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  className="mt-1 block w-40 rounded-lg border border-stone-300 bg-white p-2"
                />
              </label>
              <button className="rounded-full bg-teal-800 px-5 py-3 text-white">
                Verify details
              </button>
              <button
                type="button"
                className="p-3 underline"
                onClick={() => manager.assist({ action: 'human' })}
              >
                Request a person
              </button>
            </form>
            <p>Use demo details only. Verification never cancels an order by itself.</p>
          </details>
        </div>
      )}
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

      <details className="samples">
        <summary>
          <PackageOpen size={21} aria-hidden />
          <h2>Sample orders</h2>
          <span>6 demo orders</span>
          <ChevronDown size={17} aria-hidden />
        </summary>
        <p>Try “Track ORD-103. My phone digits are 1177.” Use only the sample details below.</p>
        <table>
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Last 4 digits</th>
              <th>Product</th>
            </tr>
          </thead>
          <tbody>
            {examples.map(([id, digits, item]) => (
              <tr key={id}>
                <td>{id}</td>
                <td>{digits}</td>
                <td>{item}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {reset}
      </details>
      <p className="privacy">
        Calls send audio to Gemini. Use demo details only. Call history stores masked transcripts.
      </p>
      <details className="diagnostics">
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
