-- #1401 (RR-04) FR3 — a crew whose average over 30 s beats record pace + 5 %
-- for the race distance keeps racing, but its result is marked unverified.
ALTER TABLE race_entries ADD COLUMN under_review INTEGER NOT NULL DEFAULT 0 CHECK (under_review IN (0, 1));
