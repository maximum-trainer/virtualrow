-- #1337 (RV-25b) — opt-in rankings per standard piece, by age band and
-- weight class (Concept2-style), server-validated against the 1 Hz stream.
--
-- FR2: the profile fields rankings need. Entered by the rower, never required
-- to row; only read when they opt in.
ALTER TABLE user_profile ADD COLUMN birth_year INTEGER CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100);
ALTER TABLE user_profile ADD COLUMN sex TEXT CHECK (sex IS NULL OR sex IN ('M', 'F'));
ALTER TABLE user_profile ADD COLUMN weight_kg REAL CHECK (weight_kg IS NULL OR weight_kg BETWEEN 25 AND 250);

-- FR4: opting in picks the public display name; leaving deletes the row and
-- every entry (the entries cascade).
CREATE TABLE ranking_members (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  opted_in_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- One best per rower per piece. The category is stamped at submission (age
-- on the day the piece was rowed, weight class at the time).
CREATE TABLE ranking_entries (
  user_id TEXT NOT NULL REFERENCES ranking_members(user_id) ON DELETE CASCADE,
  piece_id TEXT NOT NULL CHECK (piece_id IN ('100m', '500m', '1k', '2k', '5k', '6k', '10k', 'half', '30min', '60min')),
  seconds REAL NOT NULL CHECK (seconds > 0),
  metres REAL NOT NULL CHECK (metres > 0),
  sex TEXT NOT NULL CHECK (sex IN ('M', 'F')),
  age_band TEXT NOT NULL,
  weight_class TEXT NOT NULL CHECK (weight_class IN ('lightweight', 'heavyweight')),
  achieved_at INTEGER NOT NULL,
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, piece_id)
);
CREATE INDEX idx_ranking_entries_table ON ranking_entries(piece_id, sex, age_band, weight_class);
