-- NEW INSTALL? STOP: run schema.sql instead. This file only upgrades an older database.
-- PSLE Composition Coach v1.1: upgrade an EXISTING v1.0 (or v0.2) database. Run ONCE (new installs use schema.sql instead):
--   wrangler d1 execute psle-coach --remote --file=migrations/v1_1.sql
-- If a statement says "duplicate column name", that column is already there: carry on with the next one.
-- Nothing is lost or rewritten. XP, levels, streaks, badges and the mastery map are worked out from the compositions you already have.

ALTER TABLE submissions ADD COLUMN parent_id TEXT;
ALTER TABLE users ADD COLUMN hide_streak INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS habits (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, lens TEXT NOT NULL, text TEXT NOT NULL, base INTEGER NOT NULL,
  from_submission TEXT NOT NULL, created_at INTEGER NOT NULL, met_submission TEXT, met_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_habits_user ON habits(user_id);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, step INTEGER, ref TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_time ON events(created_at);
