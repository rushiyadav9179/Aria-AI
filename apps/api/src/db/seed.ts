import { defaults } from '@aria/shared'
import type { PoolClient } from 'pg'
import { MigrationError } from './pool.js'

// Section 5 has one item and one value per order, including the combined bundle.
// The final column is a snapshot relative to the assessment's demo clock.
export const samples = [
  [
    'ORD-101',
    'Priya Sharma',
    '4321',
    'Vitamin C Serum (30ml)',
    69900,
    'Prepaid',
    'Out for Delivery',
    'BlueDart BD-982103. Expected by 6 PM today.',
  ],
  [
    'ORD-102',
    'Rahul Verma',
    '8890',
    'Hydrating Sunscreen SPF 50',
    49900,
    'Prepaid',
    'Delivered',
    'Delhivery DL-441029. Delivered 14 days ago.',
  ],
  [
    'ORD-103',
    'Ananya Patel',
    '1177',
    'Green Tea Face Wash + Toner',
    85000,
    'COD',
    'Processing',
    'Ordered 3 hours ago.',
  ],
  [
    'ORD-104',
    'Karan Mehta',
    '5602',
    'Night Repair Cream',
    125000,
    'Prepaid',
    'Delivered',
    'BlueDart BD-982377. Delivered 3 days ago.',
  ],
  [
    'ORD-105',
    'Sneha Iyer',
    '7345',
    'Skincare Gift Box',
    279900,
    'Prepaid',
    'Shipped',
    'Delhivery DL-441506. Expected in 2 days.',
  ],
  [
    'ORD-106',
    'Imran Khan',
    '2468',
    'Rose Toner (glass bottle)',
    45000,
    'COD',
    'Delivered',
    'Delivered yesterday.',
  ],
] as const

// Identify the exact Phase 3 fixtures, including both line and catalog prices.
const legacy = [
  [
    'ORD-103',
    'demo-c1',
    'Aditi Vale',
    '1177',
    'Processing',
    54800,
    1,
    [
      ['demo-p1', 'Cloud Cleanser', 1, 29900, 29900],
      ['demo-p2', 'Dew Gel', 1, 24900, 24900],
    ],
  ],
  [
    'ORD-104',
    'demo-c2',
    'Rohan Dev',
    '0832',
    'Shipped',
    49900,
    2,
    [['demo-p3', 'Day Veil', 1, 49900, 49900]],
  ],
  [
    'ORD-105',
    'demo-c3',
    'Mira Rao',
    '5421',
    'Delivered',
    53800,
    6,
    [['demo-p4', 'Rose Mist', 2, 26900, 26900]],
  ],
  [
    'ORD-106',
    'demo-c4',
    'Kiran Sethi',
    '6940',
    'Cancelled',
    59800,
    3,
    [['demo-p1', 'Cloud Cleanser', 2, 29900, 29900]],
  ],
]
export async function seed(db: PoolClient, reset = false) {
  if (reset) {
    // Refuse to wait behind a lookup, cancellation or another reset. PostgreSQL
    // retains these locks through COMMIT, including the tool audit write.
    await db.query(
      'LOCK TABLE orders, customers, products, order_items IN ACCESS EXCLUSIVE MODE NOWAIT',
    )
    const conflict = await db.query(
      `
      SELECT 1 FROM orders o LEFT JOIN order_items i ON i.order_ref=o.id
      WHERE (o.order_id=ANY($1) AND NOT o.assessment_fixture)
        OR (o.customer_id=ANY($2) AND o.customer_id <> 'assessment-c-' || o.order_id)
        OR (i.product_id=ANY($3) AND i.product_id <> 'assessment-p-' || o.order_id)
      LIMIT 1`,
      [
        samples.map(([id]) => id),
        samples.map(([id]) => 'assessment-c-' + id),
        samples.map(([id]) => 'assessment-p-' + id),
      ],
    )
    if (conflict.rowCount) throw new MigrationError('Fixture conflict.')
  } else {
    await db.query('SELECT pg_advisory_xact_lock(87231401)')
    await db.query(
      'LOCK TABLE orders, customers, products, order_items IN SHARE ROW EXCLUSIVE MODE',
    )
  }
  const { rows } = await db.query<{
    order_id: string
    assessment_fixture: boolean
    snapshot: unknown
  }>(
    `
 SELECT order_id,assessment_fixture,
 CASE WHEN o.created_at=o.updated_at AND payment IS NULL AND delivery_note IS NULL
 AND (cancelled_at IS NULL OR cancelled_at=ordered_at+interval '15 minutes')
 THEN jsonb_build_array(order_id,customer_id,c.name,phone_last4,status,total_paise,
 extract(epoch FROM (o.created_at-ordered_at))/86400,
 (SELECT jsonb_agg(jsonb_build_array(product_id,p.name,quantity,unit_price_paise,price_paise) ORDER BY product_id)
 FROM order_items JOIN products p ON p.id=product_id WHERE order_ref=o.id)) END snapshot
 FROM orders o JOIN customers c ON c.id=o.customer_id WHERE order_id=ANY($1)`,
    [samples.map((row) => row[0])],
  )
  const counts = { customers: 0, products: 0, orders: 0, items: 0, settings: 0 }
  for (const [id, name, suffix, item, value, payment, status, note] of samples) {
    const existing = rows.find((r) => r.order_id === id)
    if (existing?.assessment_fixture && !reset) continue
    if (
      existing &&
      !existing.assessment_fixture &&
      !legacy.some((row) => JSON.stringify(row) === JSON.stringify(existing.snapshot))
    )
      throw new MigrationError(
        'Fixture conflict for ' + id + '. No changes applied. Review runtime edits.',
      )
    const customer = 'assessment-c-' + id,
      product = 'assessment-p-' + id
    const inserted = reset
      ? await db.query(
          `WITH c AS (INSERT INTO customers(id,name,phone_last4) VALUES($1,$2,$3)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, phone_last4=excluded.phone_last4)
      INSERT INTO products(id,name,description,price_paise) VALUES($4,$5,'',$6)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,description='',price_paise=excluded.price_paise RETURNING id`,
          [customer, name, suffix, product, item, value],
        )
      : await db.query(
          `WITH c AS (INSERT INTO customers(id,name,phone_last4) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id)
 INSERT INTO products(id,name,description,price_paise) SELECT $4,$5,'',$6 FROM c ON CONFLICT DO NOTHING RETURNING id`,
          [customer, name, suffix, product, item, value],
        )
    if (!inserted.rowCount) throw new MigrationError('Fixture key conflict. No changes applied.')
    counts.customers++
    counts.products++
    const values = [id, customer, status, value, payment, note, id === 'ORD-103']
    const date = "CASE WHEN $7::boolean THEN now()-interval '3 hours' END"
    const result = existing
      ? await db.query(
          `UPDATE orders SET customer_id=$2,status=$3,total_paise=$4,payment=$5,delivery_note=$6,
 ordered_at=${date},cancelled_at=NULL,updated_at=clock_timestamp(),assessment_fixture=true WHERE order_id=$1 RETURNING id`,
          values,
        )
      : await db.query(
          `INSERT INTO orders(order_id,customer_id,status,total_paise,payment,delivery_note,ordered_at,assessment_fixture)
 VALUES($1,$2,$3,$4,$5,$6,${date},true) RETURNING id`,
          values,
        )
    const ref = result.rows[0].id
    if (existing) await db.query('DELETE FROM order_items WHERE order_ref=$1', [ref])
    else counts.orders++
    await db.query(
      'INSERT INTO order_items(order_ref,product_id,quantity,unit_price_paise) VALUES($1,$2,1,$3)',
      [ref, product, value],
    )
    counts.items++
  }
  if (reset) return counts
  const settings = await db.query(
    `INSERT INTO voice_settings(voice,speed,tone,language,response_length)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT(singleton) DO NOTHING`,
    [
      defaults.voice,
      defaults.speed,
      defaults.tone,
      defaults.language,
      defaults.responseLength === 'short' ? 'brief' : 'detailed',
    ],
  )
  counts.settings = settings.rowCount ?? 0
  return counts
}
