-- #1707 AC7 — the "push my rows to the Concept2 Logbook" yes/no setting
-- follows the athlete across devices as a profile field
-- (`{ "enabled": boolean }`), like Strava's `strava` field (#417).
ALTER TABLE user_profile ADD COLUMN c2 TEXT
  CHECK (c2 IS NULL OR json_valid(c2));
ALTER TABLE user_profile ADD COLUMN c2_updated_at INTEGER;
