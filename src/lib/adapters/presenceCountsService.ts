/**
 * Client for `GET /api/presence/counts` (issue #438, Phase 4 — FR6).
 *
 * Returns the whole `route_presence_counts` snapshot as an array. The
 * Routes screen polls this while open and stops when the user leaves;
 * per AC5 the cadence matches the DO's own 15 s snapshot. Opt-in
 * agnostic: counts are public (lobby semantics, D4).
 *
 * Effect-based with tagged errors so the UI can distinguish a legitimate
 * empty roster from an unreachable server (AC6 — "no data" state
 * depends on `updatedAtMs` age, not on an empty array).
 */
import { Data, Effect } from 'effect';
import { readApiBaseUrl } from './apiBaseUrl';

export interface PresenceCountRow {
  readonly routeId: string;
  readonly count: number;
  readonly updatedAtMs: number;
}

/** The server never answered: offline, DNS, CORS, proxy down. Retryable. */
export class PresenceCountsUnreachable extends Data.TaggedError('PresenceCountsUnreachable')<{
  readonly message: string;
}> {}

/** The server answered but the payload was not the agreed shape. */
export class PresenceCountsMalformed extends Data.TaggedError('PresenceCountsMalformed')<{
  readonly message: string;
}> {}

export type PresenceCountsError = PresenceCountsUnreachable | PresenceCountsMalformed;

export const PRESENCE_COUNTS_PATH = '/api/presence/counts';

export interface PresenceCountsServiceOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
}

const asRow = (value: unknown): PresenceCountRow | null => {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const routeId = v['routeId'];
  const count = v['count'];
  const updatedAtMs = v['updatedAtMs'];
  if (typeof routeId !== 'string') return null;
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null;
  if (typeof updatedAtMs !== 'number' || !Number.isFinite(updatedAtMs)) return null;
  return { routeId, count, updatedAtMs };
};

export class PresenceCountsService {
  private readonly baseUrl: string;
  private readonly doFetch: typeof fetch;

  constructor(options: PresenceCountsServiceOptions = {}) {
    const base = options.baseUrl ?? readApiBaseUrl() ?? '';
    this.baseUrl = base.replace(/\/+$/, '');
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  /** The whole roster. Resolves on 2xx; tagged failure otherwise. */
  fetchCounts(): Effect.Effect<readonly PresenceCountRow[], PresenceCountsError> {
    const url = `${this.baseUrl}${PRESENCE_COUNTS_PATH}`;
    const fetchStep: Effect.Effect<Response, PresenceCountsError> = Effect.tryPromise({
      try: () => this.doFetch(url),
      catch: (err): PresenceCountsError =>
        new PresenceCountsUnreachable({ message: err instanceof Error ? err.message : String(err) }),
    });
    return fetchStep.pipe(
      Effect.flatMap((res): Effect.Effect<unknown, PresenceCountsError> => {
        if (!res.ok) {
          return Effect.fail(new PresenceCountsUnreachable({ message: `HTTP ${res.status}` }));
        }
        return Effect.tryPromise({
          try: () => res.json(),
          catch: (err): PresenceCountsError =>
            new PresenceCountsMalformed({
              message: err instanceof Error ? err.message : 'unparseable body',
            }),
        });
      }),
      Effect.flatMap((body): Effect.Effect<readonly PresenceCountRow[], PresenceCountsError> => {
        if (!Array.isArray(body)) {
          return Effect.fail(new PresenceCountsMalformed({ message: 'expected array' }));
        }
        const rows: PresenceCountRow[] = [];
        for (const raw of body) {
          const row = asRow(raw);
          if (!row) {
            return Effect.fail(new PresenceCountsMalformed({ message: 'invalid row' }));
          }
          rows.push(row);
        }
        return Effect.succeed(rows as readonly PresenceCountRow[]);
      }),
    );
  }
}

export const presenceCountsService = new PresenceCountsService();
