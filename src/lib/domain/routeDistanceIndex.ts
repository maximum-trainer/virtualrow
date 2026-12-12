/**
 * Nearest-route distance with a uniform lat/lng grid (#1149).
 *
 * The route-enrichment cache trim ranks buildings and lake outlines by their
 * distance to the route. It used to compare every vertex with every route
 * point through spread `Math.min`, O(vertices × route points); on the Charles
 * demo that was about two-thirds of a 4x-throttled boot. This index gives the
 * same distance as that brute force (same metric, exact pruning) in roughly
 * O(vertices × a few cells).
 *
 * Metric, unchanged from the trim: metres between `a` (the vertex) and `b`
 * with the longitude scaled by cos(a.lat).
 */

export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

export interface RouteDistanceIndex {
  /** Smallest distance in metres from any of `vertices` to any route point; 0 when either list is empty. */
  distanceTo(vertices: readonly LatLng[]): number;
  /** Route-point comparisons made so far: the work, for tests (wall time flakes under load). */
  readonly comparisons: number;
}

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG = 111_320;
/** Grid at most this many cells a side, so a ring scan stays cheap. */
const MAX_CELLS_PER_SIDE = 256;
/** Never finer than ~55 m of latitude. */
const MIN_CELL_DEG = 0.0005;

export function createRouteDistanceIndex(route: readonly LatLng[]): RouteDistanceIndex {
  if (route.length === 0) return { distanceTo: () => 0, comparisons: 0 };

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of route) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const cell = Math.max(MIN_CELL_DEG, (maxLat - minLat) / MAX_CELLS_PER_SIDE, (maxLng - minLng) / MAX_CELLS_PER_SIDE);
  const cols = Math.floor((maxLng - minLng) / cell) + 1;
  const rows = Math.floor((maxLat - minLat) / cell) + 1;
  const lats = new Float64Array(route.length);
  const lngs = new Float64Array(route.length);
  const cells = new Map<number, number[]>();
  route.forEach((p, k) => {
    lats[k] = p.lat;
    lngs[k] = p.lng;
    const i = Math.floor((p.lat - minLat) / cell);
    const j = Math.floor((p.lng - minLng) / cell);
    const key = i * cols + j;
    const list = cells.get(key);
    if (list) list.push(k);
    else cells.set(key, [k]);
  });

  let comparisons = 0;
  const nearest = (v: LatLng, bestSoFar: number): number => {
    // Cell of the vertex in grid coordinates, unclamped (it may lie outside).
    const ci = Math.floor((v.lat - minLat) / cell);
    const cj = Math.floor((v.lng - minLng) / cell);
    // Any point in Chebyshev ring k+1 is at least k whole cells away along one axis.
    const cosLat = Math.cos((v.lat * Math.PI) / 180);
    const lngScale = M_PER_DEG_LNG * cosLat;
    const minCellM = Math.min(cell * M_PER_DEG_LAT, cell * Math.abs(lngScale));
    // Squared metres inside the loop; one sqrt at the end.
    let best2 = bestSoFar === Infinity ? Infinity : bestSoFar * bestSoFar;
    // First ring that can touch the grid at all.
    const outside = Math.max(0, -ci, ci - (rows - 1), -cj, cj - (cols - 1));
    const lastRing = Math.max(ci, rows - 1 - ci, cj, cols - 1 - cj);
    for (let k = outside; k <= lastRing; k += 1) {
      if (k >= 1) {
        const bound = (k - 1) * minCellM;
        if (best2 <= bound * bound) break;
      }
      const iLo = Math.max(0, ci - k);
      const iHi = Math.min(rows - 1, ci + k);
      for (let i = iLo; i <= iHi; i += 1) {
        const onEdgeRow = i === ci - k || i === ci + k;
        const jLo = Math.max(0, cj - k);
        const jHi = Math.min(cols - 1, cj + k);
        for (let j = jLo; j <= jHi; j += 1) {
          if (!onEdgeRow && j !== cj - k && j !== cj + k) continue;
          const list = cells.get(i * cols + j);
          if (!list) continue;
          comparisons += list.length;
          for (const idx of list) {
            const dy = (v.lat - lats[idx]!) * M_PER_DEG_LAT;
            const dx = (v.lng - lngs[idx]!) * lngScale;
            const d2 = dx * dx + dy * dy;
            if (d2 < best2) best2 = d2;
          }
        }
      }
    }
    return Math.sqrt(best2);
  };

  return {
    get comparisons() {
      return comparisons;
    },
    distanceTo(vertices) {
      if (vertices.length === 0) return 0;
      let best = Infinity;
      for (const v of vertices) best = nearest(v, best);
      return best;
    },
  };
}
