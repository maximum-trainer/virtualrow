-- #1430 (RR-15a) FR1, FR2 — a race the host lists publicly (link-only by
-- default, as before), and the server time the room starts it by itself
-- (NULL for a host's start).
ALTER TABLE races ADD COLUMN public INTEGER NOT NULL DEFAULT 0 CHECK (public IN (0, 1));
ALTER TABLE races ADD COLUMN scheduled_at_ms INTEGER;
CREATE INDEX IF NOT EXISTS races_open_public ON races (state, public, created_at);
