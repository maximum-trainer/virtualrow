/**
 * #1146 RV-27 FR2 — ducks and swans on the water that scatter as the boat
 * comes within 15 m.
 *
 * Pure and framework-free: birds live in the route's own frame, `s` metres
 * along the course and `d` metres across it (positive on the side
 * `placeBoat` puts a positive lateral offset), and the engine turns
 * that into world matrices for the `w01` / `w02` kit GLBs. Everything here
 * is deterministic for a route key, so the same route has the same birds
 * on every row.
 *
 * Behaviour:
 * - **idle**: a slow paddle, a few centimetres a second.
 * - **scatter**: once the boat is within {@link SCATTER_RADIUS_M}, the bird
 *   swims (a duck half-runs, half-flaps) away from the boat's line, at its
 *   kind's escape speed, and a little away along the course. It stops at
 *   the water's edge ({@link BIRD_MAX_LATERAL_M}).
 * - **settled**: once the boat is {@link SETTLE_BEHIND_M} past, the bird
 *   eases to a stop where it is and goes back to idling; it does not
 *   scatter again on this pass.
 */

export type BirdKind = 'duck' | 'swan';

export type BirdMode = 'idle' | 'scatter' | 'settled';

export interface Bird {
  readonly kind: BirdKind;
  /** Metres along the course. */
  s: number;
  /** Metres across the course, from the centre line. */
  d: number;
  /** Swim direction relative to the course, radians (0 = along +s). */
  heading: number;
  mode: BirdMode;
  /** Velocity along / across the course, m/s. */
  vs: number;
  vd: number;
  /** 0..1, fixed per bird: its paddle phase and its tie-break side. */
  readonly seed: number;
  /** Seconds since it started to scatter (0 until then). */
  scatterSeconds: number;
}

/** The boat comes this close (metres) and the bird goes. */
export const SCATTER_RADIUS_M = 15;
/** Once the boat is this far past (metres), the bird settles. */
export const SETTLE_BEHIND_M = 40;
/** Escape speed across the course, m/s. */
export const ESCAPE_SPEED_MPS: Readonly<Record<BirdKind, number>> = { duck: 2.6, swan: 1.3 };
/** Escape speed along the course, away from the boat, m/s. */
export const ESCAPE_ALONG_MPS = 0.5;
/** Seconds to reach escape speed from rest. */
export const ESCAPE_RAMP_S = 0.25;
/** Birds stay this far inside the default 20 m half-width strip. */
export const BIRD_MAX_LATERAL_M = 16;
/** Birds are placed this far from the course line, at least and at most. */
export const BIRD_MIN_START_LATERAL_M = 2;
export const BIRD_MAX_START_LATERAL_M = 13;
/** Metres between groups, before the seeded jitter. */
export const GROUP_SPACING_M = 180;
/** Share of groups that are a pair of swans. */
export const SWAN_SHARE = 0.2;
/** Upper bound on birds per route, so a marathon course stays cheap. */
export const MAX_BIRDS = 160;

/** Mulberry32: a small seeded PRNG, enough for placement. */
export const prng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** FNV-1a of a route key, for the PRNG seed. */
export const routeSeed = (key: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

export const makeBird = (kind: BirdKind, s: number, d: number, seed = 0.5): Bird => ({
  kind,
  s,
  d,
  heading: seed * Math.PI * 2,
  mode: 'idle',
  vs: 0,
  vd: 0,
  seed,
  scatterSeconds: 0,
});

/**
 * The birds for a route: loose groups of one to four ducks, or a pair of
 * swans, every {@link GROUP_SPACING_M} or so, off the course line.
 */
export const planWildlife = (routeLengthM: number, routeKey: string): Bird[] => {
  const birds: Bird[] = [];
  if (!(routeLengthM > 0)) return birds;
  const rand = prng(routeSeed(routeKey));
  let s = 40 + rand() * GROUP_SPACING_M * 0.5;
  while (s < routeLengthM - 10 && birds.length < MAX_BIRDS) {
    const swans = rand() < SWAN_SHARE;
    const count = swans ? 2 : 1 + Math.floor(rand() * 4);
    const side = rand() < 0.5 ? -1 : 1;
    const centre = side * (BIRD_MIN_START_LATERAL_M + 1 + rand() * (BIRD_MAX_START_LATERAL_M - BIRD_MIN_START_LATERAL_M - 2));
    for (let i = 0; i < count && birds.length < MAX_BIRDS; i += 1) {
      const d = clampStart(centre + (rand() - 0.5) * 2.5);
      const along = Math.min(routeLengthM, Math.max(0, s + (rand() - 0.5) * 4));
      birds.push(makeBird(swans ? 'swan' : 'duck', along, d, rand()));
    }
    s += GROUP_SPACING_M * (0.6 + rand() * 0.8);
  }
  return birds;
};

const clampStart = (d: number): number => {
  const sign = d < 0 ? -1 : 1;
  return sign * Math.min(BIRD_MAX_START_LATERAL_M, Math.max(BIRD_MIN_START_LATERAL_M, Math.abs(d)));
};

/** The boat, in the same route frame. */
export interface BoatInRouteFrame {
  /** Metres along the course. */
  s: number;
  /** Metres across (the player rows the centre line: 0). */
  d: number;
}

const approach = (v: number, target: number, rate: number, dt: number): number => {
  const step = rate * dt;
  return Math.abs(target - v) <= step ? target : v + Math.sign(target - v) * step;
};

/**
 * Advance one bird by `dt` seconds with the boat where it is now. Mutates
 * and returns the bird. `t` is the scene clock, for the idle paddle.
 */
export const stepBird = (bird: Bird, boat: BoatInRouteFrame, dt: number, t: number): Bird => {
  const h = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
  const ds = bird.s - boat.s;
  const dd = bird.d - boat.d;
  const dist = Math.hypot(ds, dd);
  if (bird.mode === 'idle' && dist <= SCATTER_RADIUS_M) {
    bird.mode = 'scatter';
    bird.scatterSeconds = 0;
  }
  if (bird.mode === 'scatter' && -ds >= SETTLE_BEHIND_M) bird.mode = 'settled';

  if (bird.mode === 'scatter') {
    bird.scatterSeconds += h;
    const speed = ESCAPE_SPEED_MPS[bird.kind];
    const rate = speed / ESCAPE_RAMP_S;
    // Away from the boat's line; a bird dead on it breaks to its own side.
    const side = Math.abs(dd) > 0.05 ? Math.sign(dd) : bird.seed < 0.5 ? -1 : 1;
    const atEdge = Math.abs(bird.d) >= BIRD_MAX_LATERAL_M && Math.sign(bird.d) === side;
    bird.vd = approach(bird.vd, atEdge ? 0 : side * speed, rate, h);
    const alongSide = ds >= 0 ? 1 : -1;
    bird.vs = approach(bird.vs, alongSide * ESCAPE_ALONG_MPS, rate, h);
  } else {
    // Idle or settled: ease to a slow paddle.
    const paddle = 0.06 * Math.sin(t * 0.4 + bird.seed * 6.283);
    bird.vs = approach(bird.vs, paddle, 1, h);
    bird.vd = approach(bird.vd, 0, 1, h);
  }
  bird.s += bird.vs * h;
  bird.d = Math.max(-BIRD_MAX_LATERAL_M, Math.min(BIRD_MAX_LATERAL_M, bird.d + bird.vd * h));
  if (Math.hypot(bird.vs, bird.vd) > 0.05) bird.heading = Math.atan2(bird.vd, bird.vs);
  return bird;
};

/** Advance every bird within `range` metres (along the course) of the boat. */
export const stepWildlife = (
  birds: Bird[],
  boat: BoatInRouteFrame,
  dt: number,
  t: number,
  range = 400,
): void => {
  for (const b of birds) {
    if (Math.abs(b.s - boat.s) > range) continue;
    stepBird(b, boat, dt, t);
  }
};
