import type { PoolClient } from 'pg'

const customers = [
  ['demo-c1', 'Aditi Vale', '1177'],
  ['demo-c2', 'Rohan Dev', '0832'],
  ['demo-c3', 'Mira Rao', '5421'],
  ['demo-c4', 'Kiran Sethi', '6940'],
] as const
const products = [
  ['demo-p1', 'Cloud Cleanser', 'Gentle facial cleanser, 100 ml', 29900],
  ['demo-p2', 'Dew Gel', 'Lightweight moisturising gel, 50 ml', 24900],
  ['demo-p3', 'Day Veil', 'Daily sunscreen, 50 ml', 49900],
  ['demo-p4', 'Rose Mist', 'Facial mist, 75 ml', 26900],
] as const
const orders = [
  [
    'ORD-103',
    'demo-c1',
    'Processing',
    1,
    [
      ['demo-p1', 1],
      ['demo-p2', 1],
    ],
  ],
  ['ORD-104', 'demo-c2', 'Shipped', 2, [['demo-p3', 1]]],
  ['ORD-105', 'demo-c3', 'Delivered', 6, [['demo-p4', 2]]],
  ['ORD-106', 'demo-c4', 'Cancelled', 3, [['demo-p1', 2]]],
] as const

export async function seed(client: PoolClient) {
  await client.query('SELECT pg_advisory_xact_lock(87231401)')
  const counts = { customers: 0, products: 0, orders: 0, items: 0, settings: 0 }
  for (const customer of customers) {
    const result = await client.query(
      'INSERT INTO customers(id,name,phone_last4) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING',
      [...customer],
    )
    counts.customers += result.rowCount ?? 0
  }
  for (const product of products) {
    const result = await client.query(
      'INSERT INTO products(id,name,description,price_paise) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
      [...product],
    )
    counts.products += result.rowCount ?? 0
  }
  for (const [id, customer, status, days, items] of orders) {
    // Only add lines when this transaction created their parent. Never repair edited orders.
    const lines = items.map(([sku, qty]) => ({
      sku,
      qty,
      price: products.find((p) => p[0] === sku)![3],
    }))
    const total = lines.reduce((sum, line) => sum + line.qty * line.price, 0)
    const result = await client.query<{ id: string }>(
      `INSERT INTO orders(order_id,customer_id,status,total_paise,ordered_at,cancelled_at)
      VALUES($1,$2,$3,$4,now()-$5::integer*interval '1 day',
        CASE WHEN $3='Cancelled' THEN now()-$5::integer*interval '1 day'+interval '15 minutes' END)
      ON CONFLICT(order_id) DO NOTHING RETURNING id`,
      [id, customer, status, total, days],
    )
    const created = result.rows[0]
    if (!created) continue
    counts.orders++
    for (const line of lines) {
      await client.query(
        'INSERT INTO order_items(order_ref,product_id,quantity,unit_price_paise) VALUES($1,$2,$3,$4)',
        [created.id, line.sku, line.qty, line.price],
      )
      counts.items++
    }
  }
  const settings =
    await client.query(`INSERT INTO voice_settings(voice,speed,tone,language,response_length)
    VALUES('Kore',1,'Friendly','auto','brief') ON CONFLICT(singleton) DO NOTHING`)
  counts.settings = settings.rowCount ?? 0
  return counts
}
