/**
 * #1142 — surface coordinates for the scull parts the lit shader paints
 * procedurally, written into the scenery-mesh `uv` attribute at load:
 *
 *   uv.z 4  a blade: (u, v) along the spoon from throat 0 to tip 1, and
 *           across it from the lower edge 0 to the upper 1 (FR3 patterns)
 *   uv.z 5  a loom: (along, around) the shaft in carbon-weave cells (FR1)
 *   uv.z -2 the hull's gelcoat: glossy under `scenery-pbr` (no (u, v))
 *   uv.z -3 turned or planked wood (`puppet-rower`): (along, across) the grain, metres
 *   uv.z -4 cloth: (along, across) the weave, metres
 *   uv.z -5 skin (no (u, v))
 *
 * -1 is a street lamp's glass (`markLampGlass`), which glows at dusk; the hull
 * shared it once and glowed along.
 *
 * The GLB stores each node's vertices quantised in a local box, so every
 * rule works in scull space (vertex × the node's world matrix). Pure and
 * GPU-free.
 */
import type { RowerLook } from '../../scene/rowerAppearance';

export const UV_BLADE = 4;
export const UV_CARBON = 5;
/**
 * `scenery-pbr` — a glossy gelcoat. Negative, so every other code test in
 * the shader (textured, leaf, card, blade, loom) reads it as flat colour.
 */
export const UV_GLOSS = -2;
export const UV_WOOD = -3;
export const UV_CLOTH = -4;
export const UV_SKIN = -5;


/** One carbon-weave cell, in metres along and around the loom. */
export const CARBON_CELL_METRES = 0.012;

type Vec3 = [number, number, number];

const transformPoint = (m: ArrayLike<number>, x: number, y: number, z: number): Vec3 => [
  (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0),
  (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0),
  (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0),
];


const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

const worldPositions = (positions: Float32Array, nodeWorld: ArrayLike<number>): Vec3[] => {
  const out: Vec3[] = [];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    out.push(transformPoint(nodeWorld, positions[i] ?? 0, positions[i + 1] ?? 0, positions[i + 2] ?? 0));
  }
  return out;
};

/**
 * The oar frame: `axis` from the gate out along the oar, `up` world-up made
 * square to it, `side` completing the frame.
 */
const oarFrame = (points: readonly Vec3[], pivot: Vec3): { axis: Vec3; up: Vec3; side: Vec3 } => {
  const c: Vec3 = [0, 0, 0];
  for (const p of points) {
    c[0] += p[0] / points.length;
    c[1] += p[1] / points.length;
    c[2] += p[2] / points.length;
  }
  // Out along the oar, from the gate to the part. A loom passes through the
  // gate, so its centroid can sit close to it; the horizontal reach then
  // still gives the side the blade is on.
  let axis = normalize([c[0] - pivot[0], c[1] - pivot[1], c[2] - pivot[2]]);
  if (Math.abs(axis[0]) < 0.5) axis = [Math.sign(c[0] - pivot[0]) || 1, 0, 0];
  const yUp: Vec3 = [0, 1, 0];
  const k = dot(yUp, axis);
  const up = normalize([yUp[0] - k * axis[0], yUp[1] - k * axis[1], yUp[2] - k * axis[2]]);
  const side: Vec3 = [
    axis[1] * up[2] - axis[2] * up[1],
    axis[2] * up[0] - axis[0] * up[2],
    axis[0] * up[1] - axis[1] * up[0],
  ];
  return { axis, up, side };
};

/** #1142 FR3 — blade (u, v, 4): u throat→tip (away from the gate), v low→high. */
export const bladeUvs = (positions: Float32Array, nodeWorld: ArrayLike<number>, pivot: Vec3): Float32Array => {
  const points = worldPositions(positions, nodeWorld);
  const { axis, up } = oarFrame(points, pivot);
  const along = points.map((p) => dot([p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]], axis));
  const across = points.map((p) => dot(p, up));
  const [a0, a1] = [Math.min(...along), Math.max(...along)];
  const [b0, b1] = [Math.min(...across), Math.max(...across)];
  const out = new Float32Array(points.length * 3);
  for (let i = 0; i < points.length; i += 1) {
    out[i * 3] = ((along[i] ?? 0) - a0) / (a1 - a0 || 1);
    out[i * 3 + 1] = ((across[i] ?? 0) - b0) / (b1 - b0 || 1);
    out[i * 3 + 2] = UV_BLADE;
  }
  return out;
};

/** #1142 FR1 — loom (along, around, 5) in carbon-weave cells. */
export const carbonUvs = (positions: Float32Array, nodeWorld: ArrayLike<number>, pivot: Vec3): Float32Array => {
  const points = worldPositions(positions, nodeWorld);
  const { axis, up, side } = oarFrame(points, pivot);
  const c: Vec3 = [0, 0, 0];
  for (const p of points) {
    c[0] += p[0] / points.length;
    c[1] += p[1] / points.length;
    c[2] += p[2] / points.length;
  }
  const out = new Float32Array(points.length * 3);
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const along = dot(d, axis);
    const radial: Vec3 = [d[0] - along * axis[0], d[1] - along * axis[1], d[2] - along * axis[2]];
    const radius = Math.hypot(radial[0], radial[1], radial[2]);
    const angle = Math.atan2(dot(radial, side), dot(radial, up));
    out[i * 3] = along / CARBON_CELL_METRES;
    out[i * 3 + 1] = (angle * Math.max(radius, 0.01)) / CARBON_CELL_METRES;
    out[i * 3 + 2] = UV_CARBON;
  }
  return out;
};

/** The hull's gelcoat (or another flat code): every vertex the same. */
export const glossUvs = (vertexCount: number, code: number = UV_GLOSS): Float32Array => {
  const out = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i += 1) out[i * 3 + 2] = code;
  return out;
};

/**
 * Metres along a part's longest axis and across it, for the grain of wood and
 * the weave of cloth. `across` is the arc round the axis, so a turned limb's
 * grain runs its length on every side. Each part starts somewhere else in the
 * pattern, so the two forearms are not the same piece of timber.
 */
export const grainUvs = (positions: Float32Array, nodeWorld: ArrayLike<number>, code: number): Float32Array => {
  const points = worldPositions(positions, nodeWorld);
  const n = Math.max(points.length, 1);
  const c: Vec3 = [0, 0, 0];
  for (const p of points) for (const k of [0, 1, 2] as const) c[k] += p[k] / n;
  let axis: Vec3 = normalize([0.31, 0.83, 0.47]);
  // Power iteration on the covariance: the direction the part is longest in.
  for (let step = 0; step < 24; step += 1) {
    const next: Vec3 = [0, 0, 0];
    for (const p of points) {
      const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
      const w = dot(d, axis);
      for (const k of [0, 1, 2] as const) next[k] += d[k] * w;
    }
    if (Math.hypot(...next) < 1e-12) break;
    axis = normalize(next);
  }
  const ref: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const k = dot(ref, axis);
  const e1 = normalize([ref[0] - k * axis[0], ref[1] - k * axis[1], ref[2] - k * axis[2]]);
  const e2: Vec3 = [axis[1] * e1[2] - axis[2] * e1[1], axis[2] * e1[0] - axis[0] * e1[2], axis[0] * e1[1] - axis[1] * e1[0]];
  let radius = 0;
  for (const p of points) {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    radius += Math.hypot(dot(d, e1), dot(d, e2)) / n;
  }
  const seed = (c[0] * 7.3 + c[1] * 3.1 + c[2] * 5.7) % 4;
  const out = new Float32Array(points.length * 3);
  points.forEach((p, i) => {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    out[i * 3] = dot(d, axis) + seed;
    out[i * 3 + 1] = Math.atan2(dot(d, e2), dot(d, e1)) * radius + seed;
    out[i * 3 + 2] = code;
  });
  return out;
};

/**
 * Pale carving timber, matt, with short fibres and no rings: the figure is
 * made of it. A deck's grain (`UV_WOOD`) striped its face and arms.
 */
export const UV_WOOD_FINE = UV_WOOD - 0.42;
/**
 * The grain of a head, metres: it runs straight up, and across it is the turn
 * round an upright line inside the back of the head (it faces -z). That far back, the veins
 * stay near parallel on the face and still cross every side; cut straight
 * through a block, they closed into rings over the ears.
 */
export const blockGrainUvs = (positions: Float32Array, nodeWorld: ArrayLike<number>): Float32Array => {
  const points = worldPositions(positions, nodeWorld);
  const span = (k: 0 | 2): [number, number] => points.reduce<[number, number]>(([lo, hi], p) => [Math.min(lo, p[k]), Math.max(hi, p[k])], [Infinity, -Infinity]);
  const [x0, x1] = span(0);
  const [z0, z1] = span(2);
  const [cx, cz] = [(x0 + x1) / 2, z1 - 0.3 * (z1 - z0)];
  const out = new Float32Array(positions.length);
  points.forEach((p, i) => {
    out[i * 3] = p[1];
    out[i * 3 + 1] = Math.atan2(p[0] - cx, cz - p[2]) * (cz - z0);
    out[i * 3 + 2] = UV_WOOD_FINE;
  });
  return out;
};

/** Carved hair: a deck's grain, which reads as strands. Its own code, as a painted deck loses the grain. */
export const UV_HAIR = UV_WOOD - 0.15;

/** The surface of a puppet scull's node by its name: timber, skin, cloth, or null for the slot's own. */
export const puppetSurfaceCode = (nodeName: string, look: RowerLook): number | null => {
  if (/_(Wood|Joint)$/.test(nodeName)) return look === 'human' ? UV_SKIN : UV_WOOD_FINE;
  if (/^Hair_/.test(nodeName)) return UV_HAIR;
  if (/^(Deck|SlideDeck|Cockpit)$/.test(nodeName)) return UV_WOOD;
  if (/^(Sheer|Splashboard)_Trim$/.test(nodeName)) return UV_GLOSS;
  if (/^(Torso_|Pelvis$|Hat_|(Left|Right)Thigh$)|_(Trim|Sleeve|Jacket|Trouser)$/.test(nodeName)) return UV_CLOTH;
  return null;
};

/**
 * The surface coordinates a scull part takes, by its paint slot: blade,
 * loom, the glossy hull, or none (flat colour).
 * A part with no node matrix, or an oar part with no gate pivot, stays flat.
 */
export const scullPartUvs = (part: {
  slot?: string | undefined;
  positions: Float32Array;
  nodeWorld?: ArrayLike<number> | undefined;
  pivot?: Vec3 | undefined;
  /** `puppet-rower` — the node, and whether its figure is a puppet or a person; none for the first crews. */
  nodeName?: string | undefined;
  look?: RowerLook | null | undefined;
}): Float32Array | undefined => {
  const { slot, positions, nodeWorld, pivot, nodeName, look } = part;
  if (!nodeWorld) return undefined;
  if (look && nodeName !== undefined) {
    const code = puppetSurfaceCode(nodeName, look);
    if (code === UV_WOOD_FINE && nodeName.startsWith('Head_')) return blockGrainUvs(positions, nodeWorld);
    if (code !== null) return code === UV_WOOD || code === UV_WOOD_FINE || code === UV_HAIR || code === UV_CLOTH ? grainUvs(positions, nodeWorld, code) : glossUvs(positions.length / 3, code);
  }
  if (slot === 'oarBlade') return pivot ? bladeUvs(positions, nodeWorld, pivot) : undefined;
  if (slot === 'oarShaft') return pivot ? carbonUvs(positions, nodeWorld, pivot) : undefined;
  if (slot === 'hull' || slot === 'hullUnderside') return glossUvs(positions.length / 3);
  return undefined;
};
