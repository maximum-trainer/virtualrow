-- #1398 (RR-01) FR5 — a race ends when every crew is finished, excluded, DNS
-- or DNF. The room writes each entry's status as it is judged; NULL is a crew
-- still racing (or one from before this migration).
ALTER TABLE race_entries ADD COLUMN status TEXT CHECK (status IS NULL OR status IN ('finished', 'dns', 'dnf', 'excluded'));
