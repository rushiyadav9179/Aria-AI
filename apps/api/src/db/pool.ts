import { Pool, type PoolClient, type PoolConfig } from 'pg'
import { setTimeout as wait } from 'node:timers/promises'
import { databaseUrl, loadConfig } from '../env.js'

export function poolConfig(value: string | undefined): PoolConfig {
  const url = databaseUrl(value)
  // Pin certificate and host checks even if pg changes its sslmode=require defaults.
  if (url.searchParams.get('sslmode') === 'require') url.searchParams.set('sslmode', 'verify-full')
  return {
    connectionString: url.href,
    enableChannelBinding: true,
    max: 4,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 12000,
    query_timeout: 30000,
    allowExitOnIdle: true,
  }
}
let shared: Pool | undefined
export function database() {
  if (!shared) {
    shared = new Pool(poolConfig(loadConfig().DATABASE_URL))
    shared.on('error', () => console.warn('Idle PostgreSQL connection lost.'))
  }
  return shared
}
export async function closeDatabase() {
  const pool = shared
  shared = undefined
  await pool?.end()
}

function code(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
}
export function safeFailure(error: unknown) {
  const state = code(error)
  if (error instanceof Error && /^(Missing|Invalid) DATABASE_URL/.test(error.message))
    return 'Check DATABASE_URL in the root .env. Supply an unmasked PostgreSQL URL with TLS.'
  if (state === '28P01' || state === '28000')
    return 'PostgreSQL authentication failed. Check the role and password.'
  if (state === '42501') return 'Insufficient PostgreSQL privileges for this operation.'
  if (state === '42P01' || state === '3F000')
    return 'Schema unavailable. Run db:migrate before seeding.'
  if (state.startsWith('23'))
    return 'PostgreSQL rejected a data constraint. Transaction rolled back.'
  if (error instanceof MigrationError) return error.message
  return 'Database operation failed. Check connectivity, TLS and database availability before retrying.'
}
export class MigrationError extends Error {}

// Retry acquisition only. Replaying a failed write or an ambiguous COMMIT could duplicate work.
export async function acquire(pool: Pick<Pool, 'connect'>, pause = 500) {
  try {
    return await pool.connect()
  } catch (error) {
    if (
      !['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', '57P03', '08001', '08006'].includes(
        code(error),
      ) &&
      !(
        error instanceof Error &&
        /timeout exceeded when trying to connect|connection timeout/i.test(error.message)
      )
    )
      throw error
    await wait(pause)
    return pool.connect()
  }
}
export async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
  pool = database(),
  rollbackOnly = false,
) {
  const client = await acquire(pool)
  let discard = false
  try {
    await client.query('BEGIN')
    await client.query(
      "SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '20s'; SET LOCAL search_path TO aria, pg_catalog, pg_temp",
    )
    const result = await work(client)
    await client.query(rollbackOnly ? 'ROLLBACK' : 'COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    client.release(discard)
  }
}
