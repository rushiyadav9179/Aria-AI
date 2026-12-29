import { defaults } from '@aria/shared'
import { Settings, settingsStore } from '../src/settings.js'
import { createApp } from '../src/app.js'
import { parseEnv } from '../src/env.js'
import request from 'supertest'
// Two independent commits are necessary to observe a real row-lock race.
// Only this run's generated schema is used, then removed in finally.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { migrate } from '../src/db/migrations.js'
import { transaction, closeDatabase, safeFailure } from '../src/db/pool.js'
import { seed, samples } from '../src/db/seed.js'
import { repositories } from '../src/db/repositories.js'
import { createStore, type Store } from '../src/intelligence/store.js'
import { ToolSession } from '../src/intelligence/executor.js'

const schema = 'aria_test_' + randomUUID().replaceAll('-', '')
const within = async <T>(fn: (db: PoolClient) => Promise<T>, measure?: (ms: number) => void) =>
  transaction(
    async (db) => {
      await db.query(`SET LOCAL search_path TO "${schema}",pg_catalog,pg_temp`)
      assert.equal((await db.query('SELECT current_schema() AS s')).rows[0].s, schema)
      return fn(db)
    },
    undefined,
    false,
    measure,
  )

let waiting = 0
let release!: () => void
const barrier = new Promise<void>((resolve) => {
  release = resolve
})
let racing = false
const raceStore = createStore(schema, async () => {
  if (++waiting === 2) release()
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('barrier')), 12000)
    void barrier.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
})
const liveStore = createStore(schema)
const store: Store = async (request) => {
  const response = await (racing && request.operation.kind === 'cancel' ? raceStore : liveStore)(
    request,
  )
  const { acquireMs, queryMs, durationMs } = response
  console.info(
    request.name,
    response.result.outcome,
    'pool/query/total ms',
    ...[acquireMs, queryMs, durationMs].map(Math.round),
  )
  return response
}
const order_id = 'ORD-103'
async function lookup(session: ToolSession, id = order_id, digits = '1177', cancel = false) {
  session.input((cancel ? 'Cancel ' : 'Track ') + id + ' my phone digits are ' + digits, true)
  return session.execute({
    name: 'get_order_details',
    args: { order_id: id, phone_digits: digits },
    id: randomUUID(),
  })
}
async function prepare() {
  const session = new ToolSession(store)
  assert.equal(
    (await lookup(session, order_id, '1177', true)).result.outcome,
    'confirmation_required',
  )
  session.output('Should I cancel order ORD-103?')
  session.endTurn()
  session.input('Yes.', true)
  return session
}
const cancel = (s: ToolSession) =>
  s.execute({ name: 'cancel_order', id: 'confirm', args: { order_id } })
let stage = 'setup'
async function run() {
  assert.match(schema, /^aria_test_[a-f0-9]{32}$/)
  let created = false
  try {
    await transaction(async (db) => {
      assert.equal(
        (await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1', [schema])).rowCount,
        0,
      )
      await migrate(db, schema)
      await seed(db)
    })
    created = true
    stage = 'isolated settings persistence'
    const config = parseEnv({})
    const log = (line: string) => console.info('Settings API ms', JSON.parse(line).durationMs)
    const api = request(createApp(config, log, new Settings(settingsStore(schema))))
    const path = '/api/settings/voice'
    const loaded = await api.get(path).set('Origin', config.WEB_ORIGIN).expect(200)
    const changes = {
      voice: 'Aoede',
      speed: 0.7,
      tone: 'Empathetic',
      language: 'Hindi',
      responseLength: 'detailed',
      customInstructions: 'Avoid jargon.',
    } as const
    const updated = await api
      .patch(path)
      .set('Origin', config.WEB_ORIGIN)
      .send({ changes, revision: loaded.body.data.revision })
      .expect(200)
    assert.deepEqual(await settingsStore(schema).get(), {
      ...changes,
      revision: updated.body.data.revision,
    })
    const begin = performance.now()
    const reset = await settingsStore(schema).update(updated.body.data.revision, defaults)
    console.info('Settings database transaction ms', Math.round(performance.now() - begin))
    assert.deepEqual(reset, { ...defaults, revision: reset?.revision })
    stage = 'fixture verification'
    await within(async (db) => {
      for (const [id, name, digits, item, value, payment, status, note] of samples) {
        const row = await repositories(db).orders.verified(id, digits)
        assert.ok(row)
        assert.deepEqual(
          [row.customer_name, row.total_paise, row.payment, row.status, row.delivery_note],
          [name, value, payment, status, note],
        )
        assert.deepEqual(row.items, [{ name: item, quantity: 1, price_paise: value }])
      }
    })
    stage = 'leading zero and denial'
    await within(async (db) => {
      await db.query(
        "UPDATE customers SET phone_last4='0012' WHERE id=(SELECT customer_id FROM orders WHERE order_id='ORD-102')",
      )
    })
    assert.equal(
      (await lookup(new ToolSession(store), 'ORD-102', '0012')).result.outcome,
      'lookup_success',
    )
    for (const [id, d] of [
      ['ORD-999', '1177'],
      ['ORD-103', '9999'],
    ]) {
      assert.equal(
        (await lookup(new ToolSession(store), id, d)).result.outcome,
        'verification_failed',
      )
    }
    stage = 'non-processing'
    for (const [id, d] of [
      ['ORD-101', '4321'],
      ['ORD-104', '5602'],
      ['ORD-105', '7345'],
    ]) {
      assert.equal(
        (await lookup(new ToolSession(store), id, d, true)).result.outcome,
        'cancellation_not_allowed',
      )
    }
    stage = 'handoff'
    const handoff = new ToolSession(store)
    assert.equal((await lookup(handoff)).result.outcome, 'lookup_success')
    handoff.endTurn()
    handoff.input('I want a human', true)
    const sent = await handoff.execute({
      name: 'transfer_to_human',
      args: { reason: 'requested' },
      id: 'human',
    })
    assert.equal(sent.result.simulated, true)
    assert.equal(sent.handoff?.order, order_id)
    assert.equal(sent.handoff?.customer, samples[2][1])
    assert.ok(!JSON.stringify(sent.result).includes(samples[2][1]))
    stage = 'runtime conflict and status change'
    const stale = await prepare()
    await within(async (db) => {
      await db.query(
        "UPDATE orders SET status='Shipped',updated_at=clock_timestamp() WHERE order_id='ORD-103'",
      )
      await db.query('SAVEPOINT edit')
      await db.query("UPDATE orders SET assessment_fixture=false WHERE order_id='ORD-103'")
      await assert.rejects(seed(db), /Fixture conflict/)
      await db.query('ROLLBACK TO SAVEPOINT edit')
    })
    assert.equal((await cancel(stale)).result.outcome, 'cancellation_not_allowed')
    // Only inside this disposable schema, restore a Processing fixture for the race.
    await within(async (db) => {
      await db.query(
        "UPDATE orders SET status='Processing',updated_at=clock_timestamp() WHERE order_id='ORD-103'",
      )
    })
    const changed = await prepare()
    await within(async (db) => {
      await db.query("UPDATE orders SET updated_at=clock_timestamp() WHERE order_id='ORD-103'")
    })
    assert.equal((await cancel(changed)).result.outcome, 'verification_incomplete')
    stage = 'race'
    const a = await prepare(),
      b = await prepare()
    racing = true
    const both = await Promise.allSettled([cancel(a), cancel(b)])
    racing = false
    assert.deepEqual(
      both.map((row) => (row.status === 'fulfilled' ? row.value.result.outcome : 'error')).sort(),
      ['already_cancelled', 'cancelled'],
    )
    assert.equal((await cancel(a)).result.outcome, 'duplicate')
    stage = 'reconnected read'
    assert.equal((await lookup(new ToolSession(store))).result.status, 'Cancelled')
    assert.equal(
      (await lookup(new ToolSession(store), order_id, '1177', true)).result.outcome,
      'already_cancelled',
    )
    stage = 'audit'
    await within(async (db) => {
      const { rows } = await db.query(
        'SELECT tool_name,session_id,correlation_id,outcome,error_category,status,duration_ms,sanitized_arguments,sanitized_result,handoff_reason FROM tool_execution_logs',
      )
      assert.equal(rows.filter((r) => r.outcome === 'cancelled').length, 1)
      assert.equal(rows.filter((r) => r.handoff_reason === 'requested').length, 1)
      assert.equal(rows.filter((r) => r.error_category === 'verification_failed').length, 2)
      for (const row of rows) {
        assert.ok(row.session_id && row.correlation_id && row.duration_ms >= 0)
        assert.deepEqual(Object.keys(row.sanitized_arguments).sort(), [
          'hasOrderId',
          'hasPhoneDigits',
        ])
        assert.deepEqual(Object.keys(row.sanitized_result), ['verified'])
      }
    })
    stage = 'sequential cancellation timing'
    await within(async (db) => {
      await db.query(
        "UPDATE orders SET status='Processing',updated_at=clock_timestamp() WHERE order_id='ORD-104'",
      )
    })
    const solo = new ToolSession(store)
    assert.equal(
      (await lookup(solo, 'ORD-104', '5602', true)).result.outcome,
      'confirmation_required',
    )
    solo.output('Should I cancel order ORD-104?')
    solo.endTurn()
    solo.input('yes', true)
    assert.equal(
      (await solo.execute({ name: 'cancel_order', args: { order_id: 'ORD-104' }, id: 'solo' }))
        .result.outcome,
      'cancelled',
    )
  } finally {
    if (created) {
      await transaction(async (db) => {
        await db.query(`DROP SCHEMA "${schema}" CASCADE`)
      })
      await transaction(async (db) => {
        assert.equal(
          (await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1', [schema])).rowCount,
          0,
        )
      })
      console.info('Isolated concurrency schema removed.')
    }
  }
  console.info('Concurrent tool integration passed.')
}
run()
  .catch((e: unknown) => {
    console.error('Tool integration failed during ' + stage + '. ' + safeFailure(e))
    process.exitCode = 1
  })
  .finally(closeDatabase)
