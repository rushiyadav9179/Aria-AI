import { randomUUID } from 'node:crypto'
import {
  Transcript,
  type LineRecord,
  type VoiceEvent,
  type Reason,
  type SavedVoice,
} from '@aria/shared'
import { redact } from './analysis.js'
import type { HistoryStore } from './history.js'
import { postgresStore, type Store } from './intelligence/store.js'

const failed = () => console.warn('History operation unavailable.')
export class Journals {
  private active = new Set<Promise<void>>()
  private work: Promise<void> = Promise.resolve()
  private queued = 0
  constructor(
    readonly db: HistoryStore,
    readonly tools: Store = postgresStore,
  ) {}
  schedule(id: string) {
    if (this.queued >= 32) return
    this.queued++
    this.work = this.work.then(async () => {
      try {
        await this.db.process(id)
      } catch {
        failed()
      } finally {
        this.queued--
      }
    })
  }
  async recover() {
    try {
      for (const id of await this.db.recover()) this.schedule(id)
    } catch {
      failed()
    }
  }
  track(task: Promise<void>) {
    this.active.add(task)
    void task.finally(() => this.active.delete(task))
  }
  async drain() {
    await Promise.all(this.active)
    await this.work
  }
  open(snapshot: SavedVoice) {
    if (this.active.size >= 32) throw Error('History busy')
    return new Journal(this, snapshot)
  }
}

type Segment = { speaker: LineRecord['speaker']; words: Transcript; at: string }
export class Journal {
  readonly id = randomUUID()
  readonly session = randomUUID()
  private segments: Segment[] = []
  private sequence = 0
  private limit = 256000
  private truncated = false
  private done = false
  private creation?: Promise<boolean>
  private writing?: Promise<void>
  private buffer: LineRecord[] = []
  private executing?: ReturnType<Store>
  constructor(
    private owner: Journals,
    private snapshot: SavedVoice,
  ) {}
  start(onFailure?: () => void) {
    if (this.creation || this.done) return
    const { voice, speed, tone, language, responseLength, customInstructions } = this.snapshot
    this.creation = this.owner.db
      .create(this.id, this.session, new Date(), {
        voice,
        speed,
        tone,
        language,
        responseLength,
        customized: !!customInstructions,
      })
      .then(
        () => true,
        () => {
          failed()
          onFailure?.()
          return false
        },
      )
  }
  // Only tool work depends on the initial insert. The audio relay never waits for it.
  readonly store: Store = async (request) => {
    if (!(await this.creation) || this.done) throw Error('Call unavailable')
    this.executing = this.owner.tools({ ...request, callId: this.id, session: this.session })
    return this.executing
  }
  event(e: VoiceEvent) {
    if (!this.creation || this.done) return
    if (e.type === 'interrupt' || e.type === 'done') {
      this.flush(e.type === 'interrupt')
      return
    }
    if (e.type !== 'transcript' || e.partial || !e.text) return
    let row = this.segments.find((r) => r.speaker === e.speaker)
    if (!row) {
      if (this.sequence + this.segments.length >= 1000) {
        this.truncated = true
        return
      }
      row = { speaker: e.speaker, words: new Transcript(), at: new Date().toISOString() }
      this.segments.push(row)
    }
    const n = Math.min(this.limit, 15000 - row.words.final.length, e.text.length)
    if (n < e.text.length) this.truncated = true
    if (n <= 0) return
    this.limit -= n
    if (e.text.length > 1 && row.words.final === e.text) return
    row.words.add(e.text.slice(0, n))
  }
  notice(text: string) {
    this.flush(false)
    this.event({ type: 'transcript', speaker: 'aria', text, partial: false })
    this.flush(false)
  }
  private flush(interrupted: boolean) {
    for (const { speaker, words, at } of this.segments) {
      const text = redact(words.final)
      if (text)
        this.buffer.push({
          speaker,
          text,
          at,
          seq: this.sequence++,
          interrupted: interrupted && speaker === 'aria',
        })
    }
    this.segments = []
    if (this.buffer.length && !this.writing) this.writing = this.write()
  }
  private async write() {
    try {
      if (!(await this.creation)) return
      while (this.buffer.length) {
        const batch = this.buffer.splice(0, 100)
        try {
          await this.owner.db.append(this.id, batch)
        } catch {
          this.truncated = true
          failed()
        }
      }
    } finally {
      this.writing = undefined
    }
  }
  close(reason: Reason) {
    if (this.done || !this.creation) return
    const end = new Date()
    this.flush(true)
    this.done = true
    this.owner.track(this.complete(reason, end).catch(failed))
  }
  private async complete(reason: Reason, end: Date) {
    if (!(await this.creation)) return
    await this.writing
    await this.executing?.catch(() => undefined)
    if (await this.owner.db.finish(this.id, reason, end, this.truncated))
      this.owner.schedule(this.id)
  }
}
