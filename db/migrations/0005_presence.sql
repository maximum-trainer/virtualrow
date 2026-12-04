-- #438 Phase 3 — live-rower presence persistence.
--
-- Two concerns in one migration:
--   1. The per-athlete opt-in (FR9, D4). Stored as a JSON-encoded boolean in
--      the existing `user_profile` columns pattern so the Worker's generic
--      `PROFILE_FIELDS` wiring in `src/profile.ts` reaches it with no
--      special casing — the same shape as `appearance` and `colours`.
--   2. The per-route presence-counts snapshot (FR6). The `RouteRoom`
--      Durable Object writes one row per route every 15 s; the Routes
--      screen reads the whole table in a single HTTP request.
--
-- The Durable Object class + binding (`ROUTE_ROOM`) lives in wrangler.toml;
-- the `RouteRoom` migration block there is what Cloudflare uses to create
-- the storage class on first deploy. D1 doesn't hold DO state.

-- FR9 — the "Show me to other rowers, and show them to me" opt-in.
ALTER TABLE user_profile ADD COLUMN presence TEXT
  CHECK (presence IS NULL OR json_valid(presence));
ALTER TABLE user_profile ADD COLUMN presence_updated_at INTEGER;

-- FR6 — the Routes screen's one-request-per-screen count source. The DO
-- upserts (route_id, count, updated_at) every 15 s while a room has rowers;
-- a route with no snapshot in the last 60 s is rendered as "no data", not
-- as 0 (AC6). Empty rooms are purged by the DO on eviction.
CREATE TABLE route_presence_counts (
  route_id TEXT PRIMARY KEY,
  count INTEGER NOT NULL CHECK (count >= 0),
  updated_at INTEGER NOT NULL
);

-- Reads come sorted by `updated_at DESC` when the Routes screen wants the
-- freshest rooms first (future refinement — the current `GET
-- /api/presence/counts` returns the whole table, which is bounded by the
-- route catalogue size).
CREATE INDEX idx_route_presence_counts_updated_at
  ON route_presence_counts (updated_at DESC);
