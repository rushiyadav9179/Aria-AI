import type { VoiceSettings } from '@aria/shared'

const waitMs = 15000
import { silenceMessages as messages, type SupportedLanguage } from '@aria/shared'

// Only fixed notices go to an installed voice. No microphone data or customer text.
export class Silence {
  private deadline = Infinity
  private phase: 'waiting' | 'checked' | 'closing' = 'waiting'
  private speech?: SpeechSynthesisUtterance
  private lastLanguage: 'English' | 'Hindi' = 'English'

  constructor(
    private announce: (
      text: string,
      spoken: boolean,
      lang: SupportedLanguage,
      closing: boolean,
    ) => void,
    private end: () => void,
  ) {}
  activity(text = '') {
    this.stop()
    if (/[\u0900-\u097f]/.test(text)) this.lastLanguage = 'Hindi'
    else if (/[a-z]{3}/i.test(text)) this.lastLanguage = 'English'
    this.phase = 'waiting'
    this.deadline = performance.now() + waitMs
  }
  stop() {
    this.deadline = Infinity
    if (this.speech) {
      this.speech.onend = this.speech.onerror = this.speech.onstart = null
      this.speech = undefined
      window.speechSynthesis?.cancel()
    }
  }
  tick(language: VoiceSettings['language']) {
    if (performance.now() < this.deadline) return
    if (this.phase === 'closing') return this.end()
    this.stop()
    const lang = language === 'auto' ? this.lastLanguage : language
    const closing = this.phase === 'checked'
    this.phase = closing ? 'closing' : 'checked'
    const text = messages[lang][closing ? 1 : 0]
    this.deadline = performance.now() + (closing ? 4000 : waitMs)
    this.speak(text, lang, 1, closing)
    this.announce(text, !!this.speech, lang, closing)
  }
  speak(
    text: string,
    lang: SupportedLanguage,
    rate: number,
    closing = false,
    onStart?: () => void,
  ) {
    const engine = window.speechSynthesis
    try {
      const voices = engine?.getVoices() ?? []
      const prefixes =
        lang === 'English' ? ['en'] : lang === 'Hindi' ? ['hi'] : ['en-in', 'hi-in', 'en', 'hi']
      const find = (localOnly: boolean) =>
        prefixes
          .map((prefix) =>
            voices.find(
              (v) => (!localOnly || v.localService) && v.lang.toLowerCase().startsWith(prefix),
            ),
          )
          .find(Boolean)
      const voice = find(true) ?? find(false) ?? voices[0]
      if (voice && typeof SpeechSynthesisUtterance !== 'undefined') {
        if (engine.speaking || engine.pending) {
          if (this.speech) {
            this.speech.onend = this.speech.onerror = this.speech.onstart = null
            this.speech = undefined
          }
          engine.cancel()
        }
        if (engine.paused) engine.resume?.()
        const line = new SpeechSynthesisUtterance(text)
        line.rate = rate
        line.voice = voice
        line.lang = voice.lang
        if (onStart) line.onstart = () => onStart()
        line.onend = () => {
          if (this.speech !== line) return
          this.speech = undefined
          if (closing) this.end()
          else this.deadline = performance.now() + waitMs
        }
        line.onerror = () => {
          if (this.speech === line) this.speech = undefined
        }
        this.speech = line
        engine.speak(line)
        this.deadline = performance.now() + (closing ? 9000 : waitMs + 5000)
      }
    } catch {
      this.speech = undefined
    }
    return !!this.speech
  }
}
