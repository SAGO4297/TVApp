-- Every row carries a user_id so the app can become multi-user later
-- without a schema rewrite. Today there is one user: 'owner'.

CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

INSERT INTO users (id, name, created_at) VALUES ('owner', 'Owner', unixepoch());

-- A TV (or any other client) that has been paired.
CREATE TABLE devices (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER,
  revoked_at    INTEGER
);

-- Short-lived codes shown on the TV during pairing.
CREATE TABLE pair_codes (
  code             TEXT PRIMARY KEY,
  poll_token_hash  TEXT NOT NULL UNIQUE,
  device_name      TEXT NOT NULL,
  user_id          TEXT REFERENCES users(id),   -- set when you confirm the code
  confirmed_at     INTEGER,
  consumed_at      INTEGER,                      -- set when the TV collects its token
  expires_at       INTEGER NOT NULL,
  created_at       INTEGER NOT NULL
);

CREATE TABLE titles (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  title             TEXT NOT NULL,
  year              INTEGER,
  description       TEXT,
  object_key        TEXT NOT NULL,
  poster_key        TEXT,
  content_type      TEXT NOT NULL,
  size_bytes        INTEGER,
  duration_seconds  INTEGER,
  status            TEXT NOT NULL CHECK (status IN ('uploading', 'ready')),
  upload_id         TEXT,
  source            TEXT NOT NULL DEFAULT 'upload',  -- later: 'gdrive'
  created_at        INTEGER NOT NULL
);
CREATE INDEX titles_user ON titles(user_id, status, created_at);

CREATE TABLE playback_progress (
  user_id           TEXT NOT NULL REFERENCES users(id),
  title_id          TEXT NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  position_seconds  INTEGER NOT NULL,
  duration_seconds  INTEGER,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (user_id, title_id)
);
