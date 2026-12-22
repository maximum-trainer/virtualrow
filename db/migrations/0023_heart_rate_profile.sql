-- #1610 FR1 — heart-rate zones follow the athlete across devices as a
-- profile field (`{ "maxHr": number | null, "zones": number[] | null }`):
-- the max heart rate the rower set, and the rowing zones last read from
-- intervals.icu (D1: intervals.icu first, max heart rate as the fallback).
ALTER TABLE user_profile ADD COLUMN heart_rate TEXT
  CHECK (heart_rate IS NULL OR json_valid(heart_rate));
ALTER TABLE user_profile ADD COLUMN heart_rate_updated_at INTEGER;
