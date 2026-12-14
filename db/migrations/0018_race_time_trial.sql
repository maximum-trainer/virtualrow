-- #1433 (RR-15d) — time trials. A trial is stored as kind 'head' with
-- trial = 1 (the kind column's CHECK predates it, and rebuilding the races
-- table is not worth it); the API reads it back as kind 'trial'. A trial
-- rowed one at a time takes new starts until closes_at_ms; NULL rows all at once.
ALTER TABLE races ADD COLUMN trial INTEGER NOT NULL DEFAULT 0 CHECK (trial IN (0, 1));
ALTER TABLE races ADD COLUMN closes_at_ms INTEGER;
