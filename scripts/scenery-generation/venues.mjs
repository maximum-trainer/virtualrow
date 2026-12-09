/**
 * Venues and anchored tier-r placements (route variations).
 *
 * One stretch of water carries many rownative courses: the Charles has
 * HOCR, DeWolfe to Soldiers Field, the Head of the Q and more, each a
 * different start, finish or direction. A boathouse authored at
 * "2 450 m along course 142" means nothing on course 61, so the
 * registry stores each tier-r placement as a real-world anchor (lat,
 * lng) inside a venue, and the engine resolves every anchor against the
 * geometry of whichever variation is being rowed.
 *
 * Pure functions, shared by the one-off migration (`--migrate`) and the
 * monthly run (`run.mjs`), so both place anchors the same way.
 *
 *   node scripts/scenery-generation/venues.mjs --sync [--summary <file>]   (monthly)
 *   node scripts/scenery-generation/venues.mjs --migrate --courses-dir <dir>
 *   node scripts/scenery-generation/venues.mjs --report
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const REGISTRY_PATH = join(ROOT, 'public', 'assets', 'scenery', 'route-placements.json');
const INDEX_PATH = join(ROOT, 'public', 'assets', 'rownative', 'rownative-index.json');

/** Same radius as `latLngToMeters` in `src/lib/utils/geoUtils.ts`. */
const EARTH_RADIUS_M = 6378137;
const DEG = Math.PI / 180;

/** Two courses whose centres sit this close share a venue (single-link). */
export const VENUE_LINK_RADIUS_M = 4000;

const toLocal = (lat, lng, origin) => ({
  x: (lng - origin.lng) * DEG * EARTH_RADIUS_M * Math.cos(origin.lat * DEG),
  y: (lat - origin.lat) * DEG * EARTH_RADIUS_M,
});

const fromLocal = (x, y, origin) => ({
  lat: origin.lat + y / (DEG * EARTH_RADIUS_M),
  lng: origin.lng + x / (DEG * EARTH_RADIUS_M * Math.cos(origin.lat * DEG)),
});

export const metresBetween = (a, b) => {
  const p = toLocal(b.lat, b.lng, a);
  return Math.hypot(p.x, p.y);
};

/**
 * The course line through its gates, in gate order: the centroid of each
 * rownative polygon. Rownative measures `distance_m` along this chain, so a
 * placement's progress maps onto it one to one.
 */
export const gateChain = (course) =>
  [...(course.polygons ?? [])]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .filter((p) => Array.isArray(p.points) && p.points.length > 0)
    .map((p) => ({
      lat: p.points.reduce((s, q) => s + q.lat, 0) / p.points.length,
      lng: p.points.reduce((s, q) => s + (q.lon ?? q.lng), 0) / p.points.length,
    }));

/**
 * Convert one course-relative placement (distance along, bank side, lateral
 * offset) into a real-world anchor, on the course it was authored for.
 * Distance is read as progress (`distance / courseMeters`), the way the
 * engine reads it, then laid on the gate chain.
 */
export const anchorFromPlacement = (placement, chain, courseMeters) => {
  if (chain.length < 2) return null;
  const origin = chain[0];
  const pts = chain.map((c) => toLocal(c.lat, c.lng, origin));
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    seg.push(len);
    total += len;
  }
  if (!(total > 0)) return null;
  const progress = courseMeters > 0
    ? Math.min(1, Math.max(0, placement.distanceAlongRouteMeters / courseMeters))
    : 0;
  let target = progress * total;
  let i = 0;
  while (i < seg.length - 1 && target > seg[i]) {
    target -= seg[i];
    i++;
  }
  const a = pts[i];
  const b = pts[i + 1];
  const t = seg[i] > 0 ? Math.min(1, target / seg[i]) : 0;
  const tx = (b.x - a.x) / (seg[i] || 1);
  const ty = (b.y - a.y) / (seg[i] || 1);
  // Right of travel in an east/north plane is (ty, -tx).
  const sign = placement.bankSide === 'right' ? 1 : placement.bankSide === 'left' ? -1 : 0;
  const lateral = Math.abs(placement.lateralOffsetMeters ?? 0);
  const x = a.x + (b.x - a.x) * t + ty * sign * lateral;
  const y = a.y + (b.y - a.y) * t - tx * sign * lateral;
  const { lat, lng } = fromLocal(x, y, origin);
  return { lat: Number(lat.toFixed(7)), lng: Number(lng.toFixed(7)) };
};

/** A registry anchor from a course placement plus its real-world point. */
export const toAnchor = (courseId, placement, point, gates) => {
  const anchor = {
    modelId: placement.modelId,
    assetPath: placement.assetPath,
    lat: point.lat,
    lng: point.lng,
    kind: placement.bankSide === 'centre' ? 'span' : 'bank',
    authoredLateralMeters: Math.abs(placement.lateralOffsetMeters ?? 0),
    orientationDegrees: placement.orientationDegrees ?? 0,
    scale: placement.scale ?? 1,
    sourceCourseId: courseId,
    sourceGates: gates,
  };
  if (typeof placement.castsShadow === 'boolean') anchor.castsShadow = placement.castsShadow;
  if (placement.sourceRun) anchor.sourceRun = placement.sourceRun;
  return anchor;
};

/**
 * One index row, from either shape: the bundled snapshot (`lat`, `lng`,
 * `distanceMeters`) or the mirror (`center_lat`, `center_lon`, `distance_m`).
 */
export const normaliseIndexEntry = (e) => ({
  id: String(e.id),
  name: e.name,
  lat: Number(e.lat ?? e.center_lat),
  lng: Number(e.lng ?? e.center_lon),
  distanceMeters: Number(e.distanceMeters ?? e.distance_m),
});

const centreOf = (entry) => ({ lat: entry.lat, lng: entry.lng });

/**
 * Group every course in the index into venues: single-link clusters of
 * course centres within {@link VENUE_LINK_RADIUS_M}. A course already in a
 * venue keeps it, so venue ids stay stable month to month; the id of a new
 * venue is the lowest course id in it.
 */
export const syncVenues = (venues, index) => {
  const next = Object.fromEntries(
    Object.entries(venues ?? {}).map(([id, v]) => [id, { ...v, courses: [...v.courses] }]),
  );
  const entries = index.map(normaliseIndexEntry).filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lng));
  const byId = new Map(entries.map((e) => [String(e.id), e]));
  const venueOf = new Map();
  for (const [vid, v] of Object.entries(next)) for (const c of v.courses) venueOf.set(c, vid);

  const added = [];
  // Repeat until stable: a new course can bridge to a venue through another new one.
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of entries) {
      const id = String(e.id);
      if (venueOf.has(id)) continue;
      let best = null;
      for (const [other, vid] of venueOf) {
        const o = byId.get(other);
        if (!o) continue;
        const d = metresBetween(centreOf(e), centreOf(o));
        if (d <= VENUE_LINK_RADIUS_M && (!best || d < best.d)) best = { vid, d };
      }
      if (best) {
        next[best.vid].courses.push(id);
        venueOf.set(id, best.vid);
        added.push({ courseId: id, venueId: best.vid });
        changed = true;
      }
    }
  }
  // Courses with no venue yet: cluster among themselves.
  const loose = entries.filter((e) => !venueOf.has(String(e.id)));
  const parent = new Map(loose.map((e) => [String(e.id), String(e.id)]));
  const find = (x) => {
    while (parent.get(x) !== x) x = parent.get(x);
    return x;
  };
  for (let i = 0; i < loose.length; i++) {
    for (let j = i + 1; j < loose.length; j++) {
      if (metresBetween(centreOf(loose[i]), centreOf(loose[j])) <= VENUE_LINK_RADIUS_M) {
        parent.set(find(String(loose[i].id)), find(String(loose[j].id)));
      }
    }
  }
  const groups = new Map();
  for (const e of loose) {
    const root = find(String(e.id));
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(String(e.id));
  }
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const sorted = ids.sort(byCourseId);
    const vid = `v-${sorted[0]}`;
    next[vid] = { name: byId.get(sorted[0]).name, courses: sorted, anchors: [] };
    for (const c of sorted) {
      venueOf.set(c, vid);
      added.push({ courseId: c, venueId: vid });
    }
  }
  for (const v of Object.values(next)) v.courses.sort(byCourseId);
  return { venues: sortKeys(next), added };
};

/** Put a single course into a venue of its own when no venue holds it. */
export const ensureVenueFor = (venues, courseId, indexEntry) => {
  for (const [vid, v] of Object.entries(venues)) if (v.courses.includes(courseId)) return vid;
  const vid = `v-${courseId}`;
  venues[vid] = { name: indexEntry?.name ?? courseId, courses: [courseId], anchors: [] };
  return vid;
};

const byCourseId = (a, b) => {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
};

const sortKeys = (obj) =>
  Object.fromEntries(Object.keys(obj).sort((a, b) => byCourseId(a.replace(/^v-/, ''), b.replace(/^v-/, ''))).map((k) => [k, obj[k]]));

/**
 * Add one course's placements to its venue as anchors. A placement that
 * cannot be anchored (course has fewer than two gates) is returned in
 * `unanchored` and stays a course-keyed placement.
 */
export const anchorCoursePlacements = ({ venues, courseId, course, indexEntry, placements }) => {
  const vid = ensureVenueFor(venues, courseId, indexEntry);
  const chain = gateChain(course);
  const courseMeters = Number(course.distance_m ?? indexEntry?.distanceMeters ?? 0);
  const unanchored = [];
  const venue = venues[vid];
  venue.anchors = venue.anchors.filter((a) => !placements.some((p) => p.modelId === a.modelId));
  for (const p of placements) {
    const point = anchorFromPlacement(p, chain, courseMeters);
    if (!point) {
      unanchored.push(p);
      continue;
    }
    venue.anchors.push(toAnchor(courseId, p, point, chain.length));
  }
  venue.anchors.sort((a, b) => (a.modelId < b.modelId ? -1 : a.modelId > b.modelId ? 1 : 0));
  return { venueId: vid, unanchored };
};

/** Same landmark across variations: two anchors with one slug this close are one object. */
export const DUPLICATE_RADIUS_M = 1500;

/** `r-142-weeks-footbridge` → `weeks-footbridge`. */
export const anchorSlug = (modelId) => modelId.replace(/^r-[A-Za-z0-9]+-/, '');

/**
 * Two courses of one venue often authored the same landmark (Weeks footbridge
 * on 142 and on 166). Keep one: the anchor laid on the course with the most
 * gates, whose line is closest to the real water. Returns the kept anchors and
 * the dropped ones, each with the anchor it gave way to.
 */
export const dedupeAnchors = (anchors) => {
  const ranked = [...anchors].sort(
    (a, b) => (b.sourceGates ?? 0) - (a.sourceGates ?? 0) || (a.modelId < b.modelId ? -1 : 1),
  );
  const kept = [];
  const dropped = [];
  for (const a of ranked) {
    const twin = kept.find(
      (k) => anchorSlug(k.modelId) === anchorSlug(a.modelId) && metresBetween(k, a) <= DUPLICATE_RADIUS_M,
    );
    if (twin) dropped.push({ anchor: a, keptAs: twin.modelId });
    else kept.push(a);
  }
  kept.sort((a, b) => (a.modelId < b.modelId ? -1 : a.modelId > b.modelId ? 1 : 0));
  return { kept, dropped };
};

/** Markdown table of every venue with anchors: which variations share which kits. */
export const formatVenueReport = (registry, index) => {
  const name = new Map(index.map((e) => [String(e.id), e.name]));
  const lines = ['| Venue | Variations (rownative ids) | Anchored kits |', '|---|---|---|'];
  for (const [vid, v] of Object.entries(registry.venues ?? {})) {
    if (v.anchors.length === 0) continue;
    const kits = v.anchors.map((a) => `\`${a.modelId}\``).join(', ');
    const courses = v.courses.map((c) => `${c} ${name.get(c) ?? ''}`.trim()).join('; ');
    lines.push(`| ${vid} ${v.name} | ${courses} | ${kits} |`);
  }
  return lines.join('\n');
};

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

/**
 * One-off: move every course-keyed placement into its venue as an anchor,
 * and file every rownative course under a venue. `--courses-dir` holds the
 * rownative course JSON (`<id>.json`) downloaded from the mirror.
 */
const migrate = async (coursesDir) => {
  const registry = await readJson(REGISTRY_PATH);
  const index = await readJson(INDEX_PATH);
  const indexById = new Map(index.map((e) => [String(e.id), e]));
  // Venues first, from every course in the index, so variations of one
  // stretch of water land in one venue before any anchor is filed.
  const { venues } = syncVenues(registry.venues ?? {}, index);
  const remaining = {};
  for (const [courseId, placements] of Object.entries(registry.placements ?? {})) {
    const course = await readJson(join(coursesDir, `${courseId}.json`));
    const { unanchored } = anchorCoursePlacements({
      venues,
      courseId,
      course,
      indexEntry: indexById.get(courseId),
      placements,
    });
    if (unanchored.length > 0) remaining[courseId] = unanchored;
  }
  for (const v of Object.values(venues)) {
    const { kept, dropped } = dedupeAnchors(v.anchors);
    v.anchors = kept;
    for (const d of dropped) console.error(`duplicate: ${d.anchor.modelId} → kept ${d.keptAs}`);
  }
  const out = { $schemaVersion: 3, placements: remaining, venues: syncVenues(venues, index).venues };
  await writeFile(REGISTRY_PATH, `${JSON.stringify(out, null, 2)}\n`);
  console.log(formatVenueReport(out, index));
};

/** Markdown for the PR body: which new variations joined which venue. */
export const formatSyncSummary = (added, registry, index) => {
  const name = new Map(index.map((e) => [String(e.id), e.name]));
  if (added.length === 0) return '### Route variations\n\nNo new rownative course to file under a venue.\n';
  const lines = ['### Route variations', '', '| Course | Venue | Kits it now draws |', '|---|---|---|'];
  for (const { courseId, venueId } of added) {
    const v = registry.venues[venueId];
    lines.push(`| ${courseId} ${name.get(courseId) ?? ''} | ${venueId} ${v.name} | ${v.anchors.length} |`);
  }
  return `${lines.join('\n')}\n`;
};

/**
 * Monthly: file every rownative course the index has gained under its venue,
 * so a new variation of the Charles draws the Charles kits from day one, with
 * no generation needed. Writes the registry only when something changed.
 */
const sync = async (argv) => {
  const { loadIndex } = await import('./plan.mjs');
  const registry = await readJson(REGISTRY_PATH);
  const { entries: index, source } = await loadIndex();
  const { venues, added } = syncVenues(registry.venues ?? {}, index);
  const next = { ...registry, $schemaVersion: 3, venues };
  if (added.length > 0) await writeFile(REGISTRY_PATH, `${JSON.stringify(next, null, 2)}\n`);
  const summary = formatSyncSummary(added, next, index);
  console.log(`index: ${index.length} courses (${source}); filed ${added.length} new variation(s)`);
  console.log(summary);
  const at = argv.indexOf('--summary');
  if (at >= 0) await writeFile(argv[at + 1], summary);
  if (process.env.GITHUB_OUTPUT) {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(process.env.GITHUB_OUTPUT, `tagged=${added.length}\nmonth=${new Date().toISOString().slice(0, 7)}\n`);
  }
};

const main = async () => {
  const argv = process.argv.slice(2);
  if (argv.includes('--sync')) {
    await sync(argv);
  } else if (argv.includes('--migrate')) {
    const at = argv.indexOf('--courses-dir');
    if (at < 0) throw new Error('--courses-dir <dir> is required');
    await migrate(resolve(argv[at + 1]));
  } else if (argv.includes('--report')) {
    console.log(formatVenueReport(await readJson(REGISTRY_PATH), await readJson(INDEX_PATH)));
  } else {
    console.error('usage: venues.mjs --sync [--summary <file>] | --migrate --courses-dir <dir> | --report');
    process.exit(2);
  }
};

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
