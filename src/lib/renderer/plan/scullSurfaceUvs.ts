/**
 * #1142 — surface coordinates for the scull parts the lit shader paints
 * procedurally, written into the scenery-mesh `uv` attribute at load:
 *
 *   uv.z 4  a blade: (u, v) along the spoon from throat 0 to tip 1, and
 *           across it from the lower edge 0 to the upper 1 (FR3 patterns)
 *   uv.z 5  a loom: (along, around) the shaft in carbon-weave cells (FR1)
 *   uv.z 1  the stroke coach's screen face: a texture (u, v), v down (FR5)
 *   uv.z -1 the hull's gelcoat: glossy under `scenery-pbr` (no (u, v))
 *
 * The GLB stores each node's vertices quantised in a local box, so every
 * rule works in scull space (vertex × the node's world matrix). Pure and
 * GPU-free.
 */

export const UV_TEXTURED = 1;
export const UV_BLADE = 4;
export const UV_CARBON = 5;
/**
 * `scenery-pbr` — a glossy gelcoat. Negative, so every other code test in
 * the shader (textured, leaf, card, blade, loom) reads it as flat colour.
 */
export const UV_GLOSS = -1;

/** One carbon-weave cell, in metres along and around the loom. */
export const CARBON_CELL_METRES = 0.012;

type Vec3 = [number, number, number];

const transformPoint = (m: ArrayLike<number>, x: number, y: number, z: number): Vec3 => [
  (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0),
  (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0),
  (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0),
];

const transformDir = (m: ArrayLike<number>, x: number, y: number, z: number): Vec3 => [
  (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z,
  (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z,
  (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z,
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

/**
 * #1142 FR5 — the stroke coach's screen: the face turned to the rower (its
 * normal toward the bow, +Z in scull space, where the rower sits) samples
 * the texture; u runs left to right as the rower sees it (+X), v from the
 * top edge (the higher one) down. The other faces keep the flat LCD colour.
 */
export const screenUvs = (
  positions: Float32Array,
  normals: Float32Array,
  nodeWorld: ArrayLike<number>,
): Float32Array => {
  const points = worldPositions(positions, nodeWorld);
  const front = points.map((_p, i) =>
    normalize(transformDir(nodeWorld, normals[i * 3] ?? 0, normals[i * 3 + 1] ?? 0, normals[i * 3 + 2] ?? 0)),
  );
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const out = new Float32Array(points.length * 3);
  for (let i = 0; i < points.length; i += 1) {
    const facing = (front[i]?.[2] ?? 0) > 0.3;
    out[i * 3] = ((xs[i] ?? 0) - x0) / (x1 - x0 || 1);
    out[i * 3 + 1] = (y1 - (ys[i] ?? 0)) / (y1 - y0 || 1);
    out[i * 3 + 2] = facing ? UV_TEXTURED : 0;
  }
  return out;
};

/** The hull's gelcoat: every vertex {@link UV_GLOSS}. */
export const glossUvs = (vertexCount: number): Float32Array => {
  const out = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i += 1) out[i * 3 + 2] = UV_GLOSS;
  return out;
};

/**
 * The surface coordinates a scull part takes, by its paint slot: blade,
 * loom, the stroke coach's screen, the glossy hull, or none (flat colour).
 * A part with no node matrix, or an oar part with no gate pivot, stays flat.
 */
export const scullPartUvs = (part: {
  slot?: string | undefined;
  monitor?: boolean;
  positions: Float32Array;
  normals: Float32Array;
  nodeWorld?: ArrayLike<number> | undefined;
  pivot?: Vec3 | undefined;
}): Float32Array | undefined => {
  const { slot, positions, normals, nodeWorld, pivot } = part;
  if (!nodeWorld) return undefined;
  if (slot === 'oarBlade') return pivot ? bladeUvs(positions, nodeWorld, pivot) : undefined;
  if (slot === 'oarShaft') return pivot ? carbonUvs(positions, nodeWorld, pivot) : undefined;
  if (part.monitor === true) return screenUvs(positions, normals, nodeWorld);
  if (slot === 'hull' || slot === 'hullUnderside') return glossUvs(positions.length / 3);
  return undefined;
};
