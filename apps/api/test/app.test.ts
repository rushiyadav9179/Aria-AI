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

it('fails closed without configuration and limits repeated access failures', async () => {
  const url = '/api/manager/access'
  await request(createApp(config, () => {}))
    .get(url)
    .set('Origin', config.WEB_ORIGIN)
    .expect(503)
  const api = request(createApp({ ...config, MANAGER_ACCESS_CODE: 'test-only-access' }, () => {}))
  for (const path of [
    '/api/calls',
    '/api/analytics',
    '/api/settings/voice',
    url,
    url,
    url,
    url,
    url,
  ])
    await api
      .get(path)
      .set('Origin', config.WEB_ORIGIN)
      .set('Authorization', 'Bearer incorrect')
      .expect(401)
  await api.get(url).set('Origin', config.WEB_ORIGIN).expect(429)
})
it('requires access, local origin and explicit confirmation for reset and sanitizes conflicts', async () => {
  let count = 0
  const api = request(
    createApp(
      { ...config, MANAGER_ACCESS_CODE: 'test-only-access' },
      () => {},
      undefined,
      undefined,
      undefined,
      async () => {
        count++
        if (count === 2) throw { code: '55P03' }
        if (count === 3) throw Error('private')
      },
    ),
  )
  const reset = () => api.post('/api/manager/reset').set('Origin', config.WEB_ORIGIN)
  const allowed = () => reset().set('Authorization', 'Bearer test-only-access')
  await reset().send({ confirm: true }).expect(401)
  await allowed().set('Origin', 'https://bad.example').send({ confirm: true }).expect(403)
  await allowed().send({ confirm: false }).expect(400)
  await allowed().send({ confirm: true, all: true }).expect(400)
  expect(count).toBe(0)
  await allowed().send({ confirm: true }).expect(200)
  await allowed().send({ confirm: true }).expect(409)
  expect((await allowed().send({ confirm: true }).expect(503)).text).not.toContain('private')
})

it('checks the configured public host, browser origin and manager credential behind a proxy', async () => {
  const cfg = parseEnv({
    NODE_ENV: 'production',
    PUBLIC_API_ORIGIN: 'https://api.example.org',
    WEB_ORIGIN: 'https://demo.example.org',
    MANAGER_ACCESS_CODE: 'test-only-access',
  })
  const api = request(createApp(cfg, () => {}))
  const check = () =>
    api
      .get('/api/manager/access')
      .set('Host', 'api.example.org')
      .set('Origin', cfg.WEB_ORIGIN)
      .set('X-Forwarded-For', '192.0.2.1')
  await check().expect(401)
  await check().set('Authorization', 'Bearer test-only-access').expect(200)
  await check().set('Origin', 'https://wrong.example.org').expect(403)
  await check()
    .set('Host', 'wrong.example.org')
    .set('X-Forwarded-Host', 'api.example.org')
    .expect(403)
  expect(() => parseEnv({ PUBLIC_API_ORIGIN: 'http://api.example.org' })).toThrow()
})
