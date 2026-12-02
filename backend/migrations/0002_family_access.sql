-- Family access: friends and family join with one shared code instead of pairing each TV.

-- The shared code. Only one is active per user at a time; rotating revokes the old one.
CREATE TABLE family_codes (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  code        TEXT NOT NULL UNIQUE,   -- kept readable so the admin page can show it again
  created_at  INTEGER NOT NULL,
  revoked_at  INTEGER
);

-- How each device got in: 'pairing' (your own TVs) or 'family_code' (friends and family).
ALTER TABLE devices ADD COLUMN joined_via TEXT NOT NULL DEFAULT 'pairing';
ALTER TABLE devices ADD COLUMN family_code_id TEXT;

-- Slows down anyone guessing codes: failed attempts per IP address.
CREATE TABLE join_attempts (
  ip            TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  failures      INTEGER NOT NULL
);

-- Resume position per viewer, so each friend's TV remembers its own place.
-- Your own paired TVs and the admin page share the viewer 'owner', which keeps existing progress.
CREATE TABLE playback_progress_v2 (
  user_id           TEXT NOT NULL REFERENCES users(id),
  viewer_id         TEXT NOT NULL,
  title_id          TEXT NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  position_seconds  INTEGER NOT NULL,
  duration_seconds  INTEGER,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (user_id, viewer_id, title_id)
);
INSERT INTO playback_progress_v2 (user_id, viewer_id, title_id, position_seconds, duration_seconds, updated_at)
  SELECT user_id, 'owner', title_id, position_seconds, duration_seconds, updated_at FROM playback_progress;
DROP TABLE playback_progress;
ALTER TABLE playback_progress_v2 RENAME TO playback_progress;
