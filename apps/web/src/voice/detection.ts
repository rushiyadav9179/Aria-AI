import type { Frame } from './audio'

// Preserve the prototype's RMS threshold, three-frame onset and 300 ms hangover.
// The local detector timestamps speech and interrupts playback. It never gates upload.
export class Detector {
  private floor = -55
  private count = 0
  private last = 0
  private lastFrame = 0
  private talking = false
  private seq?: number
  gaps = 0
  clips = 0
  sample({ seq, pcm, clips }: Frame, end: number, frame: number) {
    if (this.seq != null && seq !== this.seq + 1) this.gaps++
    this.seq = seq
    this.clips += clips
    const view = new DataView(pcm)
    let sum = 0
    for (let i = 0; i < pcm.byteLength; i += 2) sum += (view.getInt16(i, true) / 32768) ** 2
    const db = 10 * Math.log10(Math.max(sum / 320, 1e-10))
    const loud = db > Math.max(-47, Math.min(-31, this.floor + 12))
    if (!loud) this.floor = 0.97 * this.floor + 0.03 * Math.max(-65, db)
    this.count = loud ? this.count + 1 : 0
    if (loud) {
      this.last = end
      this.lastFrame = frame
    }
    if (this.count === 3 && !this.talking) {
      this.talking = true
      return { db, onset: end - 60 }
    }
    if (this.talking && frame - this.lastFrame >= 15) {
      this.talking = false
      return { db, endpoint: this.last, frame: this.lastFrame }
    }
    return { db }
  }
}
