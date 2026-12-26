-- #1654 — route of the week: one course per week (Sunday 00:00 UTC to the
-- next Sunday 00:00 UTC) and its own leaderboard.
--
-- The Worker picks each week's course on the Thursday before (D2-a) and
-- stores it here, so the pick never changes once made, even when the
-- catalogue or the bundle index changes later.
CREATE TABLE route_of_the_week (
  week_start INTEGER PRIMARY KEY,
  route_id TEXT NOT NULL,
  route_name TEXT NOT NULL,
  distance_m INTEGER NOT NULL CHECK (distance_m > 0),
  -- 'bundle-index' when the published index chose the pool, 'catalogue' when it was unreachable.
  pool_source TEXT NOT NULL CHECK (pool_source IN ('bundle-index', 'catalogue')),
  picked_at INTEGER NOT NULL
);

-- One best time per athlete per week (D7-a). FR5: what the row itself gives,
-- plus country (D5-a). Leaving keys on the user id; the name is shown.
CREATE TABLE route_of_the_week_entries (
  week_start INTEGER NOT NULL REFERENCES route_of_the_week(week_start) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  seconds REAL NOT NULL CHECK (seconds > 0),
  avg_split_s REAL NOT NULL CHECK (avg_split_s > 0),
  avg_rate REAL CHECK (avg_rate IS NULL OR avg_rate > 0),
  avg_watts REAL CHECK (avg_watts IS NULL OR avg_watts >= 0),
  stroke_count INTEGER NOT NULL CHECK (stroke_count > 0),
  machine TEXT NOT NULL CHECK (machine IN ('pm5', 'ftms')),
  drag_factor INTEGER CHECK (drag_factor IS NULL OR drag_factor BETWEEN 50 AND 300),
  tier TEXT,
  country TEXT CHECK (country IS NULL OR length(country) = 2),
  started_at INTEGER NOT NULL,
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (week_start, user_id)
);
CREATE INDEX idx_rotw_entries_board ON route_of_the_week_entries(week_start, seconds);
