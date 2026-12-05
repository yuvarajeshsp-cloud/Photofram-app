-- Refer a friend: one row per customer who asked for a referral link.
-- uses counts orders started on WhatsApp with their code (not proof of payment).
CREATE TABLE IF NOT EXISTS referrers (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT
);
