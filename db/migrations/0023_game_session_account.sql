-- #1612: tell guest rows (no sign-in) apart from signed-in rows in the
-- #1086 session telemetry. Nullable: older clients send nothing.
--
--   account  'guest' | 'signed-in' | NULL (client predates #1612)
--
-- The daily aggregate keeps guest totals as extra columns rather than a new
-- key column, so its primary key (and every existing row) stays as it is.

ALTER TABLE game_sessions ADD COLUMN account TEXT;
CREATE INDEX idx_game_sessions_account ON game_sessions(account, received_at);

ALTER TABLE game_sessions_daily ADD COLUMN guest_sessions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_sessions_daily ADD COLUMN guest_elapsed_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_sessions_daily ADD COLUMN guest_users INTEGER NOT NULL DEFAULT 0;
