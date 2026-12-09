CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  role TEXT NOT NULL,
  base_salary REAL NOT NULL,
  benefits REAL NOT NULL,
  burden_rate REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  linear_m REAL NOT NULL,
  material REAL NOT NULL,
  labor REAL NOT NULL,
  waste REAL NOT NULL,
  overhead REAL NOT NULL,
  market_low REAL NOT NULL,
  market_high REAL NOT NULL,
  target_margin REAL NOT NULL,
  hours REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS monthly (
  month TEXT PRIMARY KEY,
  units INTEGER NOT NULL,
  completed INTEGER NOT NULL,
  sales REAL NOT NULL,
  material_cost REAL NOT NULL,
  fixed_cost REAL NOT NULL,
  overhead REAL NOT NULL,
  hours REAL NOT NULL,
  plan_hours REAL NOT NULL,
  waste_rate REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  zone TEXT NOT NULL,
  aisle TEXT NOT NULL,
  rack TEXT NOT NULL,
  slot TEXT NOT NULL,
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  product TEXT NOT NULL,
  status TEXT NOT NULL,
  value REAL NOT NULL,
  due TEXT NOT NULL,
  location_id TEXT REFERENCES locations(id),
  created TEXT NOT NULL,
  last_move TEXT NOT NULL,
  priority TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT REFERENCES orders(id),
  from_location TEXT,
  to_location TEXT REFERENCES locations(id),
  moved_at TEXT NOT NULL,
  note TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  category TEXT NOT NULL,
  requester TEXT NOT NULL,
  location TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL,
  status TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS it_accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  department TEXT NOT NULL,
  role TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ti_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_due ON orders(due);
CREATE INDEX IF NOT EXISTS idx_orders_location ON orders(location_id);
CREATE INDEX IF NOT EXISTS idx_movements_order ON movements(order_id);
CREATE INDEX IF NOT EXISTS idx_tickets_created ON tickets(created);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON ti_sessions(expires_at);
