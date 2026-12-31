import { it, expect, vi } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/env.js'
import { percentage } from '../src/analytics.js'
const config = parseEnv({ MANAGER_ACCESS_CODE: 'test-only-access' })
const setup = () => {
  const read = vi.fn()
  const app = request(createApp(config, () => {}, undefined, undefined, read))
  return {
    read,
    get: (q = '', origin = config.WEB_ORIGIN) =>
      app
        .get('/api/analytics' + q)
        .set('Authorization', 'Bearer test-only-access')
        .set('Origin', origin),
  }
}
it('handles zero denominators and rounds percentages', () => {
  expect(percentage(0, 0)).toBeNull()
  expect(percentage(0, 1)).toBe(0)
  expect(percentage(2, 3)).toBe(66.7)
})
it.each(['?range=week', '?range=today&range=all', '?page=2', '?range='])(
  'rejects invalid ranges and extra fields %s',
  async (q) => {
    const { read, get } = setup()
    await get(q).expect(400)
    expect(read).not.toHaveBeenCalled()
  },
)
it('applies the history origin restriction and never exposes database errors', async () => {
  const { read, get } = setup()
  await get('', 'https://external.example').expect(403)
  expect(read).not.toHaveBeenCalled()
  read.mockRejectedValueOnce(Error('private'))
  expect((await get().expect(503)).text).not.toContain('private')
  expect(read).toHaveBeenCalledWith('7d')
})
it.each(['today', '7d', '30d', 'all'])('passes %s to the aggregate store', async (range) => {
  const { read, get } = setup()
  read.mockResolvedValue({ total: 0 })
  const res = await get('?range=' + range).expect(200)
  expect(read).toHaveBeenCalledWith(range)
  expect(res.headers['cache-control']).toBe('no-store')
})
