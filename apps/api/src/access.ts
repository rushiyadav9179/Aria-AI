import type { IncomingMessage } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import type { Config } from './env.js'

export function matches(config: Pick<Config, 'MANAGER_ACCESS_CODE'>, provided?: string) {
  const expected = config.MANAGER_ACCESS_CODE
  if (!expected || !provided || provided.length > 128) return false
  const a = Buffer.from(expected),
    b = Buffer.from(provided)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function windowLimit(max: number) {
  let until = 0,
    count = 0
  return (consume = true) => {
    if (Date.now() >= until) {
      until = Date.now() + 60000
      count = 0
    }
    if (count >= max) return false
    if (consume) count++
    return true
  }
}

export function allowedBrowser(
  req: IncomingMessage,
  config: Pick<Config, 'WEB_ORIGIN' | 'PUBLIC_API_ORIGIN'>,
) {
  if (req.headers.origin !== config.WEB_ORIGIN) return false
  if (config.PUBLIC_API_ORIGIN) return req.headers.host === new URL(config.PUBLIC_API_ORIGIN).host
  return (
    ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(config.WEB_ORIGIN).hostname) &&
    ['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.socket.remoteAddress ?? '') &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '') &&
    !req.headers.forwarded &&
    !req.headers['x-forwarded-for']
  )
}
