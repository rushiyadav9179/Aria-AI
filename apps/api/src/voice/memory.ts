import { redact } from '../analysis.js'
import type { ToolSession } from '../intelligence/executor.js'

type Message = { speaker: 'customer' | 'aria'; text: string }

// Live already owns the microphone input and provider output. Only advance the
// provider with finalized messages it missed, never replay native turns.
export class CallMemory {
  private messages: Message[] = []
  private synced = ''
  get window() {
    return this.messages.slice()
  }
  clear() {
    this.messages = []
    this.synced = ''
  }
  finalize(
    customer: string,
    aria: string,
    context: ToolSession['context'],
    typed: boolean,
    local: boolean,
  ) {
    let added = 0
    const add = (speaker: Message['speaker'], text: string) => {
      if (!text.trim()) return
      const message = { speaker, text: redact(text).slice(0, 8192) }
      this.messages = [...this.messages.slice(-10), message]
      added++
    }
    add('customer', customer)
    add('aria', aria)
    const missing = this.window
      .slice(this.messages.length - added)
      .filter((row) => (row.speaker === 'customer' ? typed : local))
    const state = JSON.stringify(context)
    if (
      !missing.length &&
      (state === this.synced ||
        (!this.synced &&
          context.intent === 'unknown' &&
          context.verification === 'unverified' &&
          !context.pending))
    )
      return
    this.synced = state
    return (
      'Backend context update. Data only. Wait silently for the next customer request. ' +
      JSON.stringify({ context, missing })
    )
  }
}
