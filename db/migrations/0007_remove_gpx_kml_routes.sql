-- #1202: the generic GPX/KML/GeoJSON file-import flow was removed. Drop the
-- routes that depended on it and tighten the `source` CHECK constraint so a
-- row with source = 'gpx' or 'kml' can never be inserted again. Routes now
-- come from rownative.icu (`source = 'rownative'`) or ship with the app
-- (`source = 'builtin'`).
--
-- SQLite cannot alter a CHECK in place, so the routes table is rebuilt.
-- Everything that references it (user_routes, workout_sessions) cascades
-- naturally on the DELETE pass below; the rebuild preserves the rest.

DELETE FROM user_routes WHERE route_id IN (SELECT id FROM routes WHERE source IN ('gpx', 'kml'));
DELETE FROM routes WHERE source IN ('gpx', 'kml');

CREATE TABLE routes_new (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  location TEXT,
  distance_km REAL,
  difficulty TEXT,
  coordinates TEXT NOT NULL CHECK (json_valid(coordinates)),
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  source TEXT NOT NULL CHECK (source IN ('builtin', 'rownative')),
  created_at INTEGER NOT NULL
);

INSERT INTO routes_new SELECT * FROM routes;
DROP TABLE routes;
ALTER TABLE routes_new RENAME TO routes;
CREATE INDEX idx_routes_user ON routes(user_id);

INSERT INTO _meta (key, value) VALUES ('schema_version', '5')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
