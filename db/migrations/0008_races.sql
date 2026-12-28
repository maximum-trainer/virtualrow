-- #1143 (RV-24) — race formats: regattas and head races, server authority (FR5).
--
-- the maintainer's decisions (12-12): any route the host picks, signed-in rowers only,
-- World Rowing masters category picked per entry. The live race (start
-- sequence, readings, false starts) runs in the `RaceRoom` Durable Object;
-- D1 keeps the race, its entries and the results.

CREATE TABLE races (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('regatta', 'head')),
  route_id TEXT NOT NULL,
  route_name TEXT NOT NULL,
  distance_m INTEGER NOT NULL CHECK (distance_m BETWEEN 100 AND 42195),
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  handicaps INTEGER NOT NULL DEFAULT 0 CHECK (handicaps IN (0, 1)),
  handicap_version TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'racing', 'finished', 'abandoned')),
  go_at_ms INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_races_host ON races(host_user_id, created_at);

CREATE TABLE race_entries (
  race_id TEXT NOT NULL REFERENCES races(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  scull_class TEXT CHECK (scull_class IS NULL OR scull_class IN ('M1x', 'W1x')),
  category TEXT CHECK (category IS NULL OR category IN ('A','B','C','D','E','F','G','H','I','J','K','L','M')),
  lane INTEGER CHECK (lane IS NULL OR lane BETWEEN 1 AND 6),
  start_order INTEGER,
  false_starts INTEGER NOT NULL DEFAULT 0,
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
  finish_s REAL,
  adjusted_s REAL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (race_id, user_id)
);
