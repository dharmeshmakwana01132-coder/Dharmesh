-- Migration 006: Automatic New User / Customer Sync to Designated Google Sheet
ALTER TABLE owner_integrations ADD COLUMN google_customers_sheet_name TEXT NOT NULL DEFAULT 'Customers';
ALTER TABLE owner_integrations ADD COLUMN auto_sync_customers INTEGER NOT NULL DEFAULT 1;
ALTER TABLE owner_integrations ADD COLUMN last_customers_synced_at TEXT;
