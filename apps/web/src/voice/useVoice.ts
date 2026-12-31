import { managerFetch } from '../access'
import { useEffect, useRef, useState } from 'react'
import {
  defaults,
  voiceSettingsSchema,
  voiceReply,
  apiErrorSchema,
  type VoiceSettings,
  type Assistance,
  type SavedVoice,
} from '@aria/shared'
import { initial, VoiceSession } from './session'

export function useVoice(api: string, unlocked = true) {
  const [settings, set] = useState<VoiceSettings>(defaults)
  const [callLanguage, setCallLanguage] = useState<VoiceSettings['language']>()
  const [saved, remember] = useState<SavedVoice>()
  const [phase, status] = useState<'loading' | 'saving' | 'resetting' | 'idle'>('loading')
  const [problem, warn] = useState('')
  const [remote, notify] = useState('0')
  const received = useRef(0n)
  const [attempt, retry] = useState(0)
  const [view, update] = useState(initial)
  const meter = useRef<HTMLMeterElement>(null)
  const session = useRef<VoiceSession | null>(null)
  const url = api + '/api/settings/voice'
  const changes = Object.fromEntries(
    Object.entries(settings).filter(
      ([key, value]) => saved?.[key as keyof VoiceSettings] !== value,
    ),
  )
  const dirty = !!saved && Object.keys(changes).length > 0
  const stale = !!saved && BigInt(remote) > BigInt(saved.revision)
  const loading = unlocked && phase !== 'idle'
  function accept(record: SavedVoice) {
    if (BigInt(record.revision) < received.current) {
      warn('A newer version is active. Reload saved settings.')
      return
    }
    const { revision, ...next } = record
    received.current = BigInt(revision)
    remember(record)
    set(next)
    session.current?.change(next)
  }
  useEffect(() => {
    if (!unlocked) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    let disposed = false
    async function load() {
      try {
        const response = await managerFetch(url, { cache: 'no-store', signal: controller.signal })
        const result = voiceReply.parse(await response.json())
        if (!disposed) accept(result.data)
      } catch {
        if (!disposed) warn('Could not load settings. Reload to try again.')
      } finally {
        clearTimeout(timeout)
        if (!disposed) status('idle')
      }
    }
    void load()
    return () => {
      disposed = true
      controller.abort()
      clearTimeout(timeout)
    }
  }, [url, attempt, unlocked])
  function reload() {
    warn('')
    status('loading')
    retry((n) => n + 1)
  }
  async function save(reset = false) {
    if (!saved || loading || stale) return
    const valid = voiceSettingsSchema.safeParse(settings)
    if (!reset && !valid.success) return
    status(reset ? 'resetting' : 'saving')
    warn('')
    try {
      const response = await managerFetch(url + (reset ? '/reset' : ''), {
        method: reset ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          reset ? { revision: saved.revision } : { revision: saved.revision, changes },
        ),
        signal: AbortSignal.timeout(15000),
      })
      const result: unknown = await response.json()
      if (!response.ok) {
        const error = apiErrorSchema.parse(result)
        warn(error.error.message)
        return
      }
      accept(voiceReply.parse(result).data)
    } catch {
      warn('Save unconfirmed. Reload to check your settings.')
    } finally {
      status('idle')
    }
  }
  useEffect(() => {
    const pageHide = () => session.current?.close(undefined, true, 'page_exit')
    window.addEventListener('pagehide', pageHide)
    return () => {
      window.removeEventListener('pagehide', pageHide)
      session.current?.close(undefined, false)
      session.current = null
    }
  }, [])
  function start(preview = false, voice = settings.voice) {
    if (session.current) return
    const client = new VoiceSession(
      api,
      { ...settings, voice },
      (next) => {
        if (client !== session.current) return
        if (next.connection === 'disconnected' || next.connection === 'error') {
          session.current = null
          if (!preview) setCallLanguage(undefined)
        }
        update(next)
      },
      (db) => {
        if (meter.current) meter.current.value = Math.max(0, 60 + db)
      },
      (revision) => {
        if (BigInt(revision) > received.current) {
          received.current = BigInt(revision)
          notify(revision)
        }
      },
    )
    session.current = client
    void client.start(preview, preview ? undefined : callLanguage)
  }
  function change(patch: Partial<VoiceSettings>) {
    const next = { ...settings, ...patch }
    if (
      patch.speed !== undefined &&
      !voiceSettingsSchema.shape.speed.safeParse(patch.speed).success
    )
      return
    set(next)
    if (patch.speed !== undefined || patch.tone) session.current?.change(next)
  }
  return {
    view,
    callLanguage,
    setCallLanguage,
    settings,
    start,
    change,
    meter,
    assist: (request: Assistance) => session.current?.assist(request),
    end: () => session.current?.close(),
    mute: () => session.current?.mute(),
    save,
    reload,
    dirty,
    loading,
    phase,
    problem,
    stale,
    loaded: !!saved,
    valid: voiceSettingsSchema.safeParse(settings).success,
  }
}
