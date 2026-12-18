-- #1578 — the end-of-row screenshot a Strava post links to. Strava's API
-- has no photo upload, so the JPEG lives here and the activity description
-- carries its URL. `id` is 128 random bits (hex): the URL is unguessable,
-- and it is the only way to reach the image. One per (user, row); a row
-- posted again replaces its screenshot. Kept a year, then dropped by the
-- daily retention job, after which the link 404s.

CREATE TABLE session_media (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg')),
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, session_id)
);

CREATE INDEX idx_session_media_created ON session_media(created_at);
