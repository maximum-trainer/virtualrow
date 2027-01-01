// Overpass fallback (option 1, the maintainer 12-13): answer the bake's Overpass queries
// from OSM data on disk instead of a live server.
//
// The bake asks four query builders (`buildWaterQueryForBox`,
// `buildOverpassSceneryQuery`, `buildLandCoverQuery`, the two built-form
// queries) and the waterway walk. Between them they use a small part of
// Overpass QL, and this evaluator implements exactly that part:
//
//   [out:json][timeout:N];            settings (ignored)
//   ( … );  ->.name                   union, optionally into a named set
//   node | way | relation | nwr       with any of these filters:
//     ["k"]  ["k"="v"]  ["k"!="v"]  ["k"~"re"]  ["k"!~"re"]
//     (around:R,lat,lng,lat,lng,…)    within R metres of the polyline
//     (s,w,n,e)                       touching the box
//     (w.set)  (bn.set)               nodes of those ways / ways on those nodes
//     (if:count_members() < N)  (if: number(t["k"]) > N)
//   .name;                            a named set
//   out geom [qt];                    elements as Overpass JSON with geometry
//
// Anything else throws `UnsupportedOverpassQuery`, and the bake asks a live
// Overpass server instead: a query this cannot read is never answered wrong.
//
// Semantics follow Overpass: `around` matches a way when any of its segments
// comes within R of any segment of the polyline (not when the way merely
// surrounds it), and a relation when any member node or way does. A bbox
// matches a way when any segment touches the box. A union collects every
// substatement's result, named or not (as Overpass's union_statement does).

import type { OsmMemberType, OsmNode, OsmRelation, OsmStore, OsmTags, OsmWay } from './opl';

export class UnsupportedOverpassQuery extends Error {
  override readonly name = 'UnsupportedOverpassQuery';
}

// ── the parsed query ──────────────────────────────────────────────────────

type ElementType = 'node' | 'way' | 'relation' | 'nwr';
type CompareOp = '<' | '<=' | '>' | '>=' | '==' | '!=';

interface TagFilter { readonly key: string; readonly op: 'exists' | '=' | '!=' | '~' | '!~'; readonly value?: string; readonly regex?: RegExp }
interface LatLng { readonly lat: number; readonly lng: number }
type Spatial =
  | { readonly kind: 'around'; readonly radius: number; readonly points: readonly LatLng[] }
  | { readonly kind: 'bbox'; readonly south: number; readonly west: number; readonly north: number; readonly east: number };
interface Recurse { readonly kind: 'w' | 'bn'; readonly set: string }
type Condition =
  | { readonly kind: 'count_members'; readonly op: CompareOp; readonly value: number }
  | { readonly kind: 'number'; readonly key: string; readonly op: CompareOp; readonly value: number };

type Statement =
  | { readonly kind: 'query'; readonly type: ElementType; readonly tags: readonly TagFilter[]; readonly spatial: readonly Spatial[]; readonly recurse: readonly Recurse[]; readonly conditions: readonly Condition[]; readonly into: string }
  | { readonly kind: 'set'; readonly from: string; readonly into: string }
  | { readonly kind: 'union'; readonly body: readonly Statement[]; readonly into: string }
  | { readonly kind: 'out'; readonly from: string };

export interface ParsedOverpassQuery {
  readonly statements: readonly Statement[];
}

// ── parsing ───────────────────────────────────────────────────────────────

const stripComments = (query: string): string =>
  query.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');

class Cursor {
  pos = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  skip(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos] ?? '')) this.pos += 1;
  }
  peek(): string {
    this.skip();
    return this.text[this.pos] ?? '';
  }
  done(): boolean {
    return this.peek() === '';
  }
  eat(token: string): boolean {
    this.skip();
    if (this.text.startsWith(token, this.pos)) {
      this.pos += token.length;
      return true;
    }
    return false;
  }
  expect(token: string): void {
    if (!this.eat(token)) this.fail(`expected "${token}"`);
  }
  word(): string {
    this.skip();
    const match = /^[A-Za-z_][\w:]*/.exec(this.text.slice(this.pos));
    if (!match) this.fail('expected a word');
    this.pos += match[0].length;
    return match[0];
  }
  quoted(): string {
    this.skip();
    const quote = this.text[this.pos];
    if (quote !== '"' && quote !== "'") return this.word();
    let out = '';
    this.pos += 1;
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos] ?? '';
      this.pos += 1;
      if (ch === '\\') {
        out += this.text[this.pos] ?? '';
        this.pos += 1;
      } else if (ch === quote) {
        return out;
      } else {
        out += ch;
      }
    }
    return this.fail('unterminated string');
  }
  /** The text up to the bracket that closes one already eaten, respecting nesting and strings. */
  until(open: string, close: string): string {
    let depth = 1;
    const start = this.pos;
    let quote = '';
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos] ?? '';
      if (quote) {
        if (ch === '\\') this.pos += 1;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          const inner = this.text.slice(start, this.pos);
          this.pos += 1;
          return inner;
        }
      }
      this.pos += 1;
    }
    return this.fail(`unclosed "${open}"`);
  }
  fail(message: string): never {
    throw new UnsupportedOverpassQuery(`${message} at ${this.pos}: ${this.text.slice(this.pos, this.pos + 40).replace(/\s+/g, ' ')}`);
  }
}

const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;
const COMPARE = /^(<=|>=|==|!=|<|>)$/;

const parseCondition = (text: string, cursor: Cursor): Condition => {
  const body = text.trim();
  const count = new RegExp(String.raw`^count_members\(\s*\)\s*(<=|>=|==|!=|<|>)\s*(${NUMBER})$`).exec(body);
  if (count) return { kind: 'count_members', op: count[1] as CompareOp, value: Number(count[2]) };
  const number = new RegExp(String.raw`^number\(\s*t\[\s*"([^"]+)"\s*\]\s*\)\s*(<=|>=|==|!=|<|>)\s*(${NUMBER})$`).exec(body);
  if (number && COMPARE.test(number[2] ?? '')) return { kind: 'number', key: number[1] ?? '', op: number[2] as CompareOp, value: Number(number[3]) };
  return cursor.fail(`unsupported condition "${body}"`);
};

const parseParenFilter = (cursor: Cursor, into: { spatial: Spatial[]; recurse: Recurse[]; conditions: Condition[] }): void => {
  const inner = cursor.until('(', ')').trim();
  if (inner.startsWith('around:')) {
    const numbers = inner.slice('around:'.length).split(',').map((s) => s.trim());
    if (numbers.length < 3 || numbers.length % 2 === 0 || numbers.some((n) => !new RegExp(`^${NUMBER}$`).test(n))) {
      cursor.fail('around takes a radius and lat,lng pairs');
    }
    const values = numbers.map(Number);
    const points: LatLng[] = [];
    for (let i = 1; i + 1 < values.length; i += 2) points.push({ lat: values[i] as number, lng: values[i + 1] as number });
    into.spatial.push({ kind: 'around', radius: values[0] as number, points });
    return;
  }
  if (inner.startsWith('if:')) {
    into.conditions.push(parseCondition(inner.slice(3), cursor));
    return;
  }
  const recurse = /^(w|bn)(?:\.([A-Za-z_]\w*))?$/.exec(inner);
  if (recurse) {
    into.recurse.push({ kind: recurse[1] as 'w' | 'bn', set: recurse[2] ?? '_' });
    return;
  }
  const box = new RegExp(`^(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})$`).exec(inner);
  if (box) {
    into.spatial.push({ kind: 'bbox', south: Number(box[1]), west: Number(box[2]), north: Number(box[3]), east: Number(box[4]) });
    return;
  }
  cursor.fail(`unsupported filter "(${inner})"`);
};

const parseTagFilter = (cursor: Cursor): TagFilter => {
  if (cursor.peek() === '!') cursor.fail('negated key filters are not supported');
  const key = cursor.quoted();
  if (cursor.eat(']')) return { key, op: 'exists' };
  let op: TagFilter['op'];
  if (cursor.eat('!~')) op = '!~';
  else if (cursor.eat('!=')) op = '!=';
  else if (cursor.eat('~')) op = '~';
  else if (cursor.eat('=')) op = '=';
  else return cursor.fail('expected a tag operator');
  const value = cursor.quoted();
  if (cursor.eat(',')) cursor.fail('regex flags are not supported');
  cursor.expect(']');
  if (op === '~' || op === '!~') {
    try {
      return { key, op, value, regex: new RegExp(value) };
    } catch {
      return cursor.fail(`bad regex "${value}"`);
    }
  }
  return { key, op, value };
};

const parseInto = (cursor: Cursor): string => {
  if (!cursor.eat('->')) return '_';
  cursor.expect('.');
  return cursor.word();
};

const ELEMENT_TYPES = new Set<ElementType>(['node', 'way', 'relation', 'nwr']);

const parseStatement = (cursor: Cursor): Statement => {
  if (cursor.eat('(')) {
    const body: Statement[] = [];
    while (!cursor.eat(')')) {
      if (cursor.done()) cursor.fail('unclosed union');
      body.push(parseStatement(cursor));
    }
    const into = parseInto(cursor);
    cursor.expect(';');
    return { kind: 'union', body, into };
  }
  if (cursor.eat('.')) {
    const from = cursor.word();
    const into = parseInto(cursor);
    cursor.expect(';');
    return { kind: 'set', from, into };
  }
  const word = cursor.word();
  if (word === 'out') {
    const modes: string[] = [];
    while (cursor.peek() !== ';' && !cursor.done()) modes.push(cursor.word());
    cursor.expect(';');
    if (!modes.includes('geom') || modes.some((m) => m !== 'geom' && m !== 'qt')) cursor.fail(`only "out geom [qt]" is supported, not "out ${modes.join(' ')}"`);
    return { kind: 'out', from: '_' };
  }
  if (!ELEMENT_TYPES.has(word as ElementType)) cursor.fail(`unsupported statement "${word}"`);
  const filters = { tags: [] as TagFilter[], spatial: [] as Spatial[], recurse: [] as Recurse[], conditions: [] as Condition[] };
  for (;;) {
    if (cursor.eat('[')) filters.tags.push(parseTagFilter(cursor));
    else if (cursor.eat('(')) parseParenFilter(cursor, filters);
    else break;
  }
  const into = parseInto(cursor);
  cursor.expect(';');
  const type = word as ElementType;
  for (const r of filters.recurse) {
    if ((r.kind === 'w' && type !== 'node') || (r.kind === 'bn' && type !== 'way')) cursor.fail(`(${r.kind}.…) on ${type} is not supported`);
  }
  if (filters.tags.length === 0 && filters.spatial.length === 0 && filters.recurse.length === 0) cursor.fail('a query with no filter would return the whole extract');
  return { kind: 'query', type, ...filters, into };
};

/** Parse a query this evaluator can answer; throws `UnsupportedOverpassQuery` otherwise. */
export const parseOverpassQuery = (query: string): ParsedOverpassQuery => {
  const cursor = new Cursor(stripComments(query));
  let settings = false;
  while (cursor.eat('[')) {
    const setting = cursor.until('[', ']');
    if (!/^(out:json|timeout:\d+|maxsize:\d+)$/.test(setting.trim())) cursor.fail(`unsupported setting [${setting}]`);
    settings = true;
  }
  if (settings) cursor.expect(';');
  const statements: Statement[] = [];
  while (!cursor.done()) statements.push(parseStatement(cursor));
  if (!statements.some((s) => s.kind === 'out')) cursor.fail('no out statement');
  return { statements };
};

// ── the area a query needs ────────────────────────────────────────────────

export interface Bounds { south: number; west: number; north: number; east: number }

const METRES_PER_DEGREE = 111_320;

const walkSpatial = (statements: readonly Statement[], visit: (s: Spatial) => void): void => {
  for (const statement of statements) {
    if (statement.kind === 'query') statement.spatial.forEach(visit);
    else if (statement.kind === 'union') walkSpatial(statement.body, visit);
  }
};

/** The box every spatial filter of the query reaches into, radius included; null when it has none. */
export const queryReach = (parsed: ParsedOverpassQuery): Bounds | null => {
  let reach: Bounds | null = null;
  const add = (south: number, west: number, north: number, east: number) => {
    reach = reach
      ? { south: Math.min(reach.south, south), west: Math.min(reach.west, west), north: Math.max(reach.north, north), east: Math.max(reach.east, east) }
      : { south, west, north, east };
  };
  walkSpatial(parsed.statements, (s) => {
    if (s.kind === 'bbox') add(s.south, s.west, s.north, s.east);
    else {
      for (const p of s.points) {
        const dLat = s.radius / METRES_PER_DEGREE;
        const dLng = s.radius / (METRES_PER_DEGREE * Math.max(0.01, Math.cos((p.lat * Math.PI) / 180)));
        add(p.lat - dLat, p.lng - dLng, p.lat + dLat, p.lng + dLng);
      }
    }
  });
  return reach;
};

// ── evaluation ────────────────────────────────────────────────────────────

interface ResultSet { nodes: Set<number>; ways: Set<number>; relations: Set<number> }
const emptySet = (): ResultSet => ({ nodes: new Set(), ways: new Set(), relations: new Set() });
const unionInto = (target: ResultSet, source: ResultSet): void => {
  source.nodes.forEach((id) => target.nodes.add(id));
  source.ways.forEach((id) => target.ways.add(id));
  source.relations.forEach((id) => target.relations.add(id));
};

const matchesTags = (tags: OsmTags | undefined, filters: readonly TagFilter[]): boolean =>
  filters.every((f) => {
    const value = tags?.[f.key];
    switch (f.op) {
      case 'exists':
        return value !== undefined;
      case '=':
        return value === f.value;
      case '!=':
        return value !== f.value;
      case '~':
        return value !== undefined && (f.regex as RegExp).test(value);
      case '!~':
        return value === undefined || !(f.regex as RegExp).test(value);
      default:
        return false;
    }
  });

/** Overpass `number()`: a whole numeric string, or NaN. */
const overpassNumber = (value: string | undefined): number =>
  value !== undefined && new RegExp(`^\\s*${NUMBER}\\s*$`).test(value) ? Number(value) : Number.NaN;

const compare = (a: number, op: CompareOp, b: number): boolean => {
  switch (op) {
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '==': return a === b;
    case '!=': return a !== b;
    default: return false;
  }
};

/** Metres east/north of an origin, equirectangular: within a few km the error is centimetres. */
interface Projection { x(lng: number): number; y(lat: number): number }
const projectionAt = (lat: number, lng: number): Projection => {
  const kx = METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
  return { x: (l) => (l - lng) * kx, y: (l) => (l - lat) * METRES_PER_DEGREE };
};

const pointSegmentDistance = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const segmentsCross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean => {
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};

const segmentDistance = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number =>
  segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)
    ? 0
    : Math.min(
      pointSegmentDistance(ax, ay, cx, cy, dx, dy),
      pointSegmentDistance(bx, by, cx, cy, dx, dy),
      pointSegmentDistance(cx, cy, ax, ay, bx, by),
      pointSegmentDistance(dx, dy, ax, ay, bx, by),
    );

/** One `around` filter, ready to test points and segments against. */
class AroundTest {
  private readonly xs: number[];
  private readonly ys: number[];
  private readonly box: { minX: number; minY: number; maxX: number; maxY: number };
  private readonly radius: number;
  constructor(radius: number, points: readonly LatLng[], proj: Projection) {
    this.radius = radius;
    this.xs = points.map((p) => proj.x(p.lng));
    this.ys = points.map((p) => proj.y(p.lat));
    this.box = {
      minX: Math.min(...this.xs) - radius,
      minY: Math.min(...this.ys) - radius,
      maxX: Math.max(...this.xs) + radius,
      maxY: Math.max(...this.ys) + radius,
    };
  }
  /** Distance from segment a–b (metres, projected) to the polyline is within the radius. */
  segment(ax: number, ay: number, bx: number, by: number): boolean {
    const r = this.radius;
    if (Math.max(ax, bx) < this.box.minX || Math.min(ax, bx) > this.box.maxX || Math.max(ay, by) < this.box.minY || Math.min(ay, by) > this.box.maxY) return false;
    const n = this.xs.length;
    if (n === 1) return pointSegmentDistance(this.xs[0] as number, this.ys[0] as number, ax, ay, bx, by) <= r;
    for (let i = 1; i < n; i += 1) {
      const cx = this.xs[i - 1] as number;
      const cy = this.ys[i - 1] as number;
      const dx = this.xs[i] as number;
      const dy = this.ys[i] as number;
      if (Math.max(ax, bx) < Math.min(cx, dx) - r || Math.min(ax, bx) > Math.max(cx, dx) + r) continue;
      if (Math.max(ay, by) < Math.min(cy, dy) - r || Math.min(ay, by) > Math.max(cy, dy) + r) continue;
      if (segmentDistance(ax, ay, bx, by, cx, cy, dx, dy) <= r) return true;
    }
    return false;
  }
}

const segmentTouchesBox = (
  aLat: number, aLng: number, bLat: number, bLng: number,
  box: { south: number; west: number; north: number; east: number },
): boolean => {
  const inside = (lat: number, lng: number) => lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east;
  if (inside(aLat, aLng) || inside(bLat, bLng)) return true;
  if (Math.max(aLat, bLat) < box.south || Math.min(aLat, bLat) > box.north || Math.max(aLng, bLng) < box.west || Math.min(aLng, bLng) > box.east) return false;
  const edges: Array<[number, number, number, number]> = [
    [box.south, box.west, box.south, box.east],
    [box.south, box.east, box.north, box.east],
    [box.north, box.east, box.north, box.west],
    [box.north, box.west, box.south, box.west],
  ];
  return edges.some(([y1, x1, y2, x2]) => segmentsCross(aLng, aLat, bLng, bLat, x1, y1, x2, y2));
};

/** The way's located nodes, in order (a node outside the extract is skipped). */
const wayNodes = (store: OsmStore, way: OsmWay): OsmNode[] =>
  way.nodes.flatMap((ref) => {
    const node = store.nodes.get(ref);
    return node ? [node] : [];
  });

const nodesToWays = new WeakMap<OsmStore, Map<number, number[]>>();
const waysOfNode = (store: OsmStore): Map<number, number[]> => {
  let index = nodesToWays.get(store);
  if (!index) {
    index = new Map();
    for (const way of store.ways.values()) {
      for (const ref of way.nodes) {
        const list = index.get(ref);
        if (list) list.push(way.id);
        else index.set(ref, [way.id]);
      }
    }
    nodesToWays.set(store, index);
  }
  return index;
};

class Evaluator {
  readonly sets = new Map<string, ResultSet>();
  readonly store: OsmStore;
  constructor(store: OsmStore) {
    this.store = store;
  }

  set(name: string): ResultSet {
    return this.sets.get(name) ?? emptySet();
  }

  run(statements: readonly Statement[], output: ResultSet): void {
    for (const statement of statements) {
      if (statement.kind === 'out') unionInto(output, this.set(statement.from));
      else this.sets.set(statement.into, this.execute(statement));
    }
  }

  execute(statement: Exclude<Statement, { kind: 'out' }>): ResultSet {
    if (statement.kind === 'set') {
      const from = this.set(statement.from);
      return { nodes: new Set(from.nodes), ways: new Set(from.ways), relations: new Set(from.relations) };
    }
    if (statement.kind === 'union') {
      const result = emptySet();
      for (const sub of statement.body) {
        if (sub.kind === 'out') throw new UnsupportedOverpassQuery('out inside a union');
        const part = this.execute(sub);
        this.sets.set(sub.into, part);
        unionInto(result, part);
      }
      return result;
    }
    return this.query(statement);
  }

  query(q: Extract<Statement, { kind: 'query' }>): ResultSet {
    const result = emptySet();
    const store = this.store;
    const firstPoint = q.spatial.map((s) => (s.kind === 'around' ? s.points[0] : { lat: (s.south + s.north) / 2, lng: (s.west + s.east) / 2 }))[0];
    const proj = firstPoint ? projectionAt(firstPoint.lat, firstPoint.lng) : projectionAt(0, 0);
    const arounds = q.spatial.flatMap((s) => (s.kind === 'around' ? [new AroundTest(s.radius, s.points, proj)] : []));
    const boxes = q.spatial.flatMap((s) => (s.kind === 'bbox' ? [s] : []));

    const nodeOk = (node: OsmNode): boolean => {
      const x = proj.x(node.lon);
      const y = proj.y(node.lat);
      return arounds.every((a) => a.segment(x, y, x, y))
        && boxes.every((b) => node.lat >= b.south && node.lat <= b.north && node.lon >= b.west && node.lon <= b.east);
    };
    const wayOk = (way: OsmWay): boolean => {
      const nodes = wayNodes(store, way);
      if (nodes.length === 0) return false;
      const segments = (test: (a: OsmNode, b: OsmNode) => boolean) => {
        if (nodes.length === 1) return test(nodes[0] as OsmNode, nodes[0] as OsmNode);
        for (let i = 1; i < nodes.length; i += 1) if (test(nodes[i - 1] as OsmNode, nodes[i] as OsmNode)) return true;
        return false;
      };
      return arounds.every((a) => segments((p, n) => a.segment(proj.x(p.lon), proj.y(p.lat), proj.x(n.lon), proj.y(n.lat))))
        && boxes.every((b) => segments((p, n) => segmentTouchesBox(p.lat, p.lon, n.lat, n.lon, b)));
    };
    const relationOk = (relation: OsmRelation): boolean => {
      if (arounds.length === 0 && boxes.length === 0) return true;
      return relation.members.some((m) => {
        if (m.type === 'node') {
          const node = store.nodes.get(m.ref);
          return node !== undefined && nodeOk(node);
        }
        if (m.type === 'way') {
          const way = store.ways.get(m.ref);
          return way !== undefined && wayOk(way);
        }
        return false;
      });
    };
    const conditionsOk = (tags: OsmTags | undefined, memberCount: number): boolean =>
      q.conditions.every((c) => (c.kind === 'count_members' ? compare(memberCount, c.op, c.value) : compare(overpassNumber(tags?.[c.key]), c.op, c.value)));

    if (q.type === 'node' || q.type === 'nwr') {
      let candidates: Iterable<OsmNode> = store.nodes.values();
      const fromWays = q.recurse.filter((r) => r.kind === 'w');
      if (fromWays.length > 0) {
        const ids = new Set<number>();
        for (const r of fromWays) for (const wayId of this.set(r.set).ways) for (const ref of store.ways.get(wayId)?.nodes ?? []) ids.add(ref);
        candidates = [...ids].flatMap((id) => {
          const node = store.nodes.get(id);
          return node ? [node] : [];
        });
      }
      for (const node of candidates) {
        if (matchesTags(node.tags, q.tags) && conditionsOk(node.tags, 0) && (arounds.length + boxes.length === 0 || nodeOk(node))) result.nodes.add(node.id);
      }
    }
    if (q.type === 'way' || q.type === 'nwr') {
      let candidates: Iterable<OsmWay> = store.ways.values();
      const onNodes = q.recurse.filter((r) => r.kind === 'bn');
      if (onNodes.length > 0) {
        const index = waysOfNode(store);
        const ids = new Set<number>();
        for (const r of onNodes) for (const nodeId of this.set(r.set).nodes) for (const wayId of index.get(nodeId) ?? []) ids.add(wayId);
        candidates = [...ids].flatMap((id) => {
          const way = store.ways.get(id);
          return way ? [way] : [];
        });
      }
      for (const way of candidates) {
        if (matchesTags(way.tags, q.tags) && conditionsOk(way.tags, 0) && (arounds.length + boxes.length === 0 || wayOk(way))) result.ways.add(way.id);
      }
    }
    if (q.type === 'relation' || q.type === 'nwr') {
      for (const relation of store.relations.values()) {
        if (matchesTags(relation.tags, q.tags) && conditionsOk(relation.tags, relation.members.length) && relationOk(relation)) result.relations.add(relation.id);
      }
    }
    return result;
  }
}

// ── output, as Overpass JSON under `out geom` ─────────────────────────────

interface LatLon { lat: number; lon: number }
export interface LocalOverpassElement {
  type: OsmMemberType;
  id: number;
  lat?: number;
  lon?: number;
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  nodes?: number[];
  geometry?: LatLon[];
  members?: Array<{ type: OsmMemberType; ref: number; role: string; geometry?: LatLon[]; lat?: number; lon?: number }>;
  tags?: Record<string, string>;
}

const boundsOf = (points: readonly LatLon[]): LocalOverpassElement['bounds'] | undefined => {
  if (points.length === 0) return undefined;
  let minlat = Infinity;
  let minlon = Infinity;
  let maxlat = -Infinity;
  let maxlon = -Infinity;
  for (const p of points) {
    minlat = Math.min(minlat, p.lat);
    minlon = Math.min(minlon, p.lon);
    maxlat = Math.max(maxlat, p.lat);
    maxlon = Math.max(maxlon, p.lon);
  }
  return { minlat, minlon, maxlat, maxlon };
};

const withTags = (element: LocalOverpassElement, tags: OsmTags | undefined): LocalOverpassElement =>
  tags ? { ...element, tags: { ...tags } } : element;

const elementsOf = (store: OsmStore, set: ResultSet): LocalOverpassElement[] => {
  const out: LocalOverpassElement[] = [];
  for (const id of [...set.nodes].sort((a, b) => a - b)) {
    const node = store.nodes.get(id);
    if (node) out.push(withTags({ type: 'node', id, lat: node.lat, lon: node.lon }, node.tags));
  }
  for (const id of [...set.ways].sort((a, b) => a - b)) {
    const way = store.ways.get(id);
    if (!way) continue;
    const nodes = wayNodes(store, way);
    const geometry = nodes.map((n) => ({ lat: n.lat, lon: n.lon }));
    const bounds = boundsOf(geometry);
    out.push(withTags({ type: 'way', id, ...(bounds ? { bounds } : {}), nodes: nodes.map((n) => n.id), geometry }, way.tags));
  }
  for (const id of [...set.relations].sort((a, b) => a - b)) {
    const relation = store.relations.get(id);
    if (!relation) continue;
    const all: LatLon[] = [];
    const members = relation.members.map((m) => {
      if (m.type === 'node') {
        const node = store.nodes.get(m.ref);
        if (!node) return { type: m.type, ref: m.ref, role: m.role };
        all.push({ lat: node.lat, lon: node.lon });
        return { type: m.type, ref: m.ref, role: m.role, lat: node.lat, lon: node.lon };
      }
      if (m.type === 'way') {
        const way = store.ways.get(m.ref);
        if (!way) return { type: m.type, ref: m.ref, role: m.role };
        const geometry = wayNodes(store, way).map((n) => ({ lat: n.lat, lon: n.lon }));
        all.push(...geometry);
        return { type: m.type, ref: m.ref, role: m.role, geometry };
      }
      return { type: m.type, ref: m.ref, role: m.role };
    });
    const bounds = boundsOf(all);
    out.push(withTags({ type: 'relation', id, ...(bounds ? { bounds } : {}), members }, relation.tags));
  }
  return out;
};

/** Answer a parsed query from the store, as the `elements` of an Overpass JSON reply. */
export const evaluateOverpassQuery = (parsed: ParsedOverpassQuery, store: OsmStore): LocalOverpassElement[] => {
  const evaluator = new Evaluator(store);
  const output = emptySet();
  evaluator.run(parsed.statements, output);
  return elementsOf(store, output);
};

/** Every tag key a query filters on, for checking the extract keeps them. */
export const queryTagKeys = (parsed: ParsedOverpassQuery): Set<string> => {
  const keys = new Set<string>();
  const walk = (statements: readonly Statement[]) => {
    for (const s of statements) {
      if (s.kind === 'query') {
        s.tags.forEach((t) => keys.add(t.key));
        s.conditions.forEach((c) => {
          if (c.kind === 'number') keys.add(c.key);
        });
      } else if (s.kind === 'union') walk(s.body);
    }
  };
  walk(parsed.statements);
  return keys;
};

/**
 * Per statement that filters on tags, each one as `key` or, for an exact
 * match, `key=value`: an extract must keep one of them whole, or what the
 * statement asks for is not in it.
 */
export const queryTagSets = (parsed: ParsedOverpassQuery): string[][] => {
  const walk = (statements: readonly Statement[]): string[][] =>
    statements.flatMap((s) => {
      if (s.kind === 'union') return walk(s.body);
      if (s.kind !== 'query' || s.tags.length === 0) return [];
      return [s.tags.map((t) => (t.op === '=' ? `${t.key}=${t.value ?? ''}` : t.key))];
    });
  return walk(parsed.statements);
};
