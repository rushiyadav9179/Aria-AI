import { matches, windowLimit } from './access.js'
import { seed } from './db/seed.js'
import { transaction, MigrationError } from './db/pool.js'
import { browserRouter } from './settings.js'
import { z } from 'zod'
import { analyticsRoutes, analyticsStore } from './analytics.js'
import { historyRoutes, historyStore } from './history.js'
import { Settings, settingsRoutes } from './settings.js'
import express, { type ErrorRequestHandler } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { healthSchema, type ApiError } from '@aria/shared'
import type { Config } from './env.js'

function failure(code: string, message: string): ApiError {
  return { ok: false, error: { code, message } }
}

export function createApp(
  config: Pick<Config, 'WEB_ORIGIN' | 'PUBLIC_API_ORIGIN' | 'MANAGER_ACCESS_CODE'>,
  log: (entry: string) => void = console.info,
  settings = new Settings(),
  history = historyStore(),
  analytics = analyticsStore(),
  resetDemo: () => Promise<unknown> = () => transaction((db) => seed(db, true)),
) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    const start = performance.now()
    res.on('finish', () =>
      log(
        JSON.stringify({
          method: req.method,
          route: req.route?.path ?? 'unmatched',
          status: res.statusCode,
          durationMs: Math.round(performance.now() - start),
        }),
      ),
    )
    next()
  })
  app.use(helmet())
  app.use(cors({ origin: config.WEB_ORIGIN, methods: ['GET', 'PATCH', 'POST'] }))
  app.use(express.json({ limit: '32kb' }))
  const attempts = windowLimit(8)
  const resets = windowLimit(6)
  const guard = browserRouter(config)
  guard.use((req, res, next) => {
    if (!config.MANAGER_ACCESS_CODE)
      return void res.status(503).json(failure('DISABLED', 'Manager access is not configured.'))
    if (!attempts(false))
      return void res.status(429).json(failure('LIMIT', 'Wait one minute before trying again.'))
    const auth = req.get('authorization')
    if (!auth?.startsWith('Bearer ') || !matches(config, auth.slice(7))) {
      attempts()
      return void res.status(401).json(failure('ACCESS', 'Manager access code required.'))
    }
    next()
  })
  app.use(['/api/analytics', '/api/calls', '/api/settings/voice', '/api/manager'], guard)
  app.get('/api/manager/access', (_req, res) => {
    res.json({ ok: true })
  })
  app.post('/api/manager/reset', async (req, res) => {
    if (
      !req.is('application/json') ||
      !z.strictObject({ confirm: z.literal(true) }).safeParse(req.body).success
    )
      return void res.status(400).json(failure('CONFIRM', 'Confirm the demo reset.'))
    if (!resets())
      return void res.status(429).json(failure('LIMIT', 'Wait one minute before another reset.'))
    try {
      await resetDemo()
      res.json({ ok: true })
    } catch (error) {
      if (error instanceof MigrationError || (error as { code?: string })?.code === '55P03')
        return void res
          .status(409)
          .json(
            failure(
              'CONFLICT',
              'Order data is busy or conflicts with the fixtures. Check before retrying.',
            ),
          )
      res
        .status(503)
        .json(failure('UNAVAILABLE', 'Reset unconfirmed. Check the database and order status.'))
    }
  })
  app.use('/api/analytics', analyticsRoutes(analytics))
  app.use('/api/calls', historyRoutes(history))
  app.use('/api/settings/voice', settingsRoutes(settings))
  app.get('/api/health', (_req, res) => {
    res.json(healthSchema.parse({ ok: true, data: { service: 'aria-api', status: 'healthy' } }))
  })
  app.use((_req, res) => {
    res.status(404).json(failure('NOT_FOUND', 'Route not found'))
  })
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error?.type === 'entity.parse.failed') {
      res.status(400).json(failure('INVALID_JSON', 'Invalid JSON body'))
    } else if (error?.type === 'entity.too.large') {
      res.status(413).json(failure('BODY_TOO_LARGE', 'Request exceeds size limit'))
    } else {
      res.status(500).json(failure('INTERNAL_ERROR', 'Unexpected server error'))
    }
  }
  app.use(errors)
  return app
}
