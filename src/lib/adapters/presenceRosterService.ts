/**
 * #1425 (RR-27) FR1 — client for `GET /api/presence/roster/<routeId>`: who is
 * rowing a route now, for the route dialog's "Start alongside". Signed-in
 * rowers only; the Worker leaves the asker out. Effect-based with tagged
 * errors, like `PresenceCountsService`.
 */
import { Data, Effect } from 'effect';
import { readApiBaseUrl } from './apiBaseUrl';
import { readDirection, type PresenceDirection } from '../domain/presenceWire';
import { GUEST_NAME, sanitizePresenceName } from '../domain/presenceName';

/** One rower on the route now. */
export interface RouteRosterRow {
  readonly playerId: string;
  readonly name: string;
  /** Where they are along the route, m from its start. */
  readonly routeM: number;
  readonly dir: PresenceDirection;
  readonly speedMps: number;
  readonly strokeRate: number | null;
}

export class PresenceRosterUnreachable extends Data.TaggedError('PresenceRosterUnreachable')<{ readonly message: string }> {}
export class PresenceRosterRejected extends Data.TaggedError('PresenceRosterRejected')<{ readonly status: number }> {}
export class PresenceRosterSignedOut extends Data.TaggedError('PresenceRosterSignedOut')<{ readonly message: string }> {}
export type PresenceRosterError = PresenceRosterUnreachable | PresenceRosterRejected | PresenceRosterSignedOut;

export const PRESENCE_ROSTER_PATH = '/api/presence/roster/';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** One row of the body, or null when it is not one. */
export const readRosterRow = (raw: unknown): RouteRosterRow | null => {
  if (!raw || typeof raw !== 'object') return null;
  const v: Readonly<Record<string, unknown>> = { ...raw };
  const playerId = v['playerId'];
  const distanceM = v['distanceM'];
  const speedMps = v['speedMps'];
  if (typeof playerId !== 'string' || !finite(distanceM) || !finite(speedMps)) return null;
  const routeM = v['routeM'];
  const rate = v['strokeRate'];
  return {
    playerId,
    name: sanitizePresenceName(v['name']) ?? GUEST_NAME,
    routeM: finite(routeM) ? routeM : distanceM,
    dir: readDirection(v['dir']) ?? 1,
    speedMps,
    strokeRate: finite(rate) ? rate : null,
  };
};

/** The whole body: the rows it could read. */
export const readRosterBody = (body: unknown): readonly RouteRosterRow[] | null => {
  if (!body || typeof body !== 'object') return null;
  const v: Readonly<Record<string, unknown>> = { ...body };
  const rowers = v['rowers'];
  if (!Array.isArray(rowers)) return null;
  return rowers.flatMap((r) => {
    const row = readRosterRow(r);
    return row ? [row] : [];
  });
};

export interface PresenceRosterServiceOptions {
  readonly baseUrl?: string | null;
  readonly fetch?: typeof fetch;
  readonly getAccessToken?: () => string | null;
}

export class PresenceRosterService {
  readonly #baseUrl: string | null;
  readonly #fetch: typeof fetch;
  readonly #token: () => string | null;

  constructor(options: PresenceRosterServiceOptions = {}) {
    const base = options.baseUrl === undefined ? readApiBaseUrl() : options.baseUrl;
    this.#baseUrl = base ? base.replace(/\/+$/, '') : null;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#token = options.getAccessToken ?? (() => null);
  }

  /** False on a build without the Worker: the dialog shows no list. */
  get available(): boolean {
    return this.#baseUrl !== null;
  }

  /** The rowers on `routeId` now, nearest the start first. */
  fetchRoster(routeId: string): Effect.Effect<readonly RouteRosterRow[], PresenceRosterError> {
    const base = this.#baseUrl;
    if (!base) return Effect.fail(new PresenceRosterUnreachable({ message: 'no API base URL' }));
    const token = this.#token();
    if (!token) return Effect.fail(new PresenceRosterSignedOut({ message: 'Sign in to see who is rowing here.' }));
    const url = `${base}${PRESENCE_ROSTER_PATH}${encodeURIComponent(routeId)}`;
    return Effect.tryPromise({
      try: () => this.#fetch(url, { headers: { Authorization: `Bearer ${token}` } }),
      catch: (err): PresenceRosterError => new PresenceRosterUnreachable({ message: err instanceof Error ? err.message : String(err) }),
    }).pipe(
      Effect.flatMap((res) =>
        res.ok
          ? Effect.tryPromise({
              try: () => res.json(),
              catch: (): PresenceRosterError => new PresenceRosterRejected({ status: res.status }),
            })
          : Effect.fail(new PresenceRosterRejected({ status: res.status })),
      ),
      Effect.flatMap((body) => {
        const rows = readRosterBody(body);
        return rows ? Effect.succeed([...rows].sort((a, b) => a.routeM - b.routeM)) : Effect.fail(new PresenceRosterRejected({ status: 200 }));
      }),
    );
  }
}
