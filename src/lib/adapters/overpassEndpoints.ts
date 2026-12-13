/**
 * #1327 FR4 — the Overpass servers every client asks, in turn.
 *
 * Dan (12-13, second ask): spread the load over more servers, round robin, so
 * that none of them is overloaded. The bake (`scripts/bake-landscape-bundles.ts`),
 * the waterway walk (`OsmWaterwayPathProvider`) and the in-browser fallbacks
 * (`RouteEnrichmentService`, `LandscapeService`) all take their endpoints from
 * a rotation over this list:
 *
 *   - request N starts on eligible endpoint N mod k and fails over through
 *     the rest, so no server takes every first try;
 *   - a server that just failed (HTTP error, timeout, a 200 that is not the
 *     answer) cools down for OVERPASS_COOLDOWN_MS: it moves to the back of
 *     every order until then, so a busy server is left alone rather than hit
 *     again on the next query;
 *   - a regional mirror is offered only for a query whose area lies wholly
 *     inside its region, and an empty answer from it is not believed (the
 *     caller treats it as a failure and asks the next server).
 */
export const OVERPASS_API_URL = 'https://overpass-api.de/api/interpreter';
/** #741 FR4 — the public mirror. Since #1327 it shares the first try with the others. */
export const OVERPASS_MIRROR_URL = 'https://overpass.kumi.systems/api/interpreter';
/** VK Maps' instance (formerly maps.mail.ru), global, no stated request limit. */
export const OVERPASS_VK_URL = 'https://maps.vk.com/osm/tools/overpass/api/interpreter';
/**
 * Britain and Ireland only (operated by SomeoneElse on the OSM wiki list):
 * one small VM, IPv6 only, no metadata or attic data. Only courses inside
 * {@link BRITAIN_AND_IRELAND} are sent there.
 */
export const OVERPASS_UK_URL = 'https://overpass.atownsend.org.uk/api/interpreter';

export interface OverpassBounds {
  readonly south: number;
  readonly west: number;
  readonly north: number;
  readonly east: number;
}

/** Generous box around Great Britain, Ireland, the Isle of Man and the Channel Islands. */
export const BRITAIN_AND_IRELAND: OverpassBounds = { south: 49.0, west: -11.0, north: 61.0, east: 2.0 };

export interface OverpassServer {
  readonly url: string;
  /** Set for a regional mirror: it holds no data outside this box. */
  readonly region?: OverpassBounds;
}

/** Every public server, global ones first. */
export const OVERPASS_SERVERS: readonly OverpassServer[] = [
  { url: OVERPASS_MIRROR_URL },
  { url: OVERPASS_API_URL },
  { url: OVERPASS_VK_URL },
  { url: OVERPASS_UK_URL, region: BRITAIN_AND_IRELAND },
];

/** The global servers' URLs: what a query with no known area may use. */
export const OVERPASS_ENDPOINTS: readonly string[] = OVERPASS_SERVERS.filter((s) => !s.region).map((s) => s.url);

/**
 * Geofabrik's Overpass is a paid service keyed by account
 * (`https://overpass.geofabrik.de/<key>/api/interpreter`). It joins the
 * bake's rotation only when the `OVERPASS_GEOFABRIK_KEY` secret is set, and
 * never the browser's, which would publish the key.
 */
export const geofabrikServer = (key: string): OverpassServer => ({
  url: `https://overpass.geofabrik.de/${encodeURIComponent(key)}/api/interpreter`,
});

/** How long a server that just failed is moved to the back of every order. */
export const OVERPASS_COOLDOWN_MS = 120_000;

const NUMBER = /-?\d+(?:\.\d+)?/g;

/**
 * The area an Overpass QL query covers, read from its `around:R,lat,lng,…`
 * polylines and `(s,w,n,e)` boxes. Null when it names neither.
 */
export const queryBounds = (query: string): OverpassBounds | null => {
  const lats: number[] = [];
  const lngs: number[] = [];
  const add = (lat: number, lng: number) => {
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      lats.push(lat);
      lngs.push(lng);
    }
  };
  for (const match of query.matchAll(/around:\s*([-\d.,\s]+)/g)) {
    const numbers = (match[1]?.match(NUMBER) ?? []).map(Number).slice(1);
    for (let i = 0; i + 1 < numbers.length; i += 2) add(numbers[i] as number, numbers[i + 1] as number);
  }
  for (const match of query.matchAll(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g)) {
    add(Number(match[1]), Number(match[2]));
    add(Number(match[3]), Number(match[4]));
  }
  if (lats.length === 0) return null;
  return { south: Math.min(...lats), west: Math.min(...lngs), north: Math.max(...lats), east: Math.max(...lngs) };
};

const inside = (inner: OverpassBounds, outer: OverpassBounds): boolean =>
  inner.south >= outer.south && inner.north <= outer.north && inner.west >= outer.west && inner.east <= outer.east;

export interface OverpassRotation {
  /**
   * The endpoints for the next request: the servers that hold data for the
   * query's area, rotated one on from the last call, cooling servers last.
   */
  next(query?: string): readonly string[];
  /** Tell the rotation how a server answered; a failure starts its cool-down. */
  report(url: string, ok: boolean): void;
  /** Whether an empty answer from this server can be believed (not from a regional mirror). */
  trustsEmpty(url: string): boolean;
}

export const createOverpassRotation = (
  servers: readonly (string | OverpassServer)[] = OVERPASS_SERVERS,
  options: { now?: () => number; cooldownMs?: number } = {},
): OverpassRotation => {
  const list: OverpassServer[] = servers.map((s) => (typeof s === 'string' ? { url: s } : s));
  const now = options.now ?? (() => Date.now());
  const cooldownMs = options.cooldownMs ?? OVERPASS_COOLDOWN_MS;
  const coolingUntil = new Map<string, number>();
  let turn = 0;
  return {
    next: (query) => {
      const bounds = query === undefined ? null : queryBounds(query);
      const eligible = list.filter((s) => !s.region || (bounds !== null && inside(bounds, s.region))).map((s) => s.url);
      if (eligible.length === 0) return [];
      const start = turn % eligible.length;
      turn += 1;
      const rotated = [...eligible.slice(start), ...eligible.slice(0, start)];
      const t = now();
      const cooling = (url: string) => (coolingUntil.get(url) ?? 0) > t;
      return [...rotated.filter((u) => !cooling(u)), ...rotated.filter(cooling)];
    },
    report: (url, ok) => {
      if (ok) coolingUntil.delete(url);
      else coolingUntil.set(url, now() + cooldownMs);
    },
    trustsEmpty: (url) => !list.find((s) => s.url === url)?.region,
  };
};
