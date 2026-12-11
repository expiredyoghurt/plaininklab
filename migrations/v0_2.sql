-- NEW INSTALL? STOP: run schema.sql instead. This file only upgrades an older database.
-- PSLE Composition Coach v0.2: upgrade an EXISTING v0.1 database. Run ONCE (new installs use schema.sql instead):
--   wrangler d1 execute psle-coach --remote --file=migrations/v0_2.sql
-- If a statement says "duplicate column name", that column is already there: carry on with the next one.

-- 1. teacher-entered external AI marking
ALTER TABLE submissions ADD COLUMN ext_source   TEXT;
ALTER TABLE submissions ADD COLUMN ext_text     TEXT;
ALTER TABLE submissions ADD COLUMN ext_total    INTEGER;
ALTER TABLE submissions ADD COLUMN ext_content  INTEGER;
ALTER TABLE submissions ADD COLUMN ext_language INTEGER;
ALTER TABLE submissions ADD COLUMN ext_shared   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN ext_at       INTEGER;

-- 2. buying credits has been removed: drop the (empty) purchases table and the old pack setting
DROP TABLE IF EXISTS purchases;
DELETE FROM config WHERE key = 'credit_packs';
