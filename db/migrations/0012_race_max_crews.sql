-- #1404 (RR-07) FR4 — the most crews a regatta takes on its route: the lanes
-- that fit the narrowest water over the course. NULL is the format's own
-- limit (six lanes, or twenty head-race crews).
ALTER TABLE races ADD COLUMN max_crews INTEGER CHECK (max_crews IS NULL OR (max_crews BETWEEN 1 AND 20));
