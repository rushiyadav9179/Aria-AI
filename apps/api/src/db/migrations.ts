import { readdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'
import { MigrationError } from './pool.js'

const folder = new URL('../../migrations/', import.meta.url)
export async function migrations() {
  const names = (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort()
  return Promise.all(
    names.map(async (name, i) => {
      if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(name) || Number(name.slice(0, 3)) !== i + 1)
        throw new MigrationError('Migration order is invalid.')
      const sql = (await readFile(new URL(name, folder), 'utf8')).replaceAll('\r\n', '\n')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    }),
  )
}

// Caller owns one transaction. Only the isolated integration test supplies a different schema.
export async function migrate(client: PoolClient, schema = 'aria') {
  if (!/^(aria|aria_test_[a-f0-9]{32})$/.test(schema))
    throw new MigrationError('Invalid schema name.')
  const files = await migrations()
  await client.query('SELECT pg_advisory_xact_lock(87231401)')
  await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`)
  await client.query(`REVOKE ALL ON SCHEMA "${schema}" FROM PUBLIC`)
  await client.query(`SET LOCAL search_path TO "${schema}", pg_catalog, pg_temp`)
  await client.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
  )
  const { rows } = await client.query<{ name: string; checksum: string }>(
    'SELECT name,checksum FROM schema_migrations ORDER BY name',
  )
  for (const [i, row] of rows.entries()) {
    if (files[i]?.name !== row.name || files[i]?.checksum !== row.checksum)
      throw new MigrationError('Migration history differs from disk. No changes applied.')
  }
  const applied: string[] = []
  for (const file of files.slice(rows.length)) {
    await client.query(file.sql)
    await client.query('INSERT INTO schema_migrations(name,checksum) VALUES ($1,$2)', [
      file.name,
      file.checksum,
    ])
    applied.push(file.name)
  }
  return applied
}
