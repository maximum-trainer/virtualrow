-- #1525 (UX-17) FR1 — each crew's average split (seconds per 500 m, from its
-- race time and the distance) and average stroke rate, kept by the race room
-- at the crew's finish. NULL before a finish, or with no stroke rate sent.
ALTER TABLE race_entries ADD COLUMN avg_split_s REAL;
ALTER TABLE race_entries ADD COLUMN avg_rate REAL;
