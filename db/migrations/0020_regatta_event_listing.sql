-- #1526 (UX-18) FR1 / FR2 — an event can be listed publicly on the Race page
-- while its entries are open, and can close its entries at a set time.
ALTER TABLE regatta_events ADD COLUMN public INTEGER NOT NULL DEFAULT 0 CHECK (public IN (0, 1));
ALTER TABLE regatta_events ADD COLUMN entries_close_at_ms INTEGER;
CREATE INDEX idx_regatta_events_open ON regatta_events(public, round, created_at);
