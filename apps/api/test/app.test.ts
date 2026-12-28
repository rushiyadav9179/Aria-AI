import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { apiErrorSchema, healthSchema } from '@aria/shared'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/env.js'

const config = parseEnv({})
describe('API', () => {
  it('reports health without a provider session', async () => {
    const res = await request(createApp(config))
      .get('/api/health')
      .set('Origin', config.WEB_ORIGIN)
      .expect(200)
    expect(healthSchema.parse(res.body).data.status).toBe('healthy')
    expect(res.headers['access-control-allow-origin']).toBe(config.WEB_ORIGIN)
    expect(res.headers['x-powered-by']).toBeUndefined()
  })
  it('returns a structured 404 and omits sensitive request data from logs', async () => {
    const entries: string[] = []
    const res = await request(createApp(config, (entry) => entries.push(entry)))
      .get('/private-token?key=private-token')
      .set('Authorization', 'private-token')
      .expect(404)
    expect(apiErrorSchema.parse(res.body).error.code).toBe('NOT_FOUND')
    expect(entries).toHaveLength(1)
    expect(entries.join('')).not.toContain('private-token')
  })
  it('keeps malformed bodies out of the error response', async () => {
    const res = await request(createApp(config))
      .post('/api')
      .type('json')
      .send('{private-token')
      .expect(400)
    expect(apiErrorSchema.parse(res.body).error.code).toBe('INVALID_JSON')
    expect(res.text).not.toContain('private-token')
  })
  it('uses the configured origin and port', () => {
    expect(parseEnv({ PORT: '4123', WEB_ORIGIN: 'https://example.org' }).PORT).toBe(4123)
    expect(config.GEMINI_LIVE_MODEL).toBe('gemini-3.1-flash-live-preview')
  })
  it.each([
    { PORT: '0' },
    { PORT: '65536' },
    { WEB_ORIGIN: '*' },
    { WEB_ORIGIN: 'https://host/path' },
    { NODE_ENV: 'bad' },
    { GEMINI_LIVE_MODEL: ' ' },
  ])('rejects invalid environment values', (bad) => {
    expect(() => parseEnv(bad)).toThrow(/Invalid environment/)
  })
})
