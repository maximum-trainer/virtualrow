// #438 Phase 4 — `GET /api/presence/counts`.
//
// Reads the whole `route_presence_counts` snapshot the `RouteRoom` DO
// upserts every 15 s (Phase 3b). The Routes screen polls this endpoint
// while open and stops when the user leaves. Public endpoint — no auth
// (lobby counts are visible to everyone, D4) — rate-limit free for now
// because its working set is bounded by the route catalogue size.
//
// Shape: `[{ routeId, count, updatedAtMs }]`. An empty array is a
// well-formed response; the Routes screen distinguishes "no data"
// from a legitimate zero by the per-row `updatedAtMs` age (AC6).

export interface PresenceCountRow {
  readonly routeId: string;
  readonly count: number;
  readonly updatedAtMs: number;
}

export async function getPresenceCounts(db: D1Database): Promise<Response> {
  const result = await db
    .prepare('SELECT route_id AS routeId, count, updated_at AS updatedAtMs FROM route_presence_counts')
    .all<PresenceCountRow>();
  const rows: PresenceCountRow[] = (result.results ?? []).map((row) => ({
    routeId: String(row.routeId),
    count: Number(row.count),
    updatedAtMs: Number(row.updatedAtMs),
  }));
  return Response.json(rows, {
    headers: {
      // Per-request snapshot; the DO's own 15 s cadence is the throttle.
      // Short cache so bursts of Routes-screen opens fan out.
      'Cache-Control': 'public, max-age=5, s-maxage=5',
    },
  });
}
