/**
 * Deterministic seeded PRNG, byte-identical to
 * `src/lib/scene/helpers.ts`'s `seededRandom`. Lives here so the
 * scenery port is three-free (`helpers.ts` imports three for other utilities).
 */
export const seededRandom = (seed: number): number => {
  const s = Math.sin(seed * 9301 + 49297) * 233280;
  return s - Math.floor(s);
};

/**
 * Non-zero uint32 hash of a routeId. Same shape as
 * `renderer/engine/fleet.ts`'s seed and `#947`'s building-tint seed — so
 * every per-route seam agrees on what counts as "the same route".
 */
export const hashRouteId = (routeId: string | null | undefined): number => {
  if (!routeId) return 1;
  let s = 2166136261 >>> 0;
  for (let i = 0; i < routeId.length; i += 1) {
    s = Math.imul(s, 16777619) ^ routeId.charCodeAt(i);
  }
  return (s >>> 0) || 1;
};

/**
 * #965 FR4 — a 0..1 random keyed by the route and an `(i, j, salt)` triple.
 * Same route + same lattice cell + same salt → same number across sessions,
 * users and sessions; two routes with the same cell differ.
 */
export const seededByRoute = (
  routeId: string | null | undefined,
  i: number,
  j: number,
  salt: number,
): number => {
  const r = hashRouteId(routeId);
  // Keep the mix in the sin-based family used throughout scenery so the
  // helper stays byte-identical to the shader-side seededRandom on the
  // same inputs when ported.
  const s = Math.sin(i * 127.1 + j * 311.7 + salt * 74.7 + r * 0.0001) * 43758.5453;
  return s - Math.floor(s);
};

/** A fractional hash of one number in [0, 1): the atlas painters' noise. */
export const hash01 = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A fractional hash of a lattice cell (i, j) and a salt, in [0, 1): the woodland plans' jitter. */
export const cellHash = (i: number, j: number, salt: number): number => {
  const s = Math.sin(i * 127.1 + j * 311.7 + salt * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
