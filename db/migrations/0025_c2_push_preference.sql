-- #1707 AC7 — the Concept2 Logbook push setting follows the athlete across
-- devices as a profile field (`{ "enabled": boolean }`), like the Strava one
-- (`strava`, 0021). Last write wins on `c2_updated_at`.
ALTER TABLE user_profile ADD COLUMN c2 TEXT
  CHECK (c2 IS NULL OR json_valid(c2));
ALTER TABLE user_profile ADD COLUMN c2_updated_at INTEGER;
