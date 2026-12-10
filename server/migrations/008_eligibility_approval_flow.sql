-- Migration 008: Apply-first order workflow & owner eligibility approval gate

CREATE TABLE IF NOT EXISTS orders_v3 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN (
    'APPLIED',
    'PENDING_PAYMENT',
    'PAID',
    'IN_PROGRESS',
    'PDF_UPLOADED',
    'UNDER_REVIEW',
    'REVISION_REQUIRED',
    'APPROVED',
    'DELIVERED',
    'ELIGIBILITY_REJECTED',
    'CANCELLED',
    'REFUND_PENDING',
    'REFUNDED'
  )) DEFAULT 'APPLIED',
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

INSERT INTO orders_v3 (
  id, order_number, user_id, product_id, status, currency, amount_paise,
  product_snapshot_title, reference_order_number, revision_count, admin_notes,
  customer_revision_notes, paid_at, approved_at, delivered_at, created_at, updated_at
)
SELECT
  id, order_number, user_id, product_id, status, currency, amount_paise,
  product_snapshot_title, reference_order_number, revision_count, admin_notes,
  customer_revision_notes, paid_at, approved_at, delivered_at, created_at, updated_at
FROM orders;

DROP TABLE orders;
ALTER TABLE orders_v3 RENAME TO orders;

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_reference_order_number ON orders(reference_order_number);
