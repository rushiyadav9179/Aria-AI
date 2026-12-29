import { Router } from 'express'
import {
  defaults,
  patchVoice,
  resetVoice,
  voiceReply,
  type SavedVoice,
  type VoiceSettings,
} from '@aria/shared'
import { transaction } from './db/pool.js'
import { repositories } from './db/repositories.js'

export function settingsStore(schema = 'aria') {
  return {
    get: () =>
      transaction(
        (db) => repositories(db).voiceSettings.get(),
        undefined,
        false,
        undefined,
        schema,
      ),
    update: (revision: string, changes: Partial<VoiceSettings>) =>
      transaction(
        (db) => repositories(db).voiceSettings.update(revision, changes),
        undefined,
        false,
        undefined,
        schema,
      ),
  }
}
export class Settings {
  private listeners = new Set<(v: SavedVoice) => void>()
  private revision = 0n
  constructor(readonly store = settingsStore()) {}
  subscribe(listener: (v: SavedVoice) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  publish(v: SavedVoice) {
    if (BigInt(v.revision) <= this.revision) return
    this.revision = BigInt(v.revision)
    for (const listener of this.listeners) listener(v)
  }
}
const local = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host)
export function localRouter(origin: string) {
  const router = Router()
  let until = 0,
    count = 0
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const remote = req.socket.remoteAddress
    if (
      !local(new URL(origin).hostname) ||
      !local(req.hostname) ||
      !['::1', '::ffff:127.0.0.1', '127.0.0.1'].includes(remote ?? '') ||
      req.get('origin') !== origin ||
      req.get('x-forwarded-for') ||
      req.get('forwarded')
    ) {
      res.status(403).json({
        ok: false,
        error: { code: 'LOCAL_ONLY', message: 'Use the configured local demo.' },
      })
      return
    }
    if (Date.now() >= until) {
      until = Date.now() + 60000
      count = 0
    }
    if (++count > 90) {
      res.status(429).json({
        ok: false,
        error: { code: 'LIMIT', message: 'Too many changes. Wait one minute.' },
      })
      return
    }
    next()
  })
  return router
}
export function settingsRoutes(origin: string, settings: Settings) {
  const router = localRouter(origin)
  function route(action: 'get' | 'patch' | 'reset') {
    const path = action === 'reset' ? '/reset' : '/'
    router[action === 'reset' ? 'post' : action](path, async (req, res) => {
      try {
        let record
        if (action === 'get') record = await settings.store.get()
        else {
          const data = (action === 'reset' ? resetVoice : patchVoice).safeParse(req.body)
          if (!data.success || !req.is('application/json')) {
            res.status(400).json({
              ok: false,
              error: {
                code: 'INVALID_SETTINGS',
                message: 'Check the voice settings and allowed instructions.',
              },
            })
            return
          }
          record = await settings.store.update(
            data.data.revision,
            'changes' in data.data ? (data.data.changes as Partial<VoiceSettings>) : defaults,
          )
          if (!record) {
            res.status(409).json({
              ok: false,
              error: {
                code: 'STALE',
                message: 'Settings changed elsewhere. Reload before editing.',
              },
            })
            return
          }
          settings.publish(record)
        }
        if (!record) throw Error()
        res.json(voiceReply.parse({ ok: true, data: record }))
      } catch {
        res.status(503).json({
          ok: false,
          error: {
            code: 'UNAVAILABLE',
            message: 'Settings unavailable. Reload to check the saved version.',
          },
        })
      }
    })
  }
  route('get')
  route('patch')
  route('reset')
  return router
}
