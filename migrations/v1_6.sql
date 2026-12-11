-- NEW INSTALL? STOP: run schema.sql instead. This file only upgrades an older (v1.1 - v1.5) database.
-- Plain Ink Lab v1.6: usernames, classes + class codes, teacher accounts, AI confidence. Run ONCE:
--   wrangler d1 execute psle-coach --remote --file=migrations/v1_6.sql
-- If a statement says "duplicate column name", that column is already there: carry on with the next one.
-- Existing pupils get a username made from their email (before the @) plus 4 letters, and no class. They cannot know that
-- username, so a teacher should reset their password (Teacher console > Pupils) and print a card, or delete the test accounts.

ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN class_id TEXT;
ALTER TABLE submissions ADD COLUMN ai_confidence INTEGER;
ALTER TABLE submissions ADD COLUMN confidence_note TEXT;

UPDATE users SET username = lower(substr(email, 1, instr(email, '@') - 1)) || '-' || substr(id, 1, 4) WHERE username IS NULL AND email IS NOT NULL;
UPDATE users SET username = 'pupil-' || substr(id, 1, 8) WHERE username IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_class ON users(class_id);

CREATE TABLE IF NOT EXISTS classes (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS teachers (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, pw_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, last_login_at INTEGER);
CREATE TABLE IF NOT EXISTS class_teachers (class_id TEXT NOT NULL, teacher_id TEXT NOT NULL, PRIMARY KEY (class_id, teacher_id));
CREATE INDEX IF NOT EXISTS idx_ct_teacher ON class_teachers(teacher_id);
