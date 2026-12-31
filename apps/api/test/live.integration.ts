import { analyticsStore } from '../src/analytics.js'
import { historyStore } from '../src/history.js'
import { analyze, sentiment } from '../src/analysis.js'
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
    const config = parseEnv({ MANAGER_ACCESS_CODE: 'test-only-access' })
    const log = (line: string) => console.info('API ms', JSON.parse(line).durationMs)
    const api = request(createApp(config, log, new Settings(settingsStore(schema))))
    const path = '/api/settings/voice'
    const loaded = await api
      .get(path)
      .set('Authorization', 'Bearer test-only-access')
      .set('Origin', config.WEB_ORIGIN)
      .expect(200)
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
      .set('Authorization', 'Bearer test-only-access')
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
    stage = 'empty analytics'
    const stats = analyticsStore(schema)
    const empty = await stats('all')
    assert.equal(empty.total, 0)
    assert.equal(empty.tools.successRate, null)
    assert.equal(empty.averageMs, null)
    assert.equal(empty.resolutionRate, null)
    stage = 'history'
    const history = historyStore(schema)
    const session = randomUUID(),
      call = randomUUID()
    const stamp = new Date()
    const measure = async <T>(label: string, task: () => Promise<T>) => {
      const now = performance.now()
      const result = await task()
      console.info('History', label, 'ms', +(performance.now() - now).toFixed(3))
      return result
    }
    const { voice, speed, tone, language, responseLength } = defaults
    await measure('create', () =>
      history.create(call, session, stamp, {
        voice,
        speed,
        tone,
        language,
        responseLength,
        customized: false,
      }),
    )
    const line = {
      speaker: 'customer' as const,
      text: 'Cancel order, phone digits are five six zero two',
      seq: 0,
      at: stamp.toISOString(),
      interrupted: false,
    }
    await measure('append', () =>
      history.append(call, [
        line,
        line,
        { ...line, seq: 1, speaker: 'aria', text: 'Should I cancel this order?' },
      ]),
    )
    const solo = new ToolSession((req) => store({ ...req, callId: call, session }))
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
    assert.equal(
      await measure('finish', () => history.finish(call, 'manual', new Date(), false)),
      true,
    )
    assert.equal(await history.finish(call, 'disconnect', new Date(), false), false)
    assert.equal(await measure('process', () => history.process(call)), true)
    assert.equal(await history.process(call), false)
    const routes = request(createApp(config, log, new Settings(settingsStore(schema)), history))
    const get = (suffix: string) =>
      routes
        .get('/api/calls' + suffix)
        .set('Authorization', 'Bearer test-only-access')
        .set('Origin', config.WEB_ORIGIN)
        .expect(200)
    stage = 'history list'
    const list = await measure('list', () =>
      get(
        '?outcome=Cancelled&intent=Cancel%20order&language=English&sentiment=Neutral&size=1&q=ORD-104&date=' +
          stamp.toISOString().slice(0, 10),
      ),
    )
    assert.equal(list.body.data.rows[0].count, 2)
    assert.equal(list.body.data.rows[0].lines, undefined)
    stage = 'history detail'
    const detail = (await measure('detail', () => get('/' + call))).body.data
    assert.equal(detail.lines.length, 2)
    assert.equal(detail.tools.length, 2)
    assert.equal(detail.tools[1].outcome, 'cancelled')
    assert.equal(detail.order, 'ORD-104')
    assert.equal(detail.reason, 'manual')
    assert.doesNotMatch(JSON.stringify(detail.lines), /five|5602/)
    assert.equal(
      await within(
        async (db) =>
          (
            await db.query(
              'SELECT count(*) FROM transcripts WHERE call_id=$1 AND content LIKE $2',
              [call, '%five%'],
            )
          ).rows[0].count,
      ),
      '0',
    )
    await measure('summary and classification', async () =>
      analyze(detail.lines, detail.tools, 'manual'),
    )
    await measure('sentiment', async () => sentiment(detail.lines[0].text))
    stage = 'history handoff'
    const other = randomUUID(),
      second = randomUUID()
    await history.create(other, second, new Date(), {
      voice,
      speed,
      tone,
      language,
      responseLength,
      customized: false,
    })
    const another = new ToolSession((req) => store({ ...req, callId: other, session: second }))
    await lookup(another, 'ORD-103', '9999')
    another.endTurn()
    another.input('I need a human', true)
    await another.execute({
      name: 'transfer_to_human',
      args: { reason: 'requested' },
      id: 'handoff',
    })
    await history.finish(other, 'silence', new Date(), false)
    await history.process(other)
    const data = await history.detail(other)
    assert.equal(data?.tools[0]?.status, 'failure')
    assert.equal(data?.simulated, true)
    assert.equal(data?.verified, false)
    assert.equal(data?.lines.length, 0)
    assert.equal((await get('?size=1&page=2')).body.data.rows[0].id, call)
    console.info('History persistence passed.')
    stage = 'analytics'
    const all = await stats('all')
    assert.equal(all.total, 2)
    assert.equal(all.escalationRate, 50)
    assert.equal(all.resolutionRate, 0)
    assert.deepEqual(all.tools, { success: 3, failure: 1, successRate: 75, failureRate: 25 })
    assert.equal(all.followUp.Escalated, 1)
    await within(async (db) => {
      await db.query(`INSERT INTO call_records(session_id,started_at,ended_at,status,outcome,sentiment,intent,language)
 SELECT gen_random_uuid(),at,at+interval '1 minute','ended',result,'Positive','Shipping','Hindi'
 FROM (VALUES (6,'Resolved'),(7,'Unknown'),(29,'Unresolved'),(30,'Resolved')) v(age,result)
 CROSS JOIN LATERAL (SELECT ((now() AT TIME ZONE 'UTC')::date-age)::timestamp AT TIME ZONE 'UTC' AS at) d`)
    })
    const week = await stats('7d')
    assert.equal(week.total, 3)
    assert.equal(week.daily.length, 7)
    assert.equal(week.daily[0]?.calls, 1)
    assert.equal(week.daily[1]?.calls, 0)
    assert.equal(week.resolutionRate, 33.3)
    assert.equal(week.languages.Hindi, 1)
    assert.equal(week.sentiments.Positive, 1)
    const month = await stats('30d')
    assert.equal(month.total, 5)
    assert.equal(month.known, 4)
    assert.equal(month.resolutionRate, 25)
    assert.equal(month.intents.Shipping, 3)
    assert.equal((await stats('all')).total, 6)
    assert.equal((await stats('today')).daily.length, 1)
    console.info('Isolated analytics passed.')
    stage = 'isolated reset, lock exclusion and retained history'
    const prefs = await settingsStore(schema).get()
    const resetApi = request(
      createApp(config, log, new Settings(settingsStore(schema)), history, stats, () =>
        within((db) => seed(db, true)),
      ),
    )
    const restore = () =>
      resetApi
        .post('/api/manager/reset')
        .set('Authorization', 'Bearer test-only-access')
        .set('Origin', config.WEB_ORIGIN)
        .send({ confirm: true })
    await within(async (db) => {
      await db.query('SELECT 1 FROM orders LIMIT 1')
      await restore().expect(409)
    })
    assert.equal((await lookup(new ToolSession(store))).result.status, 'Cancelled')
    await restore().expect(200)
    await within(async (db) => {
      for (const [id, name, digits, item, value, payment, status, note] of samples) {
        const row = await repositories(db).orders.verified(id, digits)
        assert.ok(row)
        assert.deepEqual(
          [
            row.customer_name,
            row.total_paise,
            row.payment,
            row.status,
            row.delivery_note,
            row.cancelled_at,
          ],
          [name, value, payment, status, note, null],
        )
        assert.deepEqual(row.items, [{ name: item, quantity: 1, price_paise: value }])
      }
    })
    assert.deepEqual(await settingsStore(schema).get(), prefs)
    assert.deepEqual(await history.detail(other), data)
    assert.equal((await history.detail(call))?.tools[1]?.outcome, 'cancelled')
    assert.equal((await lookup(new ToolSession(store))).result.status, 'Processing')
    const beforeReset = await prepare()
    await restore().expect(200)
    assert.equal((await cancel(beforeReset)).result.outcome, 'verification_incomplete')
    assert.equal((await lookup(new ToolSession(store))).result.status, 'Processing')
    stage = 'confirmed identifier verification'
    for (const digits of ['1177', '9999']) {
      const caller = new ToolSession(store)
      caller.input('Track my order ORT103. My phone number digits are ' + digits, true)
      caller.output('Did you mean ORD-103?')
      caller.endTurn()
      caller.input('Yes', true)
      const checked = await caller.execute({
        name: 'get_order_details',
        args: { order_id, phone_digits: digits },
      })
      assert.equal(checked.result.verified, digits === '1177')
      assert.equal(checked.result.status, digits === '1177' ? 'Processing' : undefined)
    }
    console.info('Reset, conflict, retention and confirmed identifier checks passed.')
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
