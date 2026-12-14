-- #1410 (RR-13) FR1 — the route's length when the race was made, metres, as the
-- host's client measured it. NULL for a race made before the check.
ALTER TABLE races ADD COLUMN route_length_m INTEGER CHECK (route_length_m IS NULL OR route_length_m >= 100);
