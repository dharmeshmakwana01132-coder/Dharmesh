-- Track customer Terms & Conditions acceptance version and timestamp on user accounts
ALTER TABLE users ADD COLUMN terms_accepted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;
ALTER TABLE users ADD COLUMN terms_version TEXT NOT NULL DEFAULT '';
