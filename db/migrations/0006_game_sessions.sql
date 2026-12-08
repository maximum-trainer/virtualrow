-- #1086: session-level telemetry. One row per rowing session, written on
-- session end as a best-effort fire-and-forget beacon from the client.
-- Row-level rows are purged after 90 days (rolling window, D2); daily
-- aggregates in `game_sessions_daily` are kept indefinitely.
--
-- There is no join into `users` and no auth on the ingest path — the
-- anonymised `anon_user_id` is derived client-side (a per-browser uuid for
-- guests, or `sha256(athlete-id || pepper)` for signed-in athletes once a
-- pepper lands). The client's IP is never stored.

CREATE TABLE game_sessions (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  route_id TEXT,
  route_name TEXT,
  selected_duration_s INTEGER,
  player_count INTEGER NOT NULL,
  device_kind TEXT NOT NULL,
  device_label TEXT,
  tier TEXT,
  deploy_env TEXT,
  anon_user_id TEXT,
  outcome TEXT NOT NULL
);

CREATE INDEX idx_game_sessions_received ON game_sessions(received_at);
CREATE INDEX idx_game_sessions_route ON game_sessions(route_id, received_at);
CREATE INDEX idx_game_sessions_user ON game_sessions(anon_user_id);

-- Indefinite aggregates (D2). Rolled forward nightly by the retention cron
-- before the 90-day row purge, so the aggregates never lose a session.
CREATE TABLE game_sessions_daily (
  day TEXT NOT NULL,
  route_id TEXT NOT NULL DEFAULT '',
  device_kind TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL DEFAULT '',
  deploy_env TEXT NOT NULL DEFAULT '',
  sessions INTEGER NOT NULL,
  total_elapsed_ms INTEGER NOT NULL,
  distinct_users INTEGER NOT NULL,
  completed INTEGER NOT NULL,
  abandoned INTEGER NOT NULL,
  disconnected INTEGER NOT NULL,
  PRIMARY KEY (day, route_id, device_kind, tier, deploy_env)
);

CREATE INDEX idx_game_sessions_daily_day ON game_sessions_daily(day);

INSERT INTO _meta (key, value) VALUES ('schema_version', '4')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
