import { useEffect, useRef, useState } from 'react'
import type { VoiceSettings } from '@aria/shared'
import { initial, VoiceSession } from './session'

export function useVoice(api: string) {
  const [settings, set] = useState<VoiceSettings>({
    voice: 'Kore',
    tone: 'Friendly',
    language: 'auto',
    speed: 1,
  })
  const [view, update] = useState(initial)
  const meter = useRef<HTMLMeterElement>(null)
  const session = useRef<VoiceSession | null>(null)
  useEffect(() => {
    const release = () => {
      session.current?.close(undefined, false)
      session.current = null
    }
    const pageHide = () => session.current?.close()
    window.addEventListener('pagehide', pageHide)
    return () => {
      window.removeEventListener('pagehide', pageHide)
      release()
    }
  }, [])
  function start(preview = false) {
    if (session.current) return
    const client = new VoiceSession(
      api,
      settings,
      (next) => {
        if (client !== session.current) return
        if (next.connection === 'disconnected' || next.connection === 'error')
          session.current = null
        update(next)
      },
      (db) => {
        if (meter.current) meter.current.value = Math.max(0, 60 + db)
      },
    )
    session.current = client
    void client.start(preview)
  }
  function change(patch: Partial<VoiceSettings>) {
    const next = { ...settings, ...patch }
    set(next)
    session.current?.change(next)
  }
  return {
    view,
    settings,
    start,
    change,
    meter,
    end: () => session.current?.close(),
    mute: () => session.current?.mute(),
  }
}
