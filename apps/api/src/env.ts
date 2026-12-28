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
const environment = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: origin.default('http://127.0.0.1:5173'),
  VOICE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(100).default(4),
  VOICE_MAX_MESSAGE_BYTES: z.coerce.number().int().min(640).max(65536).default(4096),
  VOICE_MESSAGES_PER_SECOND: z.coerce.number().int().min(60).max(1000).default(120),
  VOICE_SESSION_SECONDS: z.coerce.number().int().min(1).max(3600).default(600),
  VOICE_HEARTBEAT_SECONDS: z.coerce.number().int().min(1).max(60).default(15),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_LIVE_MODEL: z.string().trim().min(1).default('gemini-3.1-flash-live-preview'),
})
export type Config = z.infer<typeof environment>
export function parseEnv(source: NodeJS.ProcessEnv): Config {
  const result = environment.safeParse(source)
  if (!result.success)
    throw new Error(
      'Invalid environment variables ' +
        result.error.issues.map((issue) => issue.path.join('.')).join(', '),
    )
  return result.data
}
export function loadConfig() {
  const file = fileURLToPath(new URL('../../../.env', import.meta.url))
  if (existsSync(file)) process.loadEnvFile(file)
  return parseEnv(process.env)
}
