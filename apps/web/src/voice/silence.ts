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
      this.speech.onend = this.speech.onerror = null
      this.speech = undefined
      window.speechSynthesis.cancel()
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
  speak(text: string, lang: SupportedLanguage, rate: number, closing = false) {
    const engine = window.speechSynthesis
    try {
      const voice = engine
        ?.getVoices()
        .find(
          (v) =>
            v.localService && v.lang.toLowerCase().startsWith(lang === 'English' ? 'en' : 'hi'),
        )
      if (
        voice &&
        !engine.speaking &&
        !engine.pending &&
        typeof SpeechSynthesisUtterance !== 'undefined'
      ) {
        const line = new SpeechSynthesisUtterance(text)
        line.rate = rate
        line.voice = voice
        line.lang = voice.lang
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
