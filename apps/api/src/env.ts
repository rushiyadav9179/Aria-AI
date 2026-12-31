import { voiceSettingsSchema } from '@aria/shared'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const origin = z.string().refine((value) => {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value
  } catch {
    return false
  }
})
export function databaseUrl(value: string | undefined) {
  if (!value) throw new Error('Missing DATABASE_URL')
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    const modes = url.searchParams.getAll('sslmode')
    const binding = url.searchParams.getAll('channel_binding')
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      !url.username ||
      !url.password ||
      url.pathname.length < 2 ||
      url.hash ||
      /\*{3}|•/.test(decodeURIComponent(url.password)) ||
      [...url.searchParams.keys()].some((key) => !['sslmode', 'channel_binding'].includes(key)) ||
      modes.length !== 1 ||
      !(
        modes[0] === 'require' ||
        modes[0] === 'verify-full' ||
        (local && modes[0] === 'disable')
      ) ||
      binding.length > 1 ||
      (binding.length && binding[0] !== 'require')
    )
      throw Error()
    return url
  } catch {
    throw new Error('Invalid DATABASE_URL. Check credentials and TLS settings.')
  }
}

const environment = z.object({
  MANAGER_ACCESS_CODE: z
    .string()
    .regex(/^[!-~]{8,128}$/)
    .optional(),
  DATABASE_URL: z.string().trim().optional(),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PUBLIC_API_ORIGIN: origin.optional(),
  WEB_ORIGIN: origin.default('http://127.0.0.1:5173'),
  VOICE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(100).default(4),
  VOICE_MAX_MESSAGE_BYTES: z.coerce.number().int().min(640).max(65536).default(4096),
  VOICE_MESSAGES_PER_SECOND: z.coerce.number().int().min(60).max(1000).default(120),
  VOICE_SESSION_SECONDS: z.coerce.number().int().min(1).max(3600).default(600),
  VOICE_HEARTBEAT_SECONDS: z.coerce.number().int().min(1).max(60).default(15),
  ARIA_LANGUAGE: voiceSettingsSchema.shape.language.default('auto'),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_LIVE_MODEL: z.string().trim().min(1).default('gemini-3.1-flash-live-preview'),
})
export type Config = z.infer<typeof environment>
export function parseEnv(source: NodeJS.ProcessEnv): Config {
  const result = environment.safeParse({
    ...source,
    MANAGER_ACCESS_CODE: source.MANAGER_ACCESS_CODE || undefined,
  })
  if (!result.success)
    throw new Error(
      'Invalid environment variables ' +
        result.error.issues.map((issue) => issue.path.join('.')).join(', '),
    )
  if (
    result.data.PUBLIC_API_ORIGIN &&
    (result.data.NODE_ENV !== 'production' ||
      !result.data.PUBLIC_API_ORIGIN.startsWith('https://') ||
      !result.data.WEB_ORIGIN.startsWith('https://') ||
      !result.data.MANAGER_ACCESS_CODE)
  )
    throw new Error('Hosted mode requires production, HTTPS origins and a manager code')
  return result.data
}
export function loadConfig() {
  const file = fileURLToPath(new URL('../../../.env', import.meta.url))
  if (existsSync(file)) process.loadEnvFile(file)
  return parseEnv(process.env)
}
