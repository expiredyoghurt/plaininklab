-- PSLE Composition Coach - D1 schema (v1.6.0: usernames, classes, class codes, teacher accounts, AI confidence)
--
-- Sessions and rate-limit counters live in KV (binding PSLE_DATA). Everything else is here (binding PSLE_DB).
-- Apply with:
--   wrangler d1 execute psle-coach --remote --file=schema.sql
-- (drop --remote to apply to your local dev database instead). Safe to re-run: every statement is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  username        TEXT UNIQUE,                    -- v1.6: the sign-in name, stored lowercase
  email           TEXT UNIQUE,                    -- legacy (v1.5 and earlier). New accounts get a placeholder; never shown
  display_name    TEXT NOT NULL,
  pw_hash         TEXT NOT NULL,                  -- "pbkdf2:<iterations>:<salt-hex>:<hash-hex>"
  role            TEXT NOT NULL DEFAULT 'parent', -- 'parent' | 'student' (wording only)
  class_id        TEXT,                           -- v1.6: the class this pupil belongs to
  consent_at      INTEGER,                        -- when the account holder ticked the privacy/consent box (NULL = teacher-created)
  created_at      INTEGER NOT NULL,
  last_login_at   INTEGER,
  hide_streak     INTEGER NOT NULL DEFAULT 0      -- v1.1: the pupil chose to hide their writing streak
);
CREATE INDEX IF NOT EXISTS idx_users_class ON users(class_id);

-- v1.6: classes. A pupil signs up with the class's code; the teacher can re-roll the code at any time (the old code stops working).
CREATE TABLE IF NOT EXISTS classes (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  code        TEXT NOT NULL UNIQUE,               -- 6 characters, uppercase, no look-alike letters
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
-- v1.6: teacher accounts (the Worker-secret admin is the only super-admin). A teacher only sees pupils in the classes assigned here.
CREATE TABLE IF NOT EXISTS teachers (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  pw_hash       TEXT NOT NULL,
  must_change   INTEGER NOT NULL DEFAULT 1,       -- 1 until the teacher replaces the temporary password
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER
);
CREATE TABLE IF NOT EXISTS class_teachers (
  class_id   TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  PRIMARY KEY (class_id, teacher_id)
);
CREATE INDEX IF NOT EXISTS idx_ct_teacher ON class_teachers(teacher_id);

-- Composition topics. pictures = JSON array of up to 3 {description, imageUrl?}. The description is what the AI sees.
CREATE TABLE IF NOT EXISTS topics (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  tags            TEXT NOT NULL DEFAULT '[]',
  pictures        TEXT NOT NULL DEFAULT '[]',
  active          INTEGER NOT NULL DEFAULT 1,
  sort_order      INTEGER,
  created_at      INTEGER NOT NULL
);

-- One row per composition. The JSON columns hold the stage outputs (same idea as Chitchat's "rounds" column).
--   status: uploaded -> queued -> ocr -> (needs_review) -> grading -> modelling -> complete | failed
CREATE TABLE IF NOT EXISTS submissions (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  topic_id        TEXT,
  topic_title     TEXT NOT NULL,                  -- the theme text the examiner is told (topic title or the user's own)
  pictures        TEXT NOT NULL DEFAULT '[]',     -- JSON: picture descriptions offered with the topic
  picture_used    INTEGER,                        -- 1-based picture the student says they used (NULL = not stated)
  input_type      TEXT NOT NULL,                  -- 'typed' | 'handwritten'
  pages           INTEGER NOT NULL DEFAULT 0,     -- handwritten: how many photos are expected
  status          TEXT NOT NULL DEFAULT 'uploaded',
  paragraphs      TEXT,                           -- JSON array of strings (typed text, or the confirmed transcript)
  title_line      TEXT,                           -- the student's own title if the OCR found one
  word_count      INTEGER,
  ocr             TEXT,                           -- JSON: {legibility, illegible_count, uncertain_count, notes}
  grade           TEXT,                           -- JSON: validated + guard-railed grade (see src/grading.js)
  model_essay     TEXT,                           -- JSON: model composition (NULL until written)
  content_score   INTEGER, content_band  INTEGER,
  language_score  INTEGER, language_band INTEGER,
  total_score     INTEGER,
  warnings        TEXT NOT NULL DEFAULT '[]',     -- JSON: guard-rail notes, admin-only
  marked_by       TEXT,                           -- which AI provider produced the grade (admin-only)
  prompt_version  TEXT,
  tries           INTEGER NOT NULL DEFAULT 0,     -- failed attempts at the CURRENT stage
  lock_until      INTEGER,                        -- a stage is running until this time (ms); stops double runs
  error_message   TEXT,
  -- Marking added by the teacher from a separate (external) AI. Shown to the pupil only when ext_shared = 1.
  ext_source      TEXT,                           -- e.g. "ChatGPT", "Claude", "Gemini"
  ext_text        TEXT,                           -- the external AI's marking, pasted in by the teacher
  ext_total       INTEGER, ext_content INTEGER, ext_language INTEGER,   -- optional scores (/36, /18, /18)
  ext_shared      INTEGER NOT NULL DEFAULT 0,
  ext_at          INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  completed_at    INTEGER,
  parent_id       TEXT,                           -- v1.1: set when this is a redraft of an earlier composition
  ai_confidence   INTEGER,                        -- v1.6: the marker's own confidence in its marks, 0-100 (teacher-only; NULL if not given)
  confidence_note TEXT                            -- v1.6: JSON array of short reasons (teacher-only)
);
CREATE INDEX IF NOT EXISTS idx_subs_user ON submissions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_subs_status ON submissions(status, updated_at);

CREATE TABLE IF NOT EXISTS submission_images (
  id              TEXT PRIMARY KEY,
  submission_id   TEXT NOT NULL REFERENCES submissions(id),
  page_no         INTEGER NOT NULL,
  r2_key          TEXT NOT NULL,
  mime            TEXT NOT NULL,
  bytes           INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,               -- created_at + 24 hours (PDPA)
  deleted_at      INTEGER,
  UNIQUE(submission_id, page_no)
);
CREATE INDEX IF NOT EXISTS idx_images_expiry ON submission_images(expires_at);

-- Append-only credit ledger. Balance = SUM(delta). idempotency_key makes every reserve/refund safe to repeat.
CREATE TABLE IF NOT EXISTS credit_ledger (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  delta           INTEGER NOT NULL,
  reason          TEXT NOT NULL,                  -- signup_bonus | reserve | refund | admin_adjust   (credits are only ever given by the teacher or at sign-up)
  submission_id   TEXT,
  note            TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON credit_ledger(user_id, created_at);

-- "Report a marking concern" button on the results page.
CREATE TABLE IF NOT EXISTS concerns (
  id              TEXT PRIMARY KEY,
  submission_id   TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  message         TEXT NOT NULL,
  resolved        INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

-- Settings (admin password hash, model choices, sign-up credits, marking rules...). Same idea as Chitchat's config table.
CREATE TABLE IF NOT EXISTS config (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

-- Durable AI statistics, hour by hour (same table as Chitchat v8.0.4).
CREATE TABLE IF NOT EXISTS ai_stats (
  bucket  INTEGER NOT NULL,
  metric  TEXT    NOT NULL,                       -- u.<provider> graded by | a.<provider>.ok|fail | f.<provider>.<reason> | s.<stage>.ok|fail
  n       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, metric)
);

-- v1.1: the "Try next time" habit challenge. One open habit per pupil; met_submission is set once a later composition shows it.
CREATE TABLE IF NOT EXISTS habits (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  lens            TEXT NOT NULL,                  -- language_restraint | plot_control | realism | finesse
  text            TEXT NOT NULL,                  -- the "try next time" sentence from the feedback
  base            INTEGER NOT NULL,               -- the lens rating when accepted: 1 Needs Work, 2 Developing, 3 Strong
  from_submission TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  met_submission  TEXT,
  met_at          INTEGER
);
CREATE INDEX IF NOT EXISTS idx_habits_user ON habits(user_id);

-- v1.1: small engagement log for the teacher's Analytics tab (wizard steps only; no writing, no personal data beyond the user id).
CREATE TABLE IF NOT EXISTS events (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  type        TEXT NOT NULL,                      -- wizard_step
  step        INTEGER,
  ref         TEXT,                               -- random id of one visit to the wizard
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_time ON events(created_at);
