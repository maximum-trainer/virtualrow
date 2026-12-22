/**
 * Procedural kit trees with leaf-cluster cards (`foliage-cards`,
 * docs/graphics-roadmap.md phase 2). Pure: a seed and a species shape in,
 * typed arrays out. `scripts/build-tree-cards.mjs` writes them to GLBs.
 *
 * The CAD kit drew a crown as a few ellipsoids, which reads as a toy at any
 * distance. Here a crown is a branching skeleton (da Vinci radii, branches
 * bent to stay inside an envelope fitted to the CAD tree's bounds) clothed in
 * alpha-tested leaf-cluster cards. Each card's normal points out of the crown
 * centre rather than along the quad, so the whole crown shades as one soft
 * volume (the usual real-time foliage trick) instead of as flat paper.
 *
 * Units are metres, y up, the trunk foot at the origin.
 */

/** Deterministic PRNG (mulberry32). */
export const rng = (seed) => {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a);
  return l > 1e-9 ? scale(a, 1 / l) : [0, 1, 0];
};
/** Any unit vector perpendicular to `d`. */
const perpendicular = (d) => norm(Math.abs(d[1]) < 0.9 ? cross(d, [0, 1, 0]) : cross(d, [1, 0, 0]));
/** Rotate `v` about unit `axis` by `angle` (Rodrigues). */
const rotate = (v, axis, angle) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
};

/**
 * A species' shape. Dimensions come from the CAD tree it replaces
 * (`build-tree-cards.mjs` reads them from its GLB); the rest is the habit.
 */
export const DEFAULT_SHAPE = {
  /** Total height, metres. */
  height: 20,
  /** Crown radius in plan, metres. */
  crownRadius: 7.5,
  /** Clear trunk below the crown, as a share of the height. */
  trunkShare: 0.3,
  /** Trunk radius at the foot, metres. */
  trunkRadius: 0.35,
  /** Main limbs off the trunk top. */
  limbs: 5,
  /** Children per branch. */
  fork: 3,
  /** Branch generations after the limbs. */
  depth: 4,
  /** Child branch angle off the parent, radians. */
  spread: 0.65,
  /** Child length over parent length. */
  lengthRatio: 0.72,
  /** Pull towards the light (+) or the ground (−) per generation. */
  tropism: 0.18,
  /** The crown's vertical shape: 1 an ellipsoid, < 1 flatter at the top. */
  crownTop: 1,
  /** Leaf cards per metre³ of crown envelope, before the budget. */
  cardEdge: 1.9,
  /** Card count budget. */
  cards: 1100,
  /** Leading shoot continues the trunk through the crown (birch, poplar). */
  excurrent: false,
  /** The leaf-atlas tiles this species' cards use (`LEAF_TILES`). */
  tiles: [0, 1, 2, 3],
};

/** The leaf atlas grid `cardMesh` maps tiles into (`leafAtlas.mjs`). */
export const ATLAS_GRID = { columns: 4, rows: 3 };

/** The crown envelope: centre and radii of the ellipsoid the branches stay in. */
export const crownEnvelope = (shape) => {
  const base = shape.height * shape.trunkShare;
  const half = (shape.height - base) / 2;
  return { centre: [0, base + half, 0], radii: [shape.crownRadius, half, shape.crownRadius] };
};

/** Where `p` sits in the envelope: < 1 inside, 1 on the surface. */
export const envelopeDepth = (env, p) => {
  const d = sub(p, env.centre);
  return Math.hypot(d[0] / env.radii[0], d[1] / env.radii[1], d[2] / env.radii[2]);
};

/** Crown AO at the core, before the height term. */
export const CROWN_AO_FLOOR = 0.45;
/** The share of the light left at the crown's foot, against its top (ca1-ca2: 0.75 barely showed, 0.55 blackened a poplar's foot). */
export const CROWN_AO_FOOT = 0.65;

/**
 * The ambient a leaf at `p` gets in its crown, 0..1, baked as `_AO`: open on
 * the skin, closing to {@link CROWN_AO_FLOOR} by a quarter of the way in, and
 * {@link CROWN_AO_FOOT} of the top's light at the crown's foot, under the leaves
 * above. The kit's CAD trees carry a ray-baked `_AO`; the card trees take
 * this from their envelope instead.
 */
export const crownAo = (env, p) => {
  const depth = Math.min(1, envelopeDepth(env, p));
  const t = Math.min(1, Math.max(0, (depth - 0.25) / 0.75));
  const open = t * t * (3 - 2 * t);
  const bottom = env.centre[1] - env.radii[1];
  const height = Math.min(1, Math.max(0, (p[1] - bottom) / (2 * env.radii[1])));
  return (CROWN_AO_FLOOR + (1 - CROWN_AO_FLOOR) * open) * (CROWN_AO_FOOT + (1 - CROWN_AO_FOOT) * height);
};

/** The bark's ambient at the ground, under the crown: a trunk sees the sky round its foot. */
export const BARK_GROUND_AO = 0.8;

/**
 * The ambient bark at `p` gets, 0..1, baked as `_AO`: {@link crownAo} from
 * the crown's base up, so a branch inside the crown is shaded like the
 * leaves round it (side-bank-overcast showed near-white branches through
 * the crowns), and down the trunk opening from the crown's foot to
 * {@link BARK_GROUND_AO} at the ground, the crown still overhead.
 */
export const barkAo = (env, p) => {
  const bottom = env.centre[1] - env.radii[1];
  if (p[1] >= bottom || bottom <= 0) return crownAo(env, p);
  const foot = crownAo(env, [p[0], bottom, p[2]]);
  const t = Math.max(0, p[1]) / bottom;
  return BARK_GROUND_AO + (foot - BARK_GROUND_AO) * t;
};

/**
 * The branching skeleton. Each segment: `{ a, b, ra, rb, generation }`;
 * `tips` are the twig ends the leaf cards cluster around.
 */
export const growSkeleton = (shape, seed) => {
  const s = { ...DEFAULT_SHAPE, ...shape };
  const r = rng(seed);
  const env = crownEnvelope(s);
  const segments = [];
  const tips = [];

  const trunkTop = [(r() - 0.5) * 0.04 * s.height, s.height * s.trunkShare, (r() - 0.5) * 0.04 * s.height];
  const trunkTopRadius = s.trunkRadius * 0.72;
  // The trunk in three pieces, so it can kink a little.
  let prev = [0, 0, 0];
  let prevR = s.trunkRadius;
  for (let i = 1; i <= 3; i += 1) {
    const t = i / 3;
    const p = add(scale(trunkTop, t), [(r() - 0.5) * 0.15, 0, (r() - 0.5) * 0.15]);
    const rad = s.trunkRadius + (trunkTopRadius - s.trunkRadius) * t;
    segments.push({ a: prev, b: p, ra: prevR, rb: rad, generation: 0 });
    prev = p;
    prevR = rad;
  }

  const crownHeight = s.height - trunkTop[1];
  const grow = (from, dir, length, radius, generation) => {
    // Bend towards the light, and back into the envelope near its skin.
    let d = norm(add(dir, [0, s.tropism, 0]));
    const ahead = add(from, scale(d, length));
    const depth = envelopeDepth(env, ahead);
    if (depth > 0.85) {
      const inward = norm(sub(env.centre, ahead));
      d = norm(add(d, scale(inward, Math.min(1.5, (depth - 0.85) * 3))));
    }
    const end = add(from, scale(d, length));
    const childRadius = radius * Math.sqrt(1 / s.fork) * 0.95;
    segments.push({ a: from, b: end, ra: radius, rb: Math.max(childRadius, 0.01), generation });
    if (generation >= s.depth || length < 0.25) {
      tips.push({ p: end, dir: d, generation });
      return;
    }
    // Leaves also cluster along the outer generations, not only at the tips.
    if (generation >= s.depth - 1) tips.push({ p: add(from, scale(d, length * 0.5)), dir: d, generation });
    const roll = r() * Math.PI * 2;
    const side = perpendicular(d);
    for (let k = 0; k < s.fork; k += 1) {
      const around = roll + (k / s.fork) * Math.PI * 2 + (r() - 0.5) * 0.6;
      const axis = rotate(side, d, around);
      const angle = s.spread * (0.75 + r() * 0.5) * (k === 0 && s.excurrent ? 0.25 : 1);
      const childDir = rotate(d, axis, angle);
      const childLength = length * s.lengthRatio * (0.8 + r() * 0.4);
      grow(end, childDir, childLength, childRadius, generation + 1);
    }
  };

  // A limb reaches about the crown's radius (a columnar crown's limbs stay short).
  const limbLength = Math.min(Math.max(crownHeight * 0.42, s.crownRadius * 0.55), s.crownRadius * 1.1);
  for (let i = 0; i < s.limbs; i += 1) {
    const around = (i / s.limbs) * Math.PI * 2 + r() * 0.8;
    const out = [Math.cos(around), 0, Math.sin(around)];
    const rise = s.excurrent ? 0.9 + r() * 0.4 : 0.55 + r() * 0.5;
    const dir = norm(add(out, [0, rise, 0]));
    const startY = trunkTop[1] + (s.excurrent ? (i / s.limbs) * crownHeight * 0.55 : r() * crownHeight * 0.08);
    // Up the leader (excurrent), or round the trunk top: never off the stem.
    const start = [trunkTop[0], startY, trunkTop[2]];
    const taper = s.excurrent ? 1 - 0.6 * ((startY - trunkTop[1]) / Math.max(crownHeight, 1e-3)) : 1;
    grow(start, dir, limbLength * taper * (0.8 + r() * 0.4), trunkTopRadius * (s.excurrent ? 0.4 : 0.62), 1);
  }
  if (s.excurrent) {
    // The leader carries on up the middle.
    grow(trunkTop, [0, 1, 0], crownHeight * 0.55, trunkTopRadius * 0.7, 1);
  }
  return { segments, tips, envelope: env };
};

/**
 * Leaf-cluster cards around the tips: `{ centre, size, normal, right, up, tile, flip }`.
 * `normal` is the crown normal at the card (out of the envelope centre).
 */
export const placeCards = (skeleton, shape, seed, budget = (shape.cards ?? DEFAULT_SHAPE.cards)) => {
  const s = { ...DEFAULT_SHAPE, ...shape };
  const r = rng(seed ^ 0x9e3779b9);
  const env = skeleton.envelope;
  const tips = skeleton.tips;
  if (tips.length === 0 || budget <= 0) return [];
  // Card size grows as the budget falls, so a light rung keeps its volume.
  const crownVolume = (4 / 3) * Math.PI * env.radii[0] * env.radii[1] * env.radii[2];
  const natural = Math.cbrt(crownVolume / budget) * s.cardEdge;
  // `far-cards` — a light rung's cards may not outgrow a narrow crown: a
  // poplar's column read as a round tree (`maxCardOfRadius`, optional). Where
  // the cap bites, more cards (up to 4× the budget) keep the crown filled.
  const cap = s.maxCardOfRadius ? s.maxCardOfRadius * Math.min(env.radii[0], env.radii[2]) : Infinity;
  const size = Math.min(cap, natural);
  if (size < natural) budget = Math.min(budget * 4, Math.ceil(crownVolume / (size / s.cardEdge) ** 3));
  const perTip = Math.max(1, Math.round(budget / tips.length));
  const cards = [];
  for (const tip of tips) {
    for (let k = 0; k < perTip && cards.length < budget * 1.05; k += 1) {
      const jitter = [(r() - 0.5) * size, (r() - 0.5) * size * 0.8, (r() - 0.5) * size];
      const centre = add(tip.p, jitter);
      const rel = sub(centre, env.centre);
      const normal = norm([rel[0] / env.radii[0], (rel[1] / env.radii[1]) * 0.8 + 0.25, rel[2] / env.radii[2]]);
      // The quad faces a random way around its twig, tipped towards the light.
      const facing = norm(add(rotate(perpendicular(tip.dir), tip.dir, r() * Math.PI * 2), [0, 0.6, 0]));
      const right = norm(cross(facing, Math.abs(facing[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
      const up = norm(cross(right, facing));
      const spin = r() * Math.PI * 2;
      cards.push({
        centre,
        size: size * (0.75 + r() * 0.5),
        normal,
        right: rotate(right, facing, spin),
        up: rotate(up, facing, spin),
        tile: s.tiles[Math.floor(r() * s.tiles.length)],
        flip: r() < 0.5,
      });
    }
  }
  return cards;
};

/** A unit circle's `sides` points, for tube rings. */
const ring = (sides) => Array.from({ length: sides }, (_, i) => (i / sides) * Math.PI * 2);

/**
 * Bark tubes for the skeleton's segments, thinnest skipped (`minRadius`), the
 * side count by radius. Returns `{ positions, normals, indices }`, with
 * `uvs` given a `tile` and `ao` (`barkAo`) given the crown `envelope`.
 */
export const barkMesh = (skeleton, { minRadius = 0.025, maxGeneration = Infinity, tile, envelope, trunkMinRadius = 0, maxSides = Infinity } = {}) => {
  const positions = [];
  const ao = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  // The bark tile's rectangle in the atlas, inset from its edges (mips).
  const tw = 1 / ATLAS_GRID.columns;
  const th = 1 / ATLAS_GRID.rows;
  const inset = 0.04;
  const u0 = tile === undefined ? 0 : (tile % ATLAS_GRID.columns) * tw + tw * inset;
  const v0 = tile === undefined ? 0 : Math.floor(tile / ATLAS_GRID.columns) * th + th * inset;
  const uSpan = tw * (1 - 2 * inset);
  const vSpan = th * (1 - 2 * inset);
  for (const seg of skeleton.segments) {
    // The trunk (generation 0) stays whatever the rung: a coarse rung's
    // `minRadius` sheds twigs, not the stem the crown stands on.
    // A far rung thickens its trunk to `trunkMinRadius` and its limbs to
    // half that, as the CAD far rung's stem is: a true 0.3 m trunk is under
    // a pixel at 300 m, and without the limbs the crown cards start metres
    // above the trunk's top.
    const thick = seg.generation === 0 ? trunkMinRadius : seg.generation === 1 ? trunkMinRadius / 2 : 0;
    if ((seg.generation > 0 && Math.max(seg.ra, thick) < minRadius) || seg.generation > maxGeneration) continue;
    const ra = Math.max(seg.ra, thick);
    const rb = Math.max(seg.rb, thick);
    // `maxSides` — a far rung's stems are a few pixels wide: four sides do.
    const sides = Math.min(maxSides, ra > 0.2 ? 9 : ra > 0.08 ? 6 : 4);
    const axis = norm(sub(seg.b, seg.a));
    const u = perpendicular(axis);
    const v = cross(axis, u);
    const base = positions.length / 3;
    // Once round the tile, and along it by the segment's length over its
    // girth (capped at the tile), so the furrows keep their aspect.
    const along = Math.min(1, len(sub(seg.b, seg.a)) / (2 * Math.PI * ra));
    const ringAt = [...ring(sides), Math.PI * 2];
    for (const [end, radius, vt] of [
      [seg.a, ra, 0],
      [seg.b, rb, along],
    ]) {
      ringAt.forEach((t, k) => {
        const n = add(scale(u, Math.cos(t)), scale(v, Math.sin(t)));
        const at = add(end, scale(n, radius));
        positions.push(...at);
        normals.push(...n);
        if (envelope) ao.push(Math.round(barkAo(envelope, at) * 255));
        uvs.push(u0 + (k / sides) * uSpan, v0 + (1 - vt) * vSpan);
      });
    }
    const stride = sides + 1;
    for (let i = 0; i < sides; i += 1) {
      const a = base + i;
      const b = base + i + 1;
      const c = base + stride + i;
      const d = base + stride + i + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    ...(tile === undefined ? {} : { uvs: new Float32Array(uvs) }),
    ...(envelope ? { ao: new Uint8Array(ao) } : {}),
    indices: new Uint32Array(indices),
  };
};

/**
 * Double-sided card quads. Every vertex takes its card's crown normal (both
 * faces), and UVs pick its tile of the atlas ({@link ATLAS_GRID}). Returns
 * `{ positions, normals, uvs, indices }`.
 */
export const cardMesh = (cards, envelope) => {
  const positions = new Float32Array(cards.length * 8 * 3);
  // AO from the envelope, or each card's own \`ao\` (the treeline strip's
  // cards take their shape's), or none.
  const perCard = !envelope && cards.length > 0 && cards.every((c) => typeof c.ao === 'number');
  const ao = envelope || perCard ? new Uint8Array(cards.length * 8) : undefined;
  const normals = new Float32Array(cards.length * 8 * 3);
  const uvs = new Float32Array(cards.length * 8 * 2);
  const indices = new Uint32Array(cards.length * 12);
  cards.forEach((card, i) => {
    const h = card.size / 2;
    const corners = [
      add(add(card.centre, scale(card.right, -h)), scale(card.up, -h)),
      add(add(card.centre, scale(card.right, h)), scale(card.up, -h)),
      add(add(card.centre, scale(card.right, h)), scale(card.up, h)),
      add(add(card.centre, scale(card.right, -h)), scale(card.up, h)),
    ];
    const tw = 1 / ATLAS_GRID.columns;
    const th = 1 / ATLAS_GRID.rows;
    const u0 = (card.tile % ATLAS_GRID.columns) * tw;
    const v0 = Math.floor(card.tile / ATLAS_GRID.columns) * th;
    const tileUv = [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ].map(([u, v]) => [u0 + (card.flip ? 1 - u : u) * tw, v0 + v * th]);
    for (let side = 0; side < 2; side += 1) {
      for (let k = 0; k < 4; k += 1) {
        const vi = i * 8 + side * 4 + k;
        positions.set(corners[k], vi * 3);
        normals.set(card.normal, vi * 3);
        uvs.set(tileUv[k], vi * 2);
        if (ao) ao[vi] = Math.round((envelope ? crownAo(envelope, card.centre) : card.ao) * 255);
      }
    }
    const b = i * 8;
    indices.set([b, b + 1, b + 2, b, b + 2, b + 3, b + 4, b + 6, b + 5, b + 4, b + 7, b + 6], i * 12);
  });
  return { positions, normals, uvs, indices, ...(ao ? { ao } : {}) };
};

const shift = (skeleton, offset) => ({
  segments: skeleton.segments.map((s) => ({ ...s, a: add(s.a, offset), b: add(s.b, offset) })),
  tips: skeleton.tips.map((t) => ({ ...t, p: add(t.p, offset) })),
  envelope: { centre: add(skeleton.envelope.centre, offset), radii: skeleton.envelope.radii },
});

/**
 * A whole tree at one card budget: one skeleton, or a clump of `stems`
 * (birch, alder) each with its share of the crown. The skeleton depends only
 * on the shape and seed, so every rung of a tree has the same branches.
 * Returns `{ segments, cards }`.
 */
export const growTree = (shape, seed, budget) => {
  const s = { ...DEFAULT_SHAPE, ...shape };
  const stems = Math.max(1, s.stems ?? 1);
  if (stems === 1) {
    const skeleton = growSkeleton(s, seed);
    return { segments: skeleton.segments, cards: placeCards(skeleton, s, seed, budget), envelope: skeleton.envelope };
  }
  const r = rng(seed ^ 0x51ed27);
  const segments = [];
  const cards = [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < stems; i += 1) {
    const around = (i / stems) * Math.PI * 2 + r() * 0.9;
    const reach = s.crownRadius * (s.stemSpread ?? 0.4);
    const offset = [Math.cos(around) * reach, 0, Math.sin(around) * reach];
    const sub = {
      ...s,
      height: s.height * (0.82 + r() * 0.18),
      crownRadius: s.crownRadius * (1 - (s.stemSpread ?? 0.4)) * (0.9 + r() * 0.2),
      trunkRadius: s.trunkRadius / Math.sqrt(stems),
    };
    // The stem leans out from the clump's foot: grow it upright, then shear.
    const skeleton = growSkeleton(sub, seed + i * 7919);
    const lean = (p) => [p[0] + (offset[0] * p[1]) / sub.height, p[1], p[2] + (offset[2] * p[1]) / sub.height];
    const leaned = {
      segments: skeleton.segments.map((g) => ({ ...g, a: lean(g.a), b: lean(g.b) })),
      tips: skeleton.tips.map((t) => ({ ...t, p: lean(t.p) })),
      envelope: { centre: lean(skeleton.envelope.centre), radii: skeleton.envelope.radii },
    };
    for (let a = 0; a < 3; a += 1) {
      lo[a] = Math.min(lo[a], leaned.envelope.centre[a] - leaned.envelope.radii[a]);
      hi[a] = Math.max(hi[a], leaned.envelope.centre[a] + leaned.envelope.radii[a]);
    }
    segments.push(...leaned.segments);
    cards.push(...placeCards(leaned, sub, seed + i * 7919, Math.round(budget / stems)));
  }
  // A clump shades as one crown: the box round its stems' envelopes.
  const envelope = { centre: lo.map((v, a) => (v + hi[a]) / 2), radii: lo.map((v, a) => (hi[a] - v) / 2) };
  return { segments, cards, envelope };
};

export { shift };
