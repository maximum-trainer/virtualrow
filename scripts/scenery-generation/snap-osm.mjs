/**
 * Snap venue kits to the OpenStreetMap feature they depict.
 *
 * A tier-r kit was placed by llm-cad as "N metres along course X", which can
 * miss the real landmark by a kilometre (the Newell boathouse on the Charles
 * sat 1.5 km off). For each anchor whose name picks out one real structure
 * (`weeks-footbridge`, `newell-boathouse`, `saratoga-monument`) this finds
 * the named OSM feature of the right kind near the venue and moves the
 * anchor onto it. Generic dressing (riprap, seawall, poplar row) has no one
 * place to be and is left where it is.
 *
 * Runs on the Actions runner (Overpass is reachable there, not from the
 * cloud sandbox):
 *
 *   node scripts/scenery-generation/snap-osm.mjs [--summary out.md] [--dry-run]
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROWNATIVE_COURSE_BASE_URL } from './plan.mjs';
import { gateChain, metresBetween } from './venues.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const REGISTRY_PATH = join(ROOT, 'public', 'assets', 'scenery', 'route-placements.json');

/** Furthest an authored kit may sit from the feature it depicts and still be moved. */
export const MAX_SNAP_M = 3000;

/**
 * Furthest a snapped bank kit may stand from the nearest course line. Past
 * it the variations cannot all draw it (the placement tests hold anchors to
 * the same 2 km), so the feature is taken for a namesake and the kit stays.
 */
export const MAX_SNAP_LATERAL_M = 2000;

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

/** Words that say what a kit is; one of them makes the kit a single structure worth snapping. */
const STRUCTURES = new Set([
  'bridge', 'footbridge', 'boathouse', 'tower', 'monument', 'mill', 'silos', 'pier', 'dam',
  'hotel', 'basilica', 'villa', 'gazebo', 'center', 'centre', 'docks', 'marina', 'club',
  'grosskraftwerk', 'kraftwerk', 'church', 'chapel', 'lighthouse', 'castle', 'station',
]);

/** Words that describe but do not name: never enough to match a feature on their own. */
const GENERIC = new Set([
  ...STRUCTURES,
  'arch', 'brick', 'stone', 'granite', 'basalt', 'timber', 'steel', 'girder', 'truss', 'lift',
  'vertical', 'bascule', 'bowstring', 'railway', 'rail', 'road', 'route', 'colonnade', 'house',
  'bell', 'finish', 'start', 'floating', 'passenger', 'with', 'steamer', 'spa', 'palace',
  'rowing', 'boat', 'lake', 'river', 'canal', 'creek', 'pond', 'bay', 'point', 'cove', 'south',
  'north', 'east', 'west', 'new', 'old', 'the', 'and', 'on', 'rock', 'cement', 'salt', 'piles',
  'pile', 'polder', 'vlot', 'riverfront', 'rowhouses', 'shingled', 'cape', 'cod', 'regatta',
  'wall', 'quay', 'jetty', 'lawn', 'bank', 'shore', 'riprap', 'seawall', 'levee', 'edge', 'grass',
  'reed', 'woods', 'wooded', 'ridge', 'treeline', 'willows', 'poplar', 'row', 'outcrops', 'rocky',
  'forested', 'mixed', 'hardwood', 'margin', 'beach', 'boulders', 'sand', 'meadow', 'piled',
  'towpath', 'fringe', 'revetment', 'bulkhead', 'stepped', 'marsh', 'flats', 'stand', 'island',
  'turning', 'bluff', 'park', 'gravel', 'houseboats', 'white', 'drc', 'sra',
]);

/** Tags that confirm a feature is the structure a kit's word names. */
const STRUCTURE_TAGS = {
  boathouse: (t) => t.building === 'boathouse' || t.leisure === 'sports_centre' || /rowing/.test(t.sport ?? ''),
  club: (t) => !!t.club || t.leisure === 'sports_centre' || /rowing/.test(t.sport ?? ''),
  center: (t) => t.leisure === 'sports_centre' || /rowing/.test(t.sport ?? ''),
  tower: (t) => t.man_made === 'tower' || t.building === 'tower',
  monument: (t) => t.historic === 'monument' || t.historic === 'memorial',
  mill: (t) => t.man_made === 'windmill' || t.man_made === 'watermill',
  silos: (t) => t.man_made === 'silo' || t.man_made === 'storage_tank',
  pier: (t) => t.man_made === 'pier',
  dam: (t) => t.waterway === 'dam',
  hotel: (t) => t.tourism === 'hotel',
  basilica: (t) => t.amenity === 'place_of_worship' || t.building === 'church' || t.building === 'basilica',
  church: (t) => t.amenity === 'place_of_worship' || t.building === 'church',
  grosskraftwerk: (t) => t.power === 'plant',
  kraftwerk: (t) => t.power === 'plant',
  gazebo: (t) => t.building === 'gazebo' || t.amenity === 'shelter',
  marina: (t) => t.leisure === 'marina',
  docks: (t) => t.leisure === 'marina' || t.man_made === 'pier',
};

/** OSM tags a bank kit may snap to; a span only snaps to a bridge. */
const BANK_KEYS = ['building', 'man_made', 'historic', 'tourism', 'amenity', 'leisure', 'club', 'power'];

export const normaliseName = (s) =>
  String(s)
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Road numbers a slug carries: `route-9` → 9, `i290` / `a12` → 290 / 12.
 * A highway bridge is often mapped with its `ref` and no name.
 */
const roadRefs = (tokens) =>
  tokens.flatMap((t, i) => {
    if (/^\d{1,4}$/.test(t) && (tokens[i - 1] === 'route' || tokens[i - 1] === 'highway')) return [t];
    const m = /^[a-z]{1,2}(\d{1,4})$/.exec(t);
    return m ? [m[1]] : [];
  });

/** `r-142-weeks-footbridge` → { tokens, distinctive: ['weeks'], refs: [], structural: true }. */
export const slugTerms = (modelId) => {
  const tokens = modelId.replace(/^r-[A-Za-z0-9]+-/, '').split('-').map(normaliseName).filter(Boolean);
  return {
    tokens,
    distinctive: tokens.filter((t) => !GENERIC.has(t) && /^[a-z]{3,}$/.test(t)),
    refs: roadRefs(tokens),
    structural: tokens.some((t) => STRUCTURES.has(t)),
  };
};

/** A kit the snap can look for: a named structure, or a bridge known by its road number. */
const nameable = (anchor) => {
  const t = slugTerms(anchor.modelId);
  return t.structural && (t.distinctive.length > 0 || (anchor.kind === 'span' && t.refs.length > 0));
};

/** `MA 9`, `US 20;MA 9` carry 9; `MA 90` does not. */
const refCarries = (ref, n) => String(ref ?? '').split(/[;,]/).some((r) => (r.match(/\d+/g) ?? []).includes(n));

/** Overpass element → { id, name, lat, lng, tags }, from `center`, a node, or a geometry. */
export const featureOf = (el) => {
  const name = el.tags?.name ?? el.tags?.ref;
  if (!name) return null;
  let lat = el.center?.lat ?? el.lat;
  let lng = el.center?.lon ?? el.lon;
  if ((lat === undefined || lng === undefined) && Array.isArray(el.geometry) && el.geometry.length > 0) {
    lat = el.geometry.reduce((s, p) => s + p.lat, 0) / el.geometry.length;
    lng = el.geometry.reduce((s, p) => s + p.lon, 0) / el.geometry.length;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { type: el.type, id: el.id, name, lat, lng, tags: el.tags };
};

const isBridge = (tags) => !!tags.bridge || tags.man_made === 'bridge';

/**
 * A place word names a feature when it starts one of the feature's words
 * (`krugkoppel` in "Krugkoppelbrücke"). A short word must be a whole word:
 * `cam` is the Cam, not "Cambridge".
 */
const namesWord = (paddedName, token) =>
  token.length >= 4 ? paddedName.includes(` ${token}`) : paddedName.includes(` ${token} `);

/** A span's kit word that says what crosses on it must agree with the bridge's tags. */
const spanAgrees = (tokens, tags) => {
  if (tokens.includes('railway') && !tags.railway) return false;
  if (tokens.includes('footbridge') && !['footway', 'cycleway', 'path', 'pedestrian'].includes(tags.highway ?? '')) return false;
  return true;
};
const kindFits = (kind, tags) =>
  kind === 'span'
    ? isBridge(tags)
    : !isBridge(tags) && !tags.natural && (tags.waterway === 'dam' || (!tags.waterway && BANK_KEYS.some((k) => tags[k])));

/**
 * A bank kit's name only picks a feature out when something besides the
 * place name agrees: a describing word in the feature's name ("Newell Boat
 * House" for `newell-boathouse`) or a tag for the structure (`historic=
 * monument` for `saratoga-monument`). "Harvard University IT" is not
 * `harvard-house-tower`. A span is confirmed by being a bridge.
 */
const corroborated = (terms, feature, kind) => {
  if (kind === 'span') return spanAgrees(terms.tokens, feature.tags);
  const squashed = normaliseName(feature.name).replace(/ /g, '');
  // "Harvard house" and "Dunster House" are names, not descriptions: the
  // feature must carry the pair, so "Harvard Towers" is not a Harvard house.
  const named = terms.tokens.every((t, i) => terms.tokens[i + 1] !== 'house' || !terms.distinctive.includes(t) || squashed.includes(`${t}house`));
  if (!named) return false;
  // The "house" of such a pair is part of the name, so it confirms only a
  // feature named for the house itself ("Dunster House"), not one that
  // borrows it: "Harvard House of Pizza" is not `harvard-house-tower`.
  const pairHalf = (i) =>
    terms.tokens[i] === 'house' &&
    terms.distinctive.includes(terms.tokens[i - 1]) &&
    normaliseName(feature.name) !== `${terms.tokens[i - 1]} house`;
  // Short words ("on", "the") would match inside any name.
  return terms.tokens.some(
    (t, i) => !terms.distinctive.includes(t) && !pairHalf(i) && ((t.length >= 4 && squashed.includes(t)) || STRUCTURE_TAGS[t]?.(feature.tags)),
  );
};

/**
 * The OSM feature a kit depicts, or why there is none. A match must name
 * every distinctive word of the kit, be of the kit's kind and lie within
 * {@link MAX_SNAP_M}. Several differently named matches are settled by the
 * one whose name shares most of the kit's words, then by the one with the
 * fewest words the kit does not have ("Dunster House" over "Dunster House
 * Mail Center"); a tie after that is left alone.
 */
export const matchAnchor = (anchor, features, chains = []) => {
  const terms = slugTerms(anchor.modelId);
  if (!terms.structural) return { skip: 'generic dressing' };
  if (terms.distinctive.length === 0 && anchor.kind === 'span' && terms.refs.length > 0) return matchByRef(anchor, terms, features, chains);
  if (terms.distinctive.length === 0) return { skip: 'no name to match' };
  const candidates = [];
  for (const f of features) {
    const name = ` ${normaliseName(f.name)} `;
    if (!terms.distinctive.every((t) => namesWord(name, t))) continue;
    if (!kindFits(anchor.kind, f.tags)) continue;
    if (!corroborated(terms, f, anchor.kind)) continue;
    const d = metresBetween(anchor, f);
    if (d > MAX_SNAP_M) continue;
    const score = terms.tokens.filter((t) => t.length >= 4 && name.includes(t)).length;
    const extra = name.trim().split(/\s+/).filter((w) => !terms.tokens.some((t) => w.startsWith(t))).length;
    candidates.push({ f, d, score, extra });
  }
  // A numbered span whose place word names no bridge ("Route 29" at
  // Schuylerville is mapped as NY 29): its road number still finds it.
  if (candidates.length === 0 && anchor.kind === 'span' && terms.refs.length > 0) return matchByRef(anchor, terms, features, chains);
  if (candidates.length === 0) return { skip: 'no OSM match' };
  const top = Math.max(...candidates.map((c) => c.score));
  const leanest = Math.min(...candidates.filter((c) => c.score === top).map((c) => c.extra));
  const best = candidates.filter((c) => c.score === top && c.extra === leanest);
  const names = new Set(best.map((c) => normaliseName(c.f.name)));
  if (names.size > 1 && anchor.kind === 'span' && oneStructure(best.map((c) => c.f))) {
    // The road on a bridge and the bridge's outline ("Krugkoppel" and
    // "Krugkoppelbrücke"): one structure, drawn from the outline.
    best.sort((a, b) => Number(b.f.tags.man_made === 'bridge') - Number(a.f.tags.man_made === 'bridge') || a.d - b.d);
    return { feature: best[0].f, distance: best[0].d };
  }
  if (names.size > 1) return { skip: `ambiguous: ${[...names].slice(0, 3).join(' / ')}` };
  best.sort((a, b) => a.d - b.d);
  return { feature: best[0].f, distance: best[0].d };
};

/** Bridge features this close together are one crossing mapped twice (its road and its outline). */
export const SAME_STRUCTURE_M = 120;
const oneStructure = (features) =>
  features.every((a) => features.every((b) => metresBetween(a, b) <= SAME_STRUCTURE_M));

/**
 * A span known only by its road number: a bridge carrying that road within
 * {@link MAX_SNAP_M}, the one nearest the course lines (the crossing over the
 * water, not an overpass on the same road ashore), else nearest the anchor.
 */
const matchByRef = (anchor, terms, features, chains) => {
  const candidates = features
    .filter((f) => isBridge(f.tags) && terms.refs.some((n) => refCarries(f.tags.ref, n)) && spanAgrees(terms.tokens, f.tags))
    .map((f) => ({ f, d: metresBetween(anchor, f) }))
    .filter((c) => c.d <= MAX_SNAP_M)
    .map((c) => ({ ...c, rank: chains.length > 0 ? distanceToChains(c.f, chains) : c.d }));
  if (candidates.length === 0) return { skip: 'no OSM match' };
  candidates.sort((a, b) => a.rank - b.rank || a.d - b.d);
  return { feature: candidates[0].f, distance: candidates[0].d };
};

/** Shortest distance from a point to any of the venue's course lines, metres. */
export const distanceToChains = (point, chains) => {
  let best = Infinity;
  for (const chain of chains) {
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1];
      const b = chain[i];
      const ax = 0;
      const ay = 0;
      const toXY = (p) => ({
        x: (p.lng - a.lng) * (Math.PI / 180) * 6378137 * Math.cos((a.lat * Math.PI) / 180),
        y: (p.lat - a.lat) * (Math.PI / 180) * 6378137,
      });
      const B = toXY(b);
      const P = toXY(point);
      const len2 = B.x * B.x + B.y * B.y;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((P.x - ax) * B.x + (P.y - ay) * B.y) / len2)) : 0;
      best = Math.min(best, Math.hypot(P.x - B.x * t, P.y - B.y * t));
    }
  }
  return best;
};

/**
 * Snap every venue's anchors. `featuresFor(venueId, venue)` returns the named
 * OSM features around that venue, or null when Overpass could not answer; `chainsFor(venue)` the gate chains of its
 * courses, so a moved bank kit's offset still lets every variation that
 * passes it draw it. Returns the next venues and one report row per anchor.
 */
export const snapVenues = async (venues, { featuresFor, chainsFor }) => {
  const next = structuredClone(venues);
  const rows = [];
  for (const [venueId, venue] of Object.entries(next)) {
    if (venue.anchors.length === 0) continue;
    const wanted = venue.anchors.filter(nameable);
    const features = wanted.length > 0 ? await featuresFor(venueId, venue) : [];
    const chains = wanted.length > 0 ? await chainsFor(venue) : [];
    venue.anchors = venue.anchors.map((anchor) => {
      const m = features === null ? { skip: 'Overpass did not answer for this venue' } : matchAnchor(anchor, features, chains);
      if (!m.feature) {
        rows.push({ venueId, modelId: anchor.modelId, skip: m.skip });
        return anchor;
      }
      const lat = Number(m.feature.lat.toFixed(7));
      const lng = Number(m.feature.lng.toFixed(7));
      const toLine = chains.length > 0 ? distanceToChains({ lat, lng }, chains) : anchor.authoredLateralMeters + m.distance;
      if (anchor.kind !== 'span' && toLine > MAX_SNAP_LATERAL_M) {
        rows.push({ venueId, modelId: anchor.modelId, skip: `${m.feature.name} is ${Math.round(toLine)} m from the course lines (over ${MAX_SNAP_LATERAL_M} m)` });
        return anchor;
      }
      rows.push({ venueId, modelId: anchor.modelId, moved: Math.round(m.distance), osm: m.feature.name });
      return {
        ...anchor,
        lat,
        lng,
        authoredLateralMeters: anchor.kind === 'span' ? 0 : Math.max(anchor.authoredLateralMeters, Math.round(toLine)),
        osm: { type: m.feature.type, id: m.feature.id, name: m.feature.name },
      };
    });
  }
  return { venues: next, rows };
};

export const formatSnapSummary = (rows) => {
  const moved = rows.filter((r) => r.osm);
  const lines = ['### Kits snapped to OpenStreetMap', ''];
  if (moved.length === 0) lines.push('No kit moved.');
  else {
    lines.push('| Venue | Kit | OSM feature | Moved (m) |', '|---|---|---|---|');
    for (const r of moved) lines.push(`| ${r.venueId} | \`${r.modelId}\` | ${r.osm} | ${r.moved} |`);
  }
  const skipped = rows.filter((r) => r.skip && r.skip !== 'generic dressing');
  if (skipped.length > 0) {
    lines.push('', '<details><summary>Named kits left in place</summary>', '');
    for (const r of skipped) lines.push(`- ${r.venueId} \`${r.modelId}\`: ${r.skip}`);
    lines.push('', '</details>');
  }
  return `${lines.join('\n')}\n`;
};

const bboxOf = (venue, padM) => {
  const pts = venue.anchors;
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const dLat = padM / 111_320;
  const dLng = padM / (111_320 * Math.cos((lat0 * Math.PI) / 180));
  return [
    Math.min(...pts.map((p) => p.lat)) - dLat,
    Math.min(...pts.map((p) => p.lng)) - dLng,
    Math.max(...pts.map((p) => p.lat)) + dLat,
    Math.max(...pts.map((p) => p.lng)) + dLng,
  ].map((n) => n.toFixed(5)).join(',');
};

const LOOSE = {
  a: 'aáàâäåą', c: 'cčç', d: 'dď', e: 'eéèêëěę', i: 'iíìîï', l: 'lľĺł', n: 'nňñń',
  o: 'oóòôöø', r: 'rřŕ', s: 'sšś', t: 'tť', u: 'uúùûüů', y: 'yý', z: 'zžźż',
};

/**
 * An Overpass name pattern for a set of place words that still finds the
 * accented spelling (`vysehrad` → "Vyšehradský", `grosskraftwerk` →
 * "Großkraftwerk"). Alternation, not character classes, so it holds when
 * Overpass reads the pattern byte by byte. The exact match is `matchAnchor`'s.
 */
export const namePattern = (words) =>
  [...new Set(words)]
    .map((w) =>
      w
        .split(/(ss)/)
        .map((part) =>
          part === 'ss'
            ? '(ss|ß)'
            : [...part]
                .map((ch) => {
                  const forms = LOOSE[ch];
                  if (!forms) return ch;
                  const all = [...new Set([...forms, ...forms.toUpperCase()])];
                  return `(${all.join('|')})`;
                })
                .join(''),
        )
        .join(''),
    )
    .join('|');

/**
 * Named structures and bridges in the box, then only those whose name could
 * carry one of the venue's place words. The name test runs on the set the
 * box already selected (`nwr.all[...]`): a value regex as the first filter
 * makes Overpass scan every name on the planet, which is what timed out.
 */
export const overpassQuery = (bbox, words, refs = []) => {
  const pick = `${[...BANK_KEYS, 'bridge'].map((k) => `nwr["name"]["${k}"](${bbox});`).join('')}way["name"]["waterway"="dam"](${bbox});`;
  // Bridges by road number: the same box-first order, the value regex on the box's set.
  const numbered = refs.length > 0
    ? `way["bridge"]["ref"](${bbox})->.r;way.r["ref"~"(^|[^0-9])(${[...new Set(refs)].join('|')})([^0-9]|$)"];`
    : '';
  if (!words || words.length === 0) {
    return numbered
      ? `[out:json][timeout:180];(${pick})->.all;${numbered.replace(/;$/, '->.n;')}(.all;.n;);out center tags;`
      : `[out:json][timeout:180];(${pick});out center tags;`;
  }
  const named = `nwr.all["name"~"${namePattern(words)}",i]`;
  return numbered
    ? `[out:json][timeout:180];(${pick})->.all;${numbered.replace(/;$/, '->.n;')}${named}->.m;(.m;.n;);out center tags;`
    : `[out:json][timeout:180];(${pick})->.all;${named};out center tags;`;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fetchOverpass = async (query, fetchFn = fetch) => {
  let lastError;
  for (const url of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'virtualrow-scenery-snap (github actions)' },
          body: `data=${encodeURIComponent(query)}`,
        });
        const text = await res.text();
        if (res.ok) {
          // Overpass can answer 200 with an XML error page, or JSON whose
          // `remark` says the query timed out: both are failures, not "nothing here".
          if (text.trimStart().startsWith('<')) {
            const said = [...text.matchAll(/<p>(?:<strong[^>]*>Error<\/strong>:)?\s*([^<]+)<\/p>/g)].map((m) => m[1].trim()).join(' ');
            throw new Error(`${url}: Overpass error page: ${said.slice(0, 200) || 'no message'}`);
          }
          const body = JSON.parse(text);
          if (body.remark && /error|timed out|runtime/i.test(body.remark)) throw new Error(`${url}: ${body.remark}`);
          return body.elements ?? [];
        }
        lastError = new Error(`${url} answered ${res.status}`);
      } catch (err) {
        lastError = err;
      }
      await sleep(5000 * (attempt + 1));
    }
  }
  throw lastError;
};

const main = async () => {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const registry = JSON.parse(await readFile(REGISTRY_PATH, 'utf8'));
  const chainCache = new Map();
  const chainsFor = async (venue) => {
    const out = [];
    for (const id of venue.courses) {
      if (!chainCache.has(id)) {
        try {
          const res = await fetch(`${ROWNATIVE_COURSE_BASE_URL}/${id}.json`);
          chainCache.set(id, res.ok ? gateChain(await res.json()) : []);
        } catch {
          chainCache.set(id, []);
        }
      }
      if (chainCache.get(id).length >= 2) out.push(chainCache.get(id));
    }
    return out;
  };
  const featuresFor = async (venueId, venue) => {
    const bbox = bboxOf(venue, MAX_SNAP_M);
    console.log(`[snap-osm] ${venueId}: querying ${bbox}`);
    try {
      const words = venue.anchors.flatMap((a) => (slugTerms(a.modelId).structural ? slugTerms(a.modelId).distinctive : []));
      const refs = venue.anchors.flatMap((a) => (a.kind === 'span' && slugTerms(a.modelId).structural ? slugTerms(a.modelId).refs : []));
      const elements = await fetchOverpass(overpassQuery(bbox, words, refs));
      return elements.map(featureOf).filter(Boolean);
    } catch (err) {
      // One venue Overpass could not answer keeps its kits where they are.
      console.warn(`[snap-osm] ${venueId}: Overpass failed (${err.message}); left in place`);
      return null;
    } finally {
      await sleep(2000);
    }
  };
  const { venues, rows } = await snapVenues(registry.venues ?? {}, { featuresFor, chainsFor });
  const summary = formatSnapSummary(rows);
  console.log(summary);
  const at = argv.indexOf('--summary');
  if (at >= 0) await writeFile(argv[at + 1], summary);
  const changed = JSON.stringify(venues) !== JSON.stringify(registry.venues ?? {});
  if (changed && !dryRun) await writeFile(REGISTRY_PATH, `${JSON.stringify({ ...registry, venues }, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(process.env.GITHUB_OUTPUT, `snapped=${changed && !dryRun ? rows.filter((r) => r.osm).length : 0}\n`);
  }
};

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
