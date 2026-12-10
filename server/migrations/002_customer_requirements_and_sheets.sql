-- Migration 002: Mandatory Customer Information Fields & Google Sheets Config
ALTER TABLE order_requirements ADD COLUMN customer_full_name TEXT NOT NULL DEFAULT '';
ALTER TABLE order_requirements ADD COLUMN customer_email TEXT NOT NULL DEFAULT '';
ALTER TABLE order_requirements ADD COLUMN enrollment_number TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS owner_integrations (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  google_spreadsheet_id TEXT NOT NULL DEFAULT '',
  google_spreadsheet_title TEXT NOT NULL DEFAULT '',
  google_sheet_name TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
