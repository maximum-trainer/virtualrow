// #438 Phase 4 — `GET /api/presence/counts`.
//
// Reads the whole `route_presence_counts` snapshot the `RouteRoom` DO
// upserts every 15 s (Phase 3b). The Routes screen polls this endpoint
// while open and stops when the user leaves. Public endpoint — no auth
// (lobby counts are visible to everyone, D4) — rate-limit free for now
// because its working set is bounded by the route catalogue size.
//
// Shape (#1423, RR-25): `{ serverNowMs, rows: [{ routeId, count, updatedAtMs }] }`.
// An empty `rows` is well formed; the Routes screen tells "no data" from a
// legitimate zero by each row's age against `serverNowMs` (AC6).

export interface PresenceCountRow {
  readonly routeId: string;
  readonly count: number;
  readonly updatedAtMs: number;
}

/** #1423 (RR-25) FR4 — rows untouched this long are deleted. */
export const COUNT_ROW_TTL_MS = 24 * 60 * 60 * 1000;
/** ...by the counts handler, at most this often (per Worker isolate). */
export const COUNT_PRUNE_EVERY_MS = 60 * 60 * 1000;

let lastPruneMs = Number.NEGATIVE_INFINITY;

/** Test seam: forget the last prune. */
export const resetCountPrune = (): void => {
  lastPruneMs = Number.NEGATIVE_INFINITY;
};

export async function getPresenceCounts(db: D1Database, now: () => number = () => Date.now()): Promise<Response> {
  const serverNowMs = now();
  if (serverNowMs - lastPruneMs >= COUNT_PRUNE_EVERY_MS) {
    lastPruneMs = serverNowMs;
    await db.prepare('DELETE FROM route_presence_counts WHERE updated_at < ?').bind(serverNowMs - COUNT_ROW_TTL_MS).run();
  }
  const result = await db
    .prepare('SELECT route_id AS routeId, count, updated_at AS updatedAtMs FROM route_presence_counts')
    .all<PresenceCountRow>();
  const rows: PresenceCountRow[] = (result.results ?? []).map((row) => ({
    routeId: String(row.routeId),
    count: Number(row.count),
    updatedAtMs: Number(row.updatedAtMs),
  }));
  // #1423 FR3 — the server's clock rides along, so a browser judges a row's
  // age on the server's time, not its own.
  return Response.json(
    { serverNowMs, rows },
    {
      headers: {
        // Per-request snapshot; the DO's own 15 s cadence is the throttle.
        // Short cache so bursts of Routes-screen opens fan out.
        'Cache-Control': 'public, max-age=5, s-maxage=5',
      },
    },
  );
}
