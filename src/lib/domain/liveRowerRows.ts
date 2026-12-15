// #1420 (RR-22) — the "On this route" list: who else is rowing the route,
// how far ahead or behind, and whether the gap is closing. Pure: the row
// page samples it once a second (FR2) from the roster the scene draws (FR6).

/** #1420 FR6 — the scene's stale rule (`remoteBoats`): faded from 10 s, gone at 30 s. */
export const LIVE_ROWER_STALE_MS = 10_000;
export const LIVE_ROWER_GONE_MS = 30_000;
/** #1420 FR3 — under this closing speed the gap reads as steady. */
export const STEADY_GAP_MPS = 0.1;
/** Reckoning past the last sample stops here, as the scene's does (RR-23 FR2). */
const MAX_RECKON_MS = 1_500;

export interface LiveRowerInput {
  readonly playerId: string;
  readonly displayName: string;
  /** Route position, m. */
  readonly distanceM: number;
  readonly speedMps: number;
  /** 1 up the route, -1 down it. */
  readonly dir?: 1 | -1;
  readonly strokeRate?: number;
  /** Local clock of the last sample, ms. */
  readonly tReceived: number;
}

export interface LocalRower {
  /** Route position, m. */
  readonly routeM: number;
  readonly speedMps: number;
  readonly dir: 1 | -1;
}

export type Closing = { readonly kind: 'catching'; readonly seconds: number } | { readonly kind: 'pulling-away' };

export interface LiveRowerRow {
  readonly playerId: string;
  readonly name: string;
  /** Where they are on the route, m (FR4: their dot on the map). */
  readonly routeM: number;
  /** Metres ahead of me in my direction of travel (negative: behind). */
  readonly aheadM: number;
  /** Heading the other way along the route from me. */
  readonly opposite: boolean;
  /** Split, seconds per 500 m; null when still. */
  readonly splitSPer500: number | null;
  readonly strokeRate: number | null;
  readonly closing: Closing | null;
  /** FR6 — no word for 10 s: shown greyed. */
  readonly stale: boolean;
}

/**
 * The rows, nearest first. A rower silent for `LIVE_ROWER_GONE_MS` is left
 * out; one silent for `LIVE_ROWER_STALE_MS` is marked stale.
 */
export const liveRowerRows = (rowers: readonly LiveRowerInput[], me: LocalRower, nowMs: number): LiveRowerRow[] => {
  const rows: LiveRowerRow[] = [];
  for (const r of rowers) {
    const age = Math.max(0, nowMs - r.tReceived);
    if (age >= LIVE_ROWER_GONE_MS) continue;
    const dir = r.dir ?? 1;
    const speed = r.speedMps > 0 ? r.speedMps : 0;
    const at = r.distanceM + (dir * speed * Math.min(age, MAX_RECKON_MS)) / 1000;
    const aheadM = (at - me.routeM) * me.dir;
    // Their speed along my direction of travel, and how fast the gap shrinks.
    const theirs = speed * dir * me.dir;
    const mine = me.speedMps > 0 ? me.speedMps : 0;
    const shrink = aheadM >= 0 ? mine - theirs : theirs - mine;
    const closing: Closing | null =
      Math.abs(shrink) < STEADY_GAP_MPS || aheadM === 0
        ? null
        : shrink > 0
          ? { kind: 'catching', seconds: Math.abs(aheadM) / shrink }
          : { kind: 'pulling-away' };
    rows.push({
      playerId: r.playerId,
      name: r.displayName.trim().length > 0 ? r.displayName.trim() : 'Guest',
      routeM: at,
      aheadM,
      opposite: dir !== me.dir,
      splitSPer500: speed > 0.05 ? 500 / speed : null,
      strokeRate: r.strokeRate !== undefined && r.strokeRate > 0 ? r.strokeRate : null,
      closing,
      stale: age >= LIVE_ROWER_STALE_MS,
    });
  }
  return rows.sort((a, b) => Math.abs(a.aheadM) - Math.abs(b.aheadM) || (a.playerId < b.playerId ? -1 : 1));
};

const clock = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

/** FR3 — "catching, 2:10 to reach" or "pulling away"; empty when steady. */
export const closingText = (c: Closing | null): string =>
  c === null ? '' : c.kind === 'catching' ? `catching, ${clock(c.seconds)} to reach` : 'pulling away';

/** FR1 — "1,200 m ahead", "35 m behind", "level". */
export const gapText = (aheadM: number): string => {
  const m = Math.round(Math.abs(aheadM));
  if (m === 0) return 'level';
  return `${m.toLocaleString('en-GB')} m ${aheadM > 0 ? 'ahead' : 'behind'}`;
};

/** A split, "2:05 /500 m". */
export const splitText = (s: number | null): string => (s === null ? '–' : `${clock(s)} /500 m`);

/** FR5 — "Sam W joined, 1.2 km ahead" / "Sam W left". */
export const joinLeaveNote = (kind: 'joined' | 'left', row: Pick<LiveRowerRow, 'name' | 'aheadM'>): string => {
  if (kind === 'left') return `${row.name} left`;
  const m = Math.abs(row.aheadM);
  const where = m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
  return Math.round(m) === 0 ? `${row.name} joined, level with you` : `${row.name} joined, ${where} ${row.aheadM > 0 ? 'ahead' : 'behind'}`;
};

/** FR5 — at most one note every this many ms. */
export const JOIN_NOTE_GAP_MS = 10_000;

/**
 * FR5 — which note to show, if any: the first rower who joined or left
 * since `before`, no sooner than `JOIN_NOTE_GAP_MS` after the last note and
 * never during a structured interval.
 */
export const nextJoinLeaveNote = (
  before: readonly LiveRowerRow[],
  after: readonly LiveRowerRow[],
  opts: { readonly nowMs: number; readonly lastNoteMs: number | null; readonly inInterval: boolean },
): string | null => {
  if (opts.inInterval) return null;
  if (opts.lastNoteMs !== null && opts.nowMs - opts.lastNoteMs < JOIN_NOTE_GAP_MS) return null;
  const had = new Set(before.map((r) => r.playerId));
  const has = new Set(after.map((r) => r.playerId));
  const joined = after.find((r) => !had.has(r.playerId));
  if (joined) return joinLeaveNote('joined', joined);
  const left = before.find((r) => !has.has(r.playerId));
  return left ? joinLeaveNote('left', left) : null;
};
