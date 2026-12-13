// ============================================================================
// BRIDGE APPROACHES (#1323) — the roads, rails and paths that meet a bridge's
// deck on each bank, read from OSM so the scene can ramp the land up to it.
//
// An OSM bridge is the deck alone: a way tagged `bridge=*` whose first and
// last nodes are where it meets the land. The approach is whatever way of the
// same class (highway or railway) shares one of those end nodes. Its bearing
// says which way the ramp runs off the bank; the chain of same-class ways it
// continues into says how much room there is to come down; `highway=steps`
// and an approach that is itself a bridge (a viaduct) change what is built.
// ============================================================================

import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { localProjection, type Metres } from './shoreDetection';

/** What the deck carries, which sets the ramp's width, surface and gradient. */
export type RampCarriage = 'road' | 'rail' | 'foot';

/** How the land rises to the deck on one bank. */
export type ApproachKind = 'embankment' | 'viaduct' | 'steps';

export interface BridgeApproach {
  /** The bank, relative to the route's direction of travel. */
  side: 'left' | 'right';
  kind: ApproachKind;
  /**
   * Degrees the approach turns off the deck's own line, positive toward the
   * route's forward direction (downstream of the rower), negative back.
   */
  turnDegrees: number;
  /** Mapped length of the approach (the chain of same-class ways), metres. */
  lengthMetres: number;
}

const FOOT_HIGHWAYS = new Set(['footway', 'path', 'cycleway', 'pedestrian', 'steps', 'bridleway']);

/** #1323 — what a bridge (or approach) way carries. */
export const carriageFromTags = (tags: Record<string, string> = {}): RampCarriage => {
  if (tags['railway']) return 'rail';
  if (FOOT_HIGHWAYS.has(tags['highway'] ?? '')) return 'foot';
  return 'road';
};

const NOT_A_BRIDGE = new Set(['no', 'false', '0']);
const isBridgeWay = (tags: Record<string, string> | undefined): boolean => {
  const value = tags?.['bridge'];
  return typeof value === 'string' && value !== '' && !NOT_A_BRIDGE.has(value.toLowerCase());
};

/** Same broad class: a road meets a road, a railway a railway. */
const classOf = (tags: Record<string, string> | undefined): 'highway' | 'railway' | null => {
  if (tags?.['railway']) return 'railway';
  if (tags?.['highway']) return 'highway';
  return null;
};

/** How far along an approach its bearing is read. */
const BEARING_METRES = 40;
/** The longest approach chain followed; nothing longer is ever ramped. */
export const MAX_APPROACH_METRES = 400;

const sub = (a: Metres, b: Metres): Metres => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Metres): number => Math.hypot(v.x, v.y);

interface Walk {
  /** Points from the shared node outward. */
  points: Coordinate[];
  /** The node at the far end of this way. */
  farNode: number | undefined;
}

/** The way's geometry walked away from `node`, or null when it doesn't end there. */
const walkFrom = (way: OverpassElement, node: number): Walk | null => {
  const nodes = way.nodes ?? [];
  const geometry = way.geometry ?? [];
  if (nodes.length < 2 || nodes.length !== geometry.length) return null;
  const toCoord = (p: { lat: number; lon: number }): Coordinate => ({ lat: p.lat, lng: p.lon });
  if (nodes[0] === node) return { points: geometry.map(toCoord), farNode: nodes[nodes.length - 1] };
  if (nodes[nodes.length - 1] === node) {
    return { points: [...geometry].reverse().map(toCoord), farNode: nodes[0] };
  }
  return null;
};

/**
 * #1323 FR1 — the approaches to `bridge` on each bank: for each end node, the
 * first same-class way that starts or ends there (not the deck itself).
 * `route` and `index` are the rowed line and the point nearest the bridge,
 * which give the sides and the sign of each turn. Empty when the elements
 * carry no node ids (data cached before #1323) or nothing joins the deck.
 */
export const approachesFor = (
  bridge: OverpassElement,
  elements: readonly OverpassElement[],
  route: readonly Coordinate[],
  index: number,
): BridgeApproach[] => {
  const nodes = bridge.nodes ?? [];
  const geometry = bridge.geometry ?? [];
  const cls = classOf(bridge.tags);
  if (!cls || nodes.length < 2 || nodes.length !== geometry.length || route.length < 2) return [];
  const origin = { lat: geometry[0]!.lat, lng: geometry[0]!.lon };
  const { toMetres } = localProjection(origin);
  const a = route[Math.max(0, index - 1)]!;
  const b = route[Math.min(route.length - 1, index + 1)]!;
  const heading = sub(toMetres(b), toMetres(a));
  const headingLen = len(heading);
  if (headingLen === 0) return [];
  const routePoint = toMetres(route[Math.min(route.length - 1, Math.max(0, index))]!);

  // Ways by end node, once, so the chain walk below is linear.
  const byEndNode = new Map<number, OverpassElement[]>();
  for (const el of elements) {
    if (el === bridge || el.type !== 'way' || classOf(el.tags) !== cls) continue;
    const ns = el.nodes ?? [];
    for (const n of [ns[0], ns[ns.length - 1]]) {
      if (n === undefined) continue;
      const list = byEndNode.get(n) ?? [];
      list.push(el);
      byEndNode.set(n, list);
    }
  }

  const out: BridgeApproach[] = [];
  const ends: Array<{ node: number; at: number; other: number }> = [
    { node: nodes[0]!, at: 0, other: nodes.length - 1 },
    { node: nodes[nodes.length - 1]!, at: nodes.length - 1, other: 0 },
  ];
  for (const end of ends) {
    const first = byEndNode.get(end.node)?.find((w) => w.id !== bridge.id);
    if (!first) continue;
    const walk = walkFrom(first, end.node);
    if (!walk || walk.points.length < 2) continue;

    // Length: this way, then any single same-class way it runs on into.
    let lengthMetres = 0;
    const seen = new Set<OverpassElement>([bridge, first]);
    let current: Walk | null = walk;
    while (current && lengthMetres < MAX_APPROACH_METRES) {
      for (let i = 1; i < current.points.length; i += 1) {
        lengthMetres += len(sub(toMetres(current.points[i]!), toMetres(current.points[i - 1]!)));
      }
      const far: number | undefined = current.farNode;
      const nextWays: OverpassElement[] = far === undefined
        ? []
        : (byEndNode.get(far) ?? []).filter((w) => !seen.has(w) && !isBridgeWay(w.tags));
      const nextWay = nextWays.length === 1 ? nextWays[0]! : undefined;
      if (!nextWay || far === undefined) break;
      seen.add(nextWay);
      current = walkFrom(nextWay, far);
    }

    // Bearing over the first BEARING_METRES of the approach.
    const start = toMetres(walk.points[0]!);
    let reach = walk.points[walk.points.length - 1]!;
    let run = 0;
    for (let i = 1; i < walk.points.length; i += 1) {
      run += len(sub(toMetres(walk.points[i]!), toMetres(walk.points[i - 1]!)));
      if (run >= BEARING_METRES) {
        reach = walk.points[i]!;
        break;
      }
    }
    const q = sub(toMetres(reach), start);
    const deckEnd = toMetres({ lat: geometry[end.at]!.lat, lng: geometry[end.at]!.lon });
    const deckOther = toMetres({ lat: geometry[end.other]!.lat, lng: geometry[end.other]!.lon });
    const d = sub(deckEnd, deckOther);
    if (len(q) === 0 || len(d) === 0) continue;
    const angle = Math.atan2(d.x * q.y - d.y * q.x, d.x * q.x + d.y * q.y);
    // Positive when the approach leans toward the route's forward heading.
    const qUnit = { x: q.x / len(q), y: q.y / len(q) };
    const dUnit = { x: d.x / len(d), y: d.y / len(d) };
    const lean = (qUnit.x - dUnit.x) * heading.x + (qUnit.y - dUnit.y) * heading.y;
    const turnDegrees = (Math.sign(lean) || 1) * Math.abs((angle * 180) / Math.PI);

    // Left of the heading is anticlockwise of it (as `spansRoute`).
    const rel = sub(deckEnd, routePoint);
    const side: 'left' | 'right' = heading.x * rel.y - heading.y * rel.x > 0 ? 'left' : 'right';
    const kind: ApproachKind = first.tags?.['highway'] === 'steps'
      ? 'steps'
      : isBridgeWay(first.tags) ? 'viaduct' : 'embankment';
    out.push({
      side,
      kind,
      turnDegrees: Math.round(turnDegrees * 10) / 10,
      lengthMetres: Math.round(Math.min(lengthMetres, MAX_APPROACH_METRES)),
    });
  }
  return out;
};
