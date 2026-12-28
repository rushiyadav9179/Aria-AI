-- The migration runner selects a private, transaction-local schema.
CREATE TABLE customers (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  phone_last4 text NOT NULL CHECK (phone_last4 ~ '^[0-9]{4}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE products (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description text NOT NULL,
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL UNIQUE CHECK (order_id ~ '^ORD-[0-9]{3,12}$'),
  customer_id text NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('Processing','Shipped','Delivered','Cancelled')),
  total_paise integer NOT NULL CHECK (total_paise >= 0),
  ordered_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'Cancelled') = (cancelled_at IS NOT NULL)),
  CHECK (cancelled_at IS NULL OR cancelled_at >= ordered_at)
);
CREATE INDEX orders_by_customer ON orders (customer_id, ordered_at DESC);

CREATE TABLE order_items (
  order_ref uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  product_id text NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_paise integer NOT NULL CHECK (unit_price_paise >= 0),
  PRIMARY KEY (order_ref, product_id)
);
CREATE INDEX order_items_by_product ON order_items (product_id);

CREATE TABLE voice_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  voice text NOT NULL CHECK (voice IN ('Kore','Aoede')),
  speed numeric NOT NULL CHECK (speed BETWEEN 0.7 AND 1.3),
  tone text NOT NULL CHECK (tone IN ('Friendly','Formal','Empathetic')),
  language text NOT NULL CHECK (language IN ('auto','English','Hindi','Hinglish')),
  response_length text NOT NULL CHECK (response_length IN ('brief','standard','detailed')),
  custom_instructions text NOT NULL DEFAULT '' CHECK (length(custom_instructions) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON customers, products, orders, order_items, voice_settings, schema_migrations FROM PUBLIC;
