import { Play, RotateCcw, SlidersHorizontal, Check, Save } from 'lucide-react'
import { voiceSettingsSchema, instructionLimit, languageSchema } from '@aria/shared'
import type { useVoice } from './useVoice'

const field = 'w-full rounded-lg border border-stone-300 bg-white p-3 font-normal'
const action =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 font-medium disabled:opacity-50 disabled:cursor-not-allowed'
const hint = 'text-xs font-normal text-stone-600'
export function ManagerPanel({
  manager: m,
  busy,
}: {
  manager: ReturnType<typeof useVoice>
  busy: boolean
}) {
  const { settings: s, change } = m
  const locked = m.loading || m.stale || !m.loaded
  const message =
    m.phase === 'loading'
      ? 'Loading settings…'
      : m.phase === 'saving'
        ? 'Saving…'
        : m.phase === 'resetting'
          ? 'Resetting…'
          : m.stale
            ? 'Live update · ' + m.view.liveSettings + ' · Reload to edit.'
            : m.problem || (m.dirty ? 'Unsaved changes' : 'Saved')
  return (
    <section
      id="manager"
      aria-labelledby="manager-title"
      className="mt-5 scroll-mt-4 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold" id="manager-title">
          <SlidersHorizontal size={18} aria-hidden /> Manager settings
        </h2>
        <p aria-live="polite" className={m.problem || m.stale ? 'text-red-800' : 'text-teal-800'}>
          {message}
        </p>
      </div>
      <p className="mt-1 text-stone-600">
        Shared local demo · Save to sync speed and tone across calls.
      </p>
      {busy && m.view.preview && (
        <button onClick={m.end} className={action + ' mt-2 bg-red-700 text-white'}>
          Stop voice sample
        </button>
      )}
      {m.view.preview && m.view.error && <p className="mt-2 text-red-800">{m.view.error}</p>}
      <fieldset disabled={locked} className="mt-5 grid min-w-0 gap-6 md:grid-cols-2">
        <div>
          <fieldset>
            <legend className="font-semibold">
              Voice <span className={hint}>· Applies from next call</span>
            </legend>
            {voiceSettingsSchema.shape.voice.options.map((voice) => (
              <div
                key={voice}
                className={
                  'mt-2 flex flex-wrap items-center justify-between gap-1 rounded-xl border p-2 ' +
                  (s.voice === voice ? 'border-teal-600 bg-teal-50' : 'border-stone-200')
                }
              >
                <label className="flex flex-1 cursor-pointer items-center gap-3 p-1">
                  <input
                    className="accent-teal-800"
                    type="radio"
                    name="voice"
                    aria-label={voice}
                    checked={s.voice === voice}
                    onChange={() => change({ voice })}
                  />
                  <span className="font-semibold">
                    {voice}
                    <span className={'block ' + hint}>
                      {voice === 'Kore' ? 'Firm and clear' : 'Light and breezy'}
                    </span>
                  </span>
                </label>
                <button
                  className={action + ' text-teal-900 hover:bg-white'}
                  disabled={busy}
                  aria-label={'Preview ' + voice}
                  onClick={() => m.start(true, voice)}
                >
                  <Play size={15} aria-hidden />
                  Preview
                </button>
              </div>
            ))}
          </fieldset>
          <p className={'mt-2 ' + hint}>
            First preview per voice uses Gemini quota. End your call to preview.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="font-semibold">
              Language
              <select
                aria-label="Language"
                className={field + ' mt-2'}
                value={s.language}
                onChange={(e) =>
                  change({ language: voiceSettingsSchema.shape.language.parse(e.target.value) })
                }
              >
                <option value="auto">Auto-detect</option>
                {languageSchema.options.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label className="font-semibold">
              Reply length
              <select
                aria-label="Reply length"
                className={field + ' mt-2 capitalize'}
                value={s.responseLength}
                onChange={(e) =>
                  change({
                    responseLength: voiceSettingsSchema.shape.responseLength.parse(e.target.value),
                  })
                }
              >
                {voiceSettingsSchema.shape.responseLength.options.map((v) => (
                  <option key={v} value={v}>
                    {v === 'short' ? 'Short' : 'Detailed'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className={'mt-2 ' + hint}>Applies from next call</p>
        </div>
        <div>
          <label htmlFor="guidance" className="font-semibold">
            Custom instructions <span className={hint}>· Applies from next call</span>
          </label>
          <textarea
            id="guidance"
            rows={4}
            className={field + ' mt-2'}
            maxLength={instructionLimit}
            aria-invalid={!m.valid}
            aria-describedby="allowed"
            placeholder="Keep responses polite and avoid technical terminology."
            value={s.customInstructions}
            onChange={(e) => change({ customInstructions: e.target.value })}
          />
          <div className="flex items-center justify-between">
            <button
              className="min-h-10 text-teal-800 underline"
              onClick={() => change({ customInstructions: '' })}
            >
              Clear instructions
            </button>
            <span className={hint}>
              {s.customInstructions.length} / {instructionLimit}
            </span>
          </div>
          <p id="allowed" className="text-xs leading-5 text-stone-600">
            Enter one approved instruction per line. Choose “Use simple words”, “Avoid jargon”,
            “Keep responses polite and avoid technical terminology” or one offer like “Offer: 10%
            off orders above ₹999”. Policies always apply.
          </p>
          {!m.valid && (
            <p role="alert" className="mt-2 text-red-800">
              Unsupported instructions. Use the formats above.
            </p>
          )}
        </div>
      </fieldset>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-stone-200 pt-4">
        {(m.problem || m.stale || m.dirty) && (
          <button className={action + ' text-teal-800'} onClick={m.reload} disabled={m.loading}>
            Reload saved settings
          </button>
        )}
        <button
          className={action + ' border border-stone-300'}
          disabled={locked}
          onClick={() => void m.save(true)}
        >
          <RotateCcw size={16} aria-hidden />
          Reset to defaults
        </button>
        <button
          className={action + ' bg-teal-800 text-white'}
          disabled={locked || !m.dirty || !m.valid}
          onClick={() => void m.save()}
        >
          {m.dirty ? <Save size={16} aria-hidden /> : <Check size={16} aria-hidden />}Save settings
        </button>
      </div>
    </section>
  )
}
