// #1144 FR1 — personal bests for the standard pieces, including the best
// effort inside a longer row (the fastest 2k within a 5k), from the 1 Hz
// sample stream.
//
// The stream is cumulative distance against elapsed time, linear between
// points. For a distance piece the fastest window is found by sliding it with
// one end on a sample and interpolating the other end; for a piecewise-linear
// curve the optimum always has one end on a breakpoint, so checking both
// "start on a sample" and "end on a sample" is exact. A time piece is the
// same with the roles swapped (most metres in T seconds).
//
// Pure, framework-free, strict-ready.

export type PieceId = '100m' | '500m' | '1k' | '2k' | '5k' | '6k' | '10k' | 'half' | '30min' | '60min';

export interface StandardPiece {
  readonly id: PieceId;
  readonly label: string;
  /** Distance pieces are timed over `amount` metres; time pieces count metres in `amount` seconds. */
  readonly kind: 'distance' | 'time';
  readonly amount: number;
}

export const STANDARD_PIECES: readonly StandardPiece[] = [
  { id: '100m', label: '100 m', kind: 'distance', amount: 100 },
  { id: '500m', label: '500 m', kind: 'distance', amount: 500 },
  { id: '1k', label: '1,000 m', kind: 'distance', amount: 1000 },
  { id: '2k', label: '2,000 m', kind: 'distance', amount: 2000 },
  { id: '5k', label: '5,000 m', kind: 'distance', amount: 5000 },
  { id: '6k', label: '6,000 m', kind: 'distance', amount: 6000 },
  { id: '10k', label: '10,000 m', kind: 'distance', amount: 10000 },
  { id: 'half', label: 'Half marathon', kind: 'distance', amount: 21097.5 },
  { id: '30min', label: '30 min', kind: 'time', amount: 1800 },
  { id: '60min', label: '60 min', kind: 'time', amount: 3600 },
];

export interface StreamPoint {
  /** Seconds since the row started. */
  readonly t: number;
  /** Cumulative metres. */
  readonly distance: number;
}

export interface BestEffort {
  readonly pieceId: PieceId;
  /** Seconds the piece took (a time piece: its own length). */
  readonly seconds: number;
  /** Metres covered (a distance piece: its own length). */
  readonly metres: number;
  /** Where in the row the window starts, seconds from the start. */
  readonly startSeconds: number;
}

export interface PersonalBest extends BestEffort {
  readonly sessionId: string;
  /** Epoch ms of the row that set it. */
  readonly achievedAt: number;
  /** The beaten PB, for the toast: seconds on a distance piece... */
  readonly previousSeconds?: number;
  /** ...metres on a time piece. */
  readonly previousMetres?: number;
}

const EPS = 1e-9;

/** Drop points that do not move forward in time, and clamp distance to never fall. */
const clean = (points: readonly StreamPoint[]): StreamPoint[] => {
  const out: StreamPoint[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.t) || !Number.isFinite(p.distance)) continue;
    const last = out[out.length - 1];
    if (last && (p.t <= last.t || p.distance < last.distance)) continue;
    out.push(p);
  }
  return out;
};

/** Time at which the curve reaches `d` (first time), searching from index `from`. */
const timeAtDistance = (pts: readonly StreamPoint[], d: number, from: number): { t: number; i: number } | null => {
  for (let i = Math.max(1, from); i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (b.distance + EPS >= d) {
      const span = b.distance - a.distance;
      const f = span <= EPS ? 1 : (d - a.distance) / span;
      return { t: a.t + Math.min(1, Math.max(0, f)) * (b.t - a.t), i };
    }
  }
  return null;
};

/** Last time at which the curve is still at or below `d` (searching backwards from `from`). */
const lastTimeAtDistance = (pts: readonly StreamPoint[], d: number, from: number): number | null => {
  for (let i = Math.min(from, pts.length - 1); i >= 1; i--) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (a.distance - EPS <= d) {
      const span = b.distance - a.distance;
      const f = span <= EPS ? 0 : (d - a.distance) / span;
      return a.t + Math.min(1, Math.max(0, f)) * (b.t - a.t);
    }
  }
  return null;
};

const distanceAtTime = (pts: readonly StreamPoint[], t: number, from: number): { d: number; i: number } | null => {
  for (let i = Math.max(1, from); i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (b.t + EPS >= t) {
      const f = (t - a.t) / (b.t - a.t);
      return { d: a.distance + Math.min(1, Math.max(0, f)) * (b.distance - a.distance), i };
    }
  }
  return null;
};

const fastestDistance = (pts: readonly StreamPoint[], metres: number): { seconds: number; start: number } | null => {
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (last.distance - first.distance + EPS < metres) return null;
  let best: { seconds: number; start: number } | null = null;
  // Start on a sample, end interpolated.
  let j = 1;
  for (let i = 0; i < pts.length; i++) {
    const s = pts[i]!;
    const end = timeAtDistance(pts, s.distance + metres, j);
    if (!end) break;
    j = end.i;
    const seconds = end.t - s.t;
    if (!best || seconds < best.seconds) best = { seconds, start: s.t };
  }
  // End on a sample, start interpolated (latest time still at the start distance).
  for (let i = pts.length - 1; i >= 1; i--) {
    const e = pts[i]!;
    const startD = e.distance - metres;
    if (startD < first.distance - EPS) break;
    const startT = lastTimeAtDistance(pts, startD, i);
    if (startT == null) continue;
    const seconds = e.t - startT;
    if (!best || seconds < best.seconds) best = { seconds, start: startT };
  }
  return best;
};

const mostMetres = (pts: readonly StreamPoint[], seconds: number): { metres: number; start: number } | null => {
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (last.t - first.t + EPS < seconds) return null;
  let best: { metres: number; start: number } | null = null;
  let j = 1;
  for (let i = 0; i < pts.length; i++) {
    const s = pts[i]!;
    if (s.t + seconds > last.t + EPS) break;
    const end = distanceAtTime(pts, s.t + seconds, j);
    if (!end) break;
    j = end.i;
    const metres = end.d - s.distance;
    if (!best || metres > best.metres) best = { metres, start: s.t };
  }
  let k = 1;
  for (let i = 0; i < pts.length; i++) {
    const e = pts[i]!;
    const startT = e.t - seconds;
    if (startT < first.t - EPS) continue;
    const start = distanceAtTime(pts, startT, k);
    if (!start) break;
    k = start.i;
    const metres = e.distance - start.d;
    if (!best || metres > best.metres) best = { metres, start: startT };
  }
  return best;
};

/** The best effort on every standard piece the row is long enough for. */
export const bestEffortsOf = (points: readonly StreamPoint[]): BestEffort[] => {
  const pts = clean(points);
  if (pts.length < 2) return [];
  const out: BestEffort[] = [];
  for (const piece of STANDARD_PIECES) {
    if (piece.kind === 'distance') {
      const r = fastestDistance(pts, piece.amount);
      if (r && r.seconds > 0) out.push({ pieceId: piece.id, seconds: r.seconds, metres: piece.amount, startSeconds: r.start });
    } else {
      const r = mostMetres(pts, piece.amount);
      if (r && r.metres > 0) out.push({ pieceId: piece.id, seconds: piece.amount, metres: r.metres, startSeconds: r.start });
    }
  }
  return out;
};

const kindOf = (id: PieceId): StandardPiece['kind'] => STANDARD_PIECES.find((p) => p.id === id)?.kind ?? 'distance';

const beats = (effort: BestEffort, pb: PersonalBest | undefined): boolean => {
  if (!pb) return true;
  return kindOf(effort.pieceId) === 'distance' ? effort.seconds < pb.seconds - EPS : effort.metres > pb.metres + EPS;
};

/**
 * Fold one row's best efforts into the stored PBs. `improved` lists the PBs
 * this row set, each carrying the value it beat (absent on a first effort).
 */
export const mergePersonalBests = (
  previous: readonly PersonalBest[],
  efforts: readonly BestEffort[],
  sessionId: string,
  achievedAt: number,
): { bests: PersonalBest[]; improved: PersonalBest[] } => {
  const byPiece = new Map<PieceId, PersonalBest>(previous.map((b) => [b.pieceId, b]));
  const improved: PersonalBest[] = [];
  for (const effort of efforts) {
    const old = byPiece.get(effort.pieceId);
    if (!beats(effort, old)) continue;
    const distance = kindOf(effort.pieceId) === 'distance';
    const pb: PersonalBest = {
      pieceId: effort.pieceId,
      seconds: effort.seconds,
      metres: effort.metres,
      sessionId,
      achievedAt,
      startSeconds: effort.startSeconds,
      ...(old && distance ? { previousSeconds: old.seconds } : {}),
      ...(old && !distance ? { previousMetres: old.metres } : {}),
    };
    byPiece.set(effort.pieceId, pb);
    improved.push(pb);
  }
  const order = (b: PersonalBest): number => STANDARD_PIECES.findIndex((p) => p.id === b.pieceId);
  return { bests: [...byPiece.values()].sort((a, b) => order(a) - order(b)), improved };
};
