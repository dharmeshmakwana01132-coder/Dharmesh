-- Migration 003: PayPal & Any-UPI Payment Configuration and Verification
PRAGMA foreign_keys = OFF;

ALTER TABLE owner_integrations ADD COLUMN paypal_email TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_integrations ADD COLUMN paypal_me_handle TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_integrations ADD COLUMN upi_id TEXT NOT NULL DEFAULT '';
ALTER TABLE owner_integrations ADD COLUMN upi_payee_name TEXT NOT NULL DEFAULT 'Project Market';
ALTER TABLE owner_integrations ADD COLUMN inr_per_usd REAL NOT NULL DEFAULT 84.0;

CREATE TABLE IF NOT EXISTS payments_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  gateway TEXT NOT NULL DEFAULT 'paypal',
  payment_method TEXT NOT NULL DEFAULT 'paypal',
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  razorpay_signature TEXT,
  upi_utr TEXT NOT NULL DEFAULT '',
  payer_upi_id TEXT NOT NULL DEFAULT '',
  paypal_payer_email TEXT NOT NULL DEFAULT '',
  usd_amount TEXT NOT NULL DEFAULT '',
  verification_notes TEXT NOT NULL DEFAULT '',
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL CHECK (status IN ('created', 'authorized', 'pending_verification', 'captured', 'failed', 'refund_pending', 'refunded')) DEFAULT 'created',
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')) DEFAULT 'test',
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO payments_v2 (
  id, order_id, user_id, gateway, payment_method, razorpay_order_id, razorpay_payment_id,
  razorpay_signature, amount_paise, currency, status, mode, verified_at, created_at, updated_at
)
SELECT
  id, order_id, user_id, gateway, gateway, razorpay_order_id, razorpay_payment_id,
  razorpay_signature, amount_paise, currency, status, mode, verified_at, created_at, updated_at
FROM payments;

DROP TABLE payments;
ALTER TABLE payments_v2 RENAME TO payments;

CREATE INDEX IF NOT EXISTS idx_payments_order_id ON payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

PRAGMA foreign_keys = ON;
