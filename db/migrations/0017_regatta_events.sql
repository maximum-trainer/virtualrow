-- #1431 (RR-15b) FR4 — a regatta of events, each event raced through heats
-- (and semi-finals) to a six-lane final. Every race of a round is an
-- ordinary row in `races`, linked to its event, round and place in the round.
CREATE TABLE regattas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE regatta_events (
  id TEXT PRIMARY KEY,
  regatta_id TEXT NOT NULL REFERENCES regattas(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  route_id TEXT NOT NULL,
  route_name TEXT NOT NULL,
  distance_m INTEGER NOT NULL CHECK (distance_m BETWEEN 100 AND 42195),
  route_length_m INTEGER,
  -- 'entries' until the draw; then the round being raced; 'done' after the final.
  round TEXT NOT NULL DEFAULT 'entries' CHECK (round IN ('entries', 'heat', 'semi', 'final', 'done')),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_regatta_events_regatta ON regatta_events(regatta_id);

CREATE TABLE regatta_event_entries (
  event_id TEXT NOT NULL REFERENCES regatta_events(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  -- A submitted 2,000 m time for the seeding, seconds; NULL when not given.
  seed_s REAL CHECK (seed_s IS NULL OR seed_s > 0),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

ALTER TABLE races ADD COLUMN event_id TEXT REFERENCES regatta_events(id) ON DELETE CASCADE;
ALTER TABLE races ADD COLUMN round TEXT CHECK (round IS NULL OR round IN ('heat', 'semi', 'final'));
ALTER TABLE races ADD COLUMN round_index INTEGER;
CREATE INDEX idx_races_event ON races(event_id, round, round_index);
