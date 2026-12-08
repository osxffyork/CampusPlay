-- CampusPlay schema (SQLite). Times are epoch milliseconds (UTC).
-- Business rules that must NEVER break are also enforced by the database itself:
--   * one active game per facility slot        (partial unique index)
--   * one active registration per user per game (partial unique index)

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  student_id    TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'student' CHECK (role IN ('student','organizer','admin')),
  verified      INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0,1)),
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,          -- SHA-256 of the cookie value; the raw token is never stored
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS facilities (
  id       INTEGER PRIMARY KEY,
  name     TEXT    NOT NULL UNIQUE,
  location TEXT    NOT NULL DEFAULT '',
  sports   TEXT    NOT NULL,               -- comma separated: basketball,volleyball
  capacity INTEGER NOT NULL CHECK (capacity > 0)
);

CREATE TABLE IF NOT EXISTS slots (
  id          INTEGER PRIMARY KEY,
  facility_id INTEGER NOT NULL REFERENCES facilities(id),
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,
  CHECK (ends_at > starts_at),
  UNIQUE (facility_id, starts_at)
);
CREATE INDEX IF NOT EXISTS slots_time ON slots(starts_at);

CREATE TABLE IF NOT EXISTS games (
  id               INTEGER PRIMARY KEY,
  slot_id          INTEGER NOT NULL REFERENCES slots(id),
  organizer_id     INTEGER NOT NULL REFERENCES users(id),
  sport            TEXT    NOT NULL CHECK (sport IN ('basketball','volleyball','soccer')),
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL DEFAULT '',
  skill_level      TEXT    NOT NULL DEFAULT 'all' CHECK (skill_level IN ('all','beginner','intermediate','advanced')),
  min_players      INTEGER NOT NULL CHECK (min_players >= 2),
  max_players      INTEGER NOT NULL,
  confirm_deadline INTEGER NOT NULL,
  status           TEXT    NOT NULL CHECK (status IN ('DRAFT','OPEN','CONFIRMED','CANCELLED','COMPLETED')),
  cancel_reason    TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (max_players >= min_players)
);
-- A slot can never hold two active games, even if two requests race each other.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_game_per_slot
  ON games(slot_id) WHERE status IN ('DRAFT','OPEN','CONFIRMED');
CREATE INDEX IF NOT EXISTS games_status ON games(status);

CREATE TABLE IF NOT EXISTS registrations (
  id         INTEGER PRIMARY KEY,          -- increases monotonically: defines waitlist order
  game_id    INTEGER NOT NULL REFERENCES games(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  status     TEXT    NOT NULL CHECK (status IN ('REGISTERED','WAITLISTED','WITHDRAWN')),
  attended   INTEGER,                      -- used by the simulation (no-shows)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_registration
  ON registrations(game_id, user_id) WHERE status IN ('REGISTERED','WAITLISTED');
CREATE INDEX IF NOT EXISTS reg_game ON registrations(game_id, status, id);
CREATE INDEX IF NOT EXISTS reg_user ON registrations(user_id, status);

CREATE TABLE IF NOT EXISTS game_events (      -- audit trail of every lifecycle change
  id          INTEGER PRIMARY KEY,
  game_id     INTEGER NOT NULL REFERENCES games(id),
  from_status TEXT,
  to_status   TEXT    NOT NULL,
  reason      TEXT,
  at          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS request_log (      -- latency evidence for the Evaluation page
  id     INTEGER PRIMARY KEY,
  method TEXT    NOT NULL,
  route  TEXT    NOT NULL,
  status INTEGER NOT NULL,
  ms     REAL    NOT NULL,
  at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_log (           -- audit log of every agent run (Lecture 10)
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER,
  provider      TEXT,
  model         TEXT,
  message       TEXT,
  steps         INTEGER,
  trace         TEXT,                     -- JSON: tool calls, arguments, observations
  answer        TEXT,
  pending       TEXT,                     -- JSON: action waiting for user approval
  input_tokens  INTEGER,
  output_tokens INTEGER,
  ms            REAL,
  error         TEXT,
  at            INTEGER NOT NULL
);
