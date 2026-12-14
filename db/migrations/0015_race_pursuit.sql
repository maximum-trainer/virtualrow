-- #1413 (RR-16) FR3 — a handicapped regatta started in pursuit (largest
-- allowance first). 0 for every race made before the option.
ALTER TABLE races ADD COLUMN pursuit INTEGER NOT NULL DEFAULT 0 CHECK (pursuit IN (0, 1));
