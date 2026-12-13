CREATE TABLE IF NOT EXISTS players (
  telegram_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE IF NOT EXISTS referral_codes (
  code TEXT PRIMARY KEY,
  inviter_id TEXT NOT NULL UNIQUE REFERENCES players(telegram_id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE IF NOT EXISTS referrals (
  invitee_id TEXT PRIMARY KEY REFERENCES players(telegram_id),
  inviter_id TEXT NOT NULL REFERENCES players(telegram_id),
  created_at INTEGER NOT NULL,
  CHECK (invitee_id <> inviter_id)
);

CREATE TABLE IF NOT EXISTS rewards (
  id TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL REFERENCES players(telegram_id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  kind TEXT NOT NULL CHECK (kind IN ('invitee', 'inviter')),
  created_at INTEGER NOT NULL,
  claimed_at INTEGER
);

CREATE INDEX IF NOT EXISTS rewards_pending_by_player ON rewards(telegram_id, claimed_at);
