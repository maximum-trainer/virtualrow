-- #1187 FR7: what a row cost to draw, per session, so real-device data
-- replaces guesswork in the GPU budgets. All nullable: older clients send
-- none, and a device without `timestamp-query` has no GPU time.
--
--   render_scale    the render scale the governor settled on (1 = full)
--   governor_steps  steps the governor took during the row
--   frame_p50_ms    median rAF interval over the row
--   frame_p95_ms    95th-percentile rAF interval over the row
--   gpu_p95_ms      95th-percentile GPU frame time over the row

ALTER TABLE game_sessions ADD COLUMN render_scale REAL;
ALTER TABLE game_sessions ADD COLUMN governor_steps INTEGER;
ALTER TABLE game_sessions ADD COLUMN frame_p50_ms REAL;
ALTER TABLE game_sessions ADD COLUMN frame_p95_ms REAL;
ALTER TABLE game_sessions ADD COLUMN gpu_p95_ms REAL;

INSERT INTO _meta (key, value) VALUES ('schema_version', '5')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
