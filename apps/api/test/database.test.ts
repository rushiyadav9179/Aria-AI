import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Pool, PoolClient } from 'pg'
import { databaseUrl } from '../src/env.js'
import {
  acquire,
  closeDatabase,
  database,
  poolConfig,
  safeFailure,
  transaction,
} from '../src/db/pool.js'
import { migrate, migrations } from '../src/db/migrations.js'
import { repositories, toolMetadata } from '../src/db/repositories.js'
import { seed } from '../src/db/seed.js'

const example =
  'postgresql://sample:synthetic@db.invalid/sample?sslmode=require&channel_binding=require'
const client = (query = vi.fn()) =>
  Object.assign(new EventEmitter(), { query, release: vi.fn() }) as unknown as PoolClient
const pool = (connect = vi.fn()) => ({ connect }) as unknown as Pool
afterEach(async () => {
  await closeDatabase()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
describe('PostgreSQL configuration', () => {
  it('keeps strict TLS, explicit channel binding and bounded pooling', () => {
    const config = poolConfig(example)
    const url = new URL(config.connectionString!)
    expect(url.searchParams.get('sslmode')).toBe('verify-full')
    expect(url.searchParams.get('channel_binding')).toBe('require')
    expect(config.enableChannelBinding).toBe(true)
    expect(config.max).toBe(4)
    expect(config.connectionTimeoutMillis).toBeGreaterThan(0)
  })
  it.each([
    undefined,
    '',
    'invalid',
    example.replace('synthetic', '****'),
    example.replace('sslmode=require', 'sslmode=disable'),
    example + '&sslmode=disable',
    example + '&ssl=false',
    example.replace('postgresql:', 'https:'),
  ])('rejects malformed or unsafe URLs %#', (url) => {
    expect(() => databaseUrl(url)).toThrow(/DATABASE_URL/)
  })
  it('closes the lazy singleton exactly once without opening a connection', async () => {
    vi.stubEnv('DATABASE_URL', example)
    const db = database()
    const end = vi.spyOn(db, 'end')
    expect(database()).toBe(db)
    expect(db.totalCount).toBe(0)
    await closeDatabase()
    await closeDatabase()
    expect(end).toHaveBeenCalledTimes(1)
  })
  it('retries a cold start before any SQL runs', async () => {
    const handle = client()
    const connect = vi.fn().mockRejectedValueOnce({ code: '57P03' }).mockResolvedValue(handle)
    expect(await acquire(pool(connect), 1)).toBe(handle)
    expect(connect).toHaveBeenCalledTimes(2)
  })
  it('never retries invalid credentials or prints connection details', async () => {
    const error = { code: '28P01', message: example }
    const connect = vi.fn().mockRejectedValue(error)
    await expect(acquire(pool(connect))).rejects.toBe(error)
    expect(connect).toHaveBeenCalledOnce()
    expect(safeFailure(error)).not.toContain('synthetic')
    expect(safeFailure(Error(example))).not.toContain('synthetic')
  })
})
describe('transaction safety', () => {
  it('discards a checked-out connection lost between statements without replay', async () => {
    const handle = client()
    const work = vi.fn(async () => {
      handle.emit('error', Error('connection reset'))
    })
    await expect(transaction(work, pool(vi.fn().mockResolvedValue(handle)))).rejects.toThrow(
      'connection lost',
    )
    expect(handle.release).toHaveBeenCalledWith(true)
    expect(work).toHaveBeenCalledOnce()
    expect(handle.listenerCount('error')).toBe(0)
  })
  it('commits once and releases the client', async () => {
    const query = vi.fn(),
      handle = client(query)
    await transaction(async () => 1, pool(vi.fn().mockResolvedValue(handle)))
    expect(query.mock.calls.map((call) => call[0])).toEqual([
      expect.stringMatching(/^BEGIN; SET LOCAL .*search_path TO "aria"/),
      'COMMIT',
    ])
    expect(handle.release).toHaveBeenCalledOnce()
  })
  it('rolls back once without replaying a failed operation', async () => {
    const query = vi.fn(),
      handle = client(query),
      work = vi.fn().mockRejectedValue(Error('failed'))
    await expect(transaction(work, pool(vi.fn().mockResolvedValue(handle)))).rejects.toThrow(
      'failed',
    )
    expect(query).toHaveBeenLastCalledWith('ROLLBACK')
    expect(handle.release).toHaveBeenCalledWith(false)
    expect(work).toHaveBeenCalledOnce()
  })
  it('discards a broken connection when rollback fails', async () => {
    const handle = client(vi.fn().mockRejectedValue(Error('lost')))
    await expect(
      transaction(async () => 0, pool(vi.fn().mockResolvedValue(handle))),
    ).rejects.toThrow('lost')
    expect(handle.release).toHaveBeenCalledWith(true)
  })
  it('tracks migrations in order, skips existing entries and detects changed history', async () => {
    const files = await migrations()
    const history: { name: string; checksum: string }[] = []
    const query = vi.fn(async (sql: string, args: string[]) => {
      if (sql.startsWith('INSERT INTO schema_migrations'))
        history.push({ name: args[0]!, checksum: args[1]! })
      return { rows: history }
    })
    const handle = client(query)
    expect(await migrate(handle)).toEqual(files.map((f) => f.name))
    expect(await migrate(handle)).toEqual([])
    expect(history).toHaveLength(4)
    history[0]!.checksum = 'changed'
    await expect(migrate(handle)).rejects.toThrow(/history/)
    await expect(migrate(handle, 'public')).rejects.toThrow(/schema/)
  })
  it('skips line inserts on conflicts without updates or deletes', async () => {
    const query = vi.fn(async (sql: string, values: string[][]) => ({
      rows: sql.includes('snapshot')
        ? values[0]!.map((order_id) => ({ order_id, assessment_fixture: true }))
        : [],
      rowCount: 0,
    }))
    expect(await seed(client(query))).toEqual({
      customers: 0,
      products: 0,
      orders: 0,
      items: 0,
      settings: 0,
    })
    for (const [sql] of query.mock.calls)
      expect(sql).not.toMatch(/UPDATE|DELETE|INSERT INTO order_items/)
  })
})
describe('typed repositories', () => {
  it('rejects malformed identities before performing SQL and preserves leading zeros', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    const repo = repositories(client(query))
    expect(await repo.orders.verified("ORD-103' OR TRUE --", '1234')).toBeNull()
    expect(await repo.orders.verified('ORD-103', '00000')).toBeNull()
    expect(query).not.toHaveBeenCalled()
    expect(await repo.orders.verified('ORD-104', '0000')).toBeNull()
    expect(query).toHaveBeenCalledWith(expect.stringContaining('phone_last4=$2'), [
      'ORD-104',
      '0000',
    ])
  })
  it('guards changes with expected status in one parameterized update', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    expect(
      await repositories(client(query)).orders.compareAndSet('ORD-103', 'Processing', 'Cancelled'),
    ).toBeNull()
    expect(query).toHaveBeenCalledOnce()
    expect(query).toHaveBeenCalledWith(expect.stringContaining('status=$2'), [
      'ORD-103',
      'Processing',
      'Cancelled',
    ])
  })
  it('keeps only boolean facts about tool input and response', () => {
    const log = toolMetadata({
      toolName: 'get_order_details',
      status: 'failure',
      durationMs: 5,
      args: { order_id: 'private', phone_digits: 'private', nested: { sensitive: true } },
      result: { verified: false, secret: 'private' },
    })
    expect(log.arguments).toEqual({ hasOrderId: true, hasPhoneDigits: true })
    expect(log.result).toEqual({ verified: false })
    expect(JSON.stringify(log)).not.toContain('private')
  })
})
