// Explicit only. Vitest does not discover this file. All writes use one rollback-only transaction.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { migrate } from '../src/db/migrations.js'
import { transaction, closeDatabase, database, safeFailure } from '../src/db/pool.js'
import { repositories } from '../src/db/repositories.js'
import { seed } from '../src/db/seed.js'

let stage = 'connect'
const schema = 'aria_test_' + randomUUID().replaceAll('-', '')
async function constraint(db: PoolClient, sql: string, state: string, values: unknown[] = []) {
  stage = 'constraint ' + state + ' on ' + sql.split(' ')[sql.startsWith('DELETE') ? 2 : 1]
  await db.query('SAVEPOINT constraint_test')
  try {
    await assert.rejects(db.query(sql, values), (e: unknown) => {
      const actual = e && typeof e === 'object' && 'code' in e ? String(e.code) : ''
      if (/^[A-Z0-9]{5}$/.test(actual)) stage += ' received ' + actual
      return actual === state
    })
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT constraint_test')
    await db.query('RELEASE SAVEPOINT constraint_test')
  }
}
async function run() {
  const pool = database()
  await transaction(
    async (db) => {
      stage = 'isolated migration'
      assert.equal(
        (await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1', [schema])).rowCount,
        0,
      )
      assert.equal((await migrate(db, schema)).length, 4)
      assert.deepEqual(await migrate(db, schema), [])
      assert.equal((await db.query('SELECT current_schema() AS name')).rows[0].name, schema)
      assert.equal((await db.query('SELECT name FROM schema_migrations')).rowCount, 4)
      stage = 'initial seed'
      assert.deepEqual(await seed(db), {
        customers: 6,
        products: 6,
        orders: 6,
        items: 6,
        settings: 1,
      })
      const repo = repositories(db)
      stage = 'verification and line totals'
      const order = await repo.orders.verified('ORD-103', '1177')
      assert.ok(order)
      assert.equal(order.status, 'Processing')
      assert.ok(await repo.customers.get(order.customer_id))
      assert.ok(await repo.customers.verify(order.customer_id, '1177'))
      assert.equal(await repo.customers.verify(order.customer_id, '9999'), false)
      assert.equal(await repo.orders.verified('ORD-103', '9999'), null)
      assert.equal(await repo.orders.verified('ORD-999', '1177'), null)
      assert.equal(await repo.orders.verified('invalid', '1177'), null)
      assert.equal((await repo.orders.verified('ORD-104', '5602'))?.status, 'Delivered')
      const items = await repo.orderItems.list(order.order_id)
      assert.equal(
        items.reduce((sum, i) => sum + i.quantity * i.unit_price_paise, 0),
        order.total_paise,
      )
      assert.equal((await repo.products.list()).length, 6)
      assert.ok(await repo.products.get(items[0]!.product_id))
      stage = 'atomic update and non-destructive seed'
      const cancelled = await repo.orders.compareAndSet(order.order_id, 'Processing', 'Cancelled')
      assert.ok(cancelled?.cancelled_at)
      assert.equal(await repo.orders.compareAndSet(order.order_id, 'Processing', 'Shipped'), null)
      assert.equal(await repo.orders.compareAndSet(order.order_id, 'Cancelled', 'Processing'), null)
      const original = await repo.voiceSettings.get()
      assert.ok(original)
      const changed = {
        speed: 0.8,
        customInstructions: 'Use simple words.',
      }
      const saved = await repo.voiceSettings.update(original.revision, changed)
      assert.ok(saved)
      assert.deepEqual(saved, { ...original, ...changed, revision: saved.revision })
      assert.notEqual(saved.revision, original.revision)
      assert.equal(await repo.voiceSettings.update(original.revision, { speed: 1 }), null)
      await db.query('UPDATE products SET price_paise=$1 WHERE id=$2', [
        12345,
        items[0]!.product_id,
      ])
      await db.query('UPDATE customers SET name=$1 WHERE id=$2', ['Test edit', order.customer_id])
      assert.deepEqual(await seed(db), {
        customers: 0,
        products: 0,
        orders: 0,
        items: 0,
        settings: 0,
      })
      assert.deepEqual(await repo.orders.get(order.order_id), cancelled)
      assert.deepEqual(await repo.orderItems.list(order.order_id), items)
      assert.equal((await repo.customers.get(order.customer_id))?.name, 'Test edit')
      assert.equal((await repo.products.get(items[0]!.product_id))?.price_paise, 12345)
      assert.deepEqual(await repo.voiceSettings.get(), saved)
      stage = 'call, transcript and tool repositories'
      const call = await repo.calls.create('Hindi')
      assert.equal((await repo.calls.update(call.id, { status: 'speaking' }))?.status, 'speaking')
      await repo.transcripts.insert(call.id, {
        speaker: 'customer',
        sequence: 0,
        content: "Synthetic customer's question",
      })
      await repo.transcripts.insert(call.id, {
        speaker: 'aria',
        sequence: 1,
        content: 'Test reply',
      })
      const logId = await repo.logs.insert(call.id, {
        toolName: 'get_order_details',
        status: 'success',
        durationMs: 3,
        args: { order_id: 'ORD-103', phone_digits: '1177', nested: { private: 'omit' } },
        result: { verified: true, secret: 'omit' },
      })
      const log = (
        await db.query(
          'SELECT sanitized_arguments,sanitized_result FROM tool_execution_logs WHERE id=$1',
          [logId],
        )
      ).rows[0]
      assert.deepEqual(log, {
        sanitized_arguments: { hasOrderId: true, hasPhoneDigits: true },
        sanitized_result: { verified: true },
      })
      const metrics = { firstText: 80, provider: 250, total: 310, buffer: 60, gaps: 0, backlog: 0 }
      const ended = await repo.calls.update(call.id, {
        status: 'ended',
        language: 'Hinglish',
        summary: 'Test',
        outcome: 'answered',
        sentiment: 'neutral',
        metrics,
      })
      assert.ok(ended?.ended_at && Number(ended.duration_ms) >= 0)
      assert.deepEqual(ended.latency_metrics, metrics)
      assert.equal(await repo.calls.update(call.id, { status: 'thinking' }), null)
      stage = 'foreign keys, uniqueness, validation and rollback'
      await constraint(db, 'UPDATE products SET price_paise=-1', '23514')
      await constraint(db, 'UPDATE order_items SET quantity=0', '23514')
      await constraint(db, "UPDATE orders SET status='Cancelled',cancelled_at=NULL", '23514')
      await constraint(db, 'UPDATE voice_settings SET speed=2', '23514')
      // PostgreSQL 18 distinguishes RESTRICT from a missing referenced row.
      const major = Number((await db.query('SHOW server_version_num')).rows[0].server_version_num)
      await constraint(
        db,
        'DELETE FROM customers WHERE id=$1',
        major >= 180000 ? '23001' : '23503',
        [order.customer_id],
      )
      await constraint(db, "UPDATE orders SET customer_id='not-a-customer'", '23503')
      await constraint(db, 'UPDATE transcripts SET sequence_no=0', '23505')
      await constraint(
        db,
        `UPDATE tool_execution_logs SET sanitized_result='{"unexpected":true}'`,
        '23514',
      )
      stage = 'cascade rollback'
      await db.query('SAVEPOINT change_test')
      await db.query('DELETE FROM call_records WHERE id=$1', [call.id])
      assert.equal((await db.query('SELECT id FROM transcripts')).rowCount, 0)
      assert.equal((await db.query('SELECT id FROM tool_execution_logs')).rowCount, 0)
      await db.query('ROLLBACK TO SAVEPOINT change_test')
      assert.equal((await db.query('SELECT id FROM transcripts')).rowCount, 2)
    },
    pool,
    true,
  )
  stage = 'rollback confirmation'
  assert.equal(
    (await pool.query('SELECT 1 FROM pg_namespace WHERE nspname=$1', [schema])).rowCount,
    0,
  )
  console.info('Database integration checks passed. Isolated schema rollback confirmed.')
}
run()
  .finally(closeDatabase)
  .catch((err: unknown) => {
    console.error('Integration check failed during ' + stage + '. ' + safeFailure(err))
    process.exitCode = 1
  })
