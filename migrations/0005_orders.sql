-- Orders (phase 1). One row per order; the frame(s), photos and price
-- breakdown live in `data` as JSON. order_events is the timeline the admin
-- and the customer's tracking page show. counters hands out order numbers
-- (FRM-1001, FRM-1002 …) without gaps or clashes.
-- The same tables exist for Supabase in supabase/migrations/ for a later move.
CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO counters (name, value) VALUES ('order', 1000);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL,                         -- secret in the customer's tracking link
  channel TEXT NOT NULL,                       -- checkout | whatsapp
  status TEXT NOT NULL DEFAULT 'new',
  payment_status TEXT NOT NULL DEFAULT 'unpaid', -- unpaid | paid | refunded
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0,
  shipping INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  deal_code TEXT NOT NULL DEFAULT '',
  courier TEXT NOT NULL DEFAULT '',
  tracking_no TEXT NOT NULL DEFAULT '',
  tracking_url TEXT NOT NULL DEFAULT '',
  admin_notes TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT,                              -- delivered or cancelled: photos are deleted 30 days later
  files_deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created_at);
CREATE INDEX IF NOT EXISTS orders_created ON orders (created_at);
CREATE INDEX IF NOT EXISTS orders_cleanup ON orders (closed_at) WHERE files_deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,                          -- status | payment | shipping | note | files
  status TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  by TEXT NOT NULL DEFAULT '',
  public INTEGER NOT NULL DEFAULT 0            -- shown on the customer's tracking page
);
CREATE INDEX IF NOT EXISTS order_events_order ON order_events (order_id, id);
