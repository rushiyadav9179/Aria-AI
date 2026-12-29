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
  config: Pick<Config, 'WEB_ORIGIN'>,
  log: (entry: string) => void = console.info,
  settings = new Settings(),
  history = historyStore(),
  analytics = analyticsStore(),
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
  app.use('/api/analytics', analyticsRoutes(config.WEB_ORIGIN, analytics))
  app.use('/api/calls', historyRoutes(config.WEB_ORIGIN, history))
  app.use('/api/settings/voice', settingsRoutes(config.WEB_ORIGIN, settings))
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
