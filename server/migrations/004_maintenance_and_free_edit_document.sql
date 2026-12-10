-- Migration 004: Category maintenance mode, ₹0 free services (Edit Document), and reference_order_number

ALTER TABLE categories ADD COLUMN is_under_maintenance INTEGER NOT NULL DEFAULT 0;

-- Allow price_inr >= 0 for free services such as Edit Document (₹0)
CREATE TABLE IF NOT EXISTS products_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  description TEXT NOT NULL,
  price_inr INTEGER NOT NULL CHECK (price_inr >= 0),
  turnaround_days INTEGER NOT NULL DEFAULT 3,
  revision_limit INTEGER NOT NULL DEFAULT 2,
  image_url TEXT NOT NULL,
  form_schema_json TEXT NOT NULL,
  deliverables_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO products_v2 (
  id, category_id, slug, title, subtitle, description, price_inr,
  turnaround_days, revision_limit, image_url, form_schema_json, deliverables_json,
  is_active, created_at, updated_at
)
SELECT
  id, category_id, slug, title, subtitle, description, price_inr,
  turnaround_days, revision_limit, image_url, form_schema_json, deliverables_json,
  is_active, created_at, updated_at
FROM products;

DROP TABLE products;
ALTER TABLE products_v2 RENAME TO products;

-- Allow amount_paise >= 0 on orders and record reference_order_number for free Edit Document orders
CREATE TABLE IF NOT EXISTS orders_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN (
    'PENDING_PAYMENT',
    'PAID',
    'IN_PROGRESS',
    'PDF_UPLOADED',
    'UNDER_REVIEW',
    'REVISION_REQUIRED',
    'APPROVED',
    'DELIVERED',
    'CANCELLED',
    'REFUND_PENDING',
    'REFUNDED'
  )) DEFAULT 'PENDING_PAYMENT',
  currency TEXT NOT NULL DEFAULT 'INR',
  amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
  product_snapshot_title TEXT NOT NULL,
  reference_order_number TEXT NOT NULL DEFAULT '',
  revision_count INTEGER NOT NULL DEFAULT 0,
  admin_notes TEXT NOT NULL DEFAULT '',
  customer_revision_notes TEXT NOT NULL DEFAULT '',
  paid_at TEXT,
  approved_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO orders_v2 (
  id, order_number, user_id, product_id, status, currency, amount_paise,
  product_snapshot_title, reference_order_number, revision_count, admin_notes,
  customer_revision_notes, paid_at, approved_at, delivered_at, created_at, updated_at
)
SELECT
  id, order_number, user_id, product_id, status, currency, amount_paise,
  product_snapshot_title, '', revision_count, admin_notes,
  customer_revision_notes, paid_at, approved_at, delivered_at, created_at, updated_at
FROM orders;

DROP TABLE orders;
ALTER TABLE orders_v2 RENAME TO orders;

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_reference_order_number ON orders(reference_order_number);
