/**
 * Per-vertex ambient occlusion for a kit model (#1040 FR1).
 *
 * `bakeAmbientOcclusion` fires a fixed, cosine-weighted fan of rays from each
 * vertex along its normal's hemisphere against the whole model and returns
 * how open the vertex is, 255 = nothing nearby, as the bytes of a normalised
 * `_AO` accessor. It adds no vertices and no triangles: the engine already
 * carries an occlusion scalar per vertex and defaults it to 1.
 *
 * The fan is the same for every vertex and has no random part, so the same
 * model always bakes to the same bytes.
 */

const LEAF = 4;

/** Flat BVH over a triangle soup (9 floats a triangle). */
const buildBvh = (soup) => {
  const count = soup.length / 9;
  const order = new Uint32Array(count);
  const centroid = new Float32Array(count * 3);
  for (let t = 0; t < count; t += 1) {
    order[t] = t;
    for (let a = 0; a < 3; a += 1) {
      centroid[t * 3 + a] = (soup[t * 9 + a] + soup[t * 9 + 3 + a] + soup[t * 9 + 6 + a]) / 3;
    }
  }
  // node: [minX, minY, minZ, maxX, maxY, maxZ, left|start, right|-count]
  const nodes = [];
  const build = (start, end) => {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const cbox = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i += 1) {
      const t = order[i];
      for (let v = 0; v < 3; v += 1) {
        for (let a = 0; a < 3; a += 1) {
          const p = soup[t * 9 + v * 3 + a];
          if (p < box[a]) box[a] = p;
          if (p > box[3 + a]) box[3 + a] = p;
        }
      }
      for (let a = 0; a < 3; a += 1) {
        const c = centroid[t * 3 + a];
        if (c < cbox[a]) cbox[a] = c;
        if (c > cbox[3 + a]) cbox[3 + a] = c;
      }
    }
    const index = nodes.length;
    nodes.push(null);
    let axis = 0;
    if (cbox[4] - cbox[1] > cbox[3 + axis] - cbox[axis]) axis = 1;
    if (cbox[5] - cbox[2] > cbox[3 + axis] - cbox[axis]) axis = 2;
    if (end - start <= LEAF || cbox[3 + axis] - cbox[axis] <= 0) {
      nodes[index] = [...box, start, -(end - start)];
      return index;
    }
    const mid = (cbox[axis] + cbox[3 + axis]) / 2;
    let i = start;
    let j = end - 1;
    while (i <= j) {
      if (centroid[order[i] * 3 + axis] < mid) i += 1;
      else {
        const swap = order[i];
        order[i] = order[j];
        order[j] = swap;
        j -= 1;
      }
    }
    const split = i === start || i === end ? (start + end) >> 1 : i;
    const left = build(start, split);
    const right = build(split, end);
    nodes[index] = [...box, left, right];
    return index;
  };
  if (count > 0) build(0, count);
  return { nodes, order };
};

/** How far a ray from `o` along unit `d` travels before a triangle, or `tMax`. */
const nearestHit = (soup, bvh, ox, oy, oz, dx, dy, dz, reach) => {
  const { nodes, order } = bvh;
  let tMax = reach;
  if (nodes.length === 0) return tMax;
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  const stack = [0];
  while (stack.length > 0) {
    const n = nodes[stack.pop()];
    let t0 = 0;
    let t1 = tMax;
    let a = (n[0] - ox) * ix;
    let b = (n[3] - ox) * ix;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    a = (n[1] - oy) * iy;
    b = (n[4] - oy) * iy;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    a = (n[2] - oz) * iz;
    b = (n[5] - oz) * iz;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (!(t0 <= t1)) continue;
    if (n[7] >= 0) {
      stack.push(n[6], n[7]);
      continue;
    }
    for (let i = n[6]; i < n[6] - n[7]; i += 1) {
      const t = order[i] * 9;
      const e1x = soup[t + 3] - soup[t];
      const e1y = soup[t + 4] - soup[t + 1];
      const e1z = soup[t + 5] - soup[t + 2];
      const e2x = soup[t + 6] - soup[t];
      const e2y = soup[t + 7] - soup[t + 1];
      const e2z = soup[t + 8] - soup[t + 2];
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - soup[t];
      const sy = oy - soup[t + 1];
      const sz = oz - soup[t + 2];
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const hit = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (hit > 0 && hit < tMax) tMax = hit;
    }
  }
  return tMax;
};

/** A cosine-weighted fan over the +Z hemisphere, the same every time. */
const fan = (samples) => {
  const out = new Float64Array(samples * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < samples; i += 1) {
    const r = Math.sqrt((i + 0.5) / samples);
    const phi = i * golden;
    out[i * 3] = r * Math.cos(phi);
    out[i * 3 + 1] = r * Math.sin(phi);
    out[i * 3 + 2] = Math.sqrt(Math.max(0, 1 - r * r));
  }
  return out;
};

/**
 * @param {object} input
 * @param {Float32Array} input.soup the occluders: 9 floats a triangle
 * @param {Float32Array} input.positions the vertices to shade, 3 floats each
 * @param {Float32Array} input.normals their unit normals
 * @param {number} input.maxDistance how far an occluder may be and still count
 * @param {number} [input.samples] rays a vertex
 * @returns {Float32Array} how open each vertex is, 1 = nothing in reach
 */
export const bakeAmbientOcclusion = ({ soup, positions, normals, maxDistance, samples = 32 }) => {
  const bvh = buildBvh(soup);
  const dirs = fan(samples);
  const count = positions.length / 3;
  const out = new Float32Array(count).fill(1);
  const epsilon = maxDistance * 2e-3;
  for (let v = 0; v < count; v += 1) {
    let nx = normals[v * 3];
    let ny = normals[v * 3 + 1];
    let nz = normals[v * 3 + 2];
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 1e-6)) continue;
    nx /= length;
    ny /= length;
    nz /= length;
    // Any tangent frame will do: the fan is rotationally even.
    let tx = Math.abs(nx) < 0.9 ? 1 : 0;
    let ty = tx === 1 ? 0 : 1;
    let tz = 0;
    const dot = tx * nx + ty * ny + tz * nz;
    tx -= dot * nx;
    ty -= dot * ny;
    tz -= dot * nz;
    const tl = Math.hypot(tx, ty, tz);
    tx /= tl;
    ty /= tl;
    tz /= tl;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;
    const ox = positions[v * 3] + nx * epsilon;
    const oy = positions[v * 3 + 1] + ny * epsilon;
    const oz = positions[v * 3 + 2] + nz * epsilon;
    let shade = 0;
    for (let s = 0; s < samples; s += 1) {
      const a = dirs[s * 3];
      const b = dirs[s * 3 + 1];
      const c = dirs[s * 3 + 2];
      const dx = tx * a + bx * b + nx * c || 1e-9;
      const dy = ty * a + by * b + ny * c || 1e-9;
      const dz = tz * a + bz * b + nz * c || 1e-9;
      // A surface at arm's length shades less than one touching: the weight
      // falls off with the square of how much of the reach is left.
      const left = 1 - nearestHit(soup, bvh, ox, oy, oz, dx, dy, dz, maxDistance) / maxDistance;
      shade += left * left;
    }
    out[v] = 1 - shade / samples;
  }
  return out;
};

/**
 * Openness as the bytes of a normalised `_AO` accessor, 255 = fully open.
 *
 * Occlusion is judged against the model, not against open sky: a lattice
 * bridge or a dense crown has hardly a vertex that sees nothing, and baked
 * as measured the whole model would simply go dark. The vertex at
 * `quantile` of the model's own openness is taken as open, so at least that
 * share of it draws exactly as it did unbaked and only what is more closed
 * in than the model's ordinary surface darkens, down to `floor`.
 *
 * @param {Float32Array} open from {@link bakeAmbientOcclusion}, every vertex of the model
 * @param {object} [options]
 * @param {number} [options.floor] the darkest a vertex may bake to, in [0, 1]
 * @param {number} [options.quantile] the share of vertices left fully open
 * @returns {Uint8Array}
 */
export const aoBytes = (open, { floor = 0.4, quantile = 0.5 } = {}) => {
  const out = new Uint8Array(open.length).fill(255);
  if (open.length === 0) return out;
  const sorted = Float32Array.from(open).sort();
  const at = Math.min(sorted.length - 1, Math.floor((1 - quantile) * sorted.length));
  // A model closed in everywhere still needs something to measure against.
  const pivot = Math.max(sorted[at], 0.1);
  for (let v = 0; v < open.length; v += 1) {
    const relative = Math.min(1, open[v] / pivot);
    out[v] = Math.round((floor + (1 - floor) * relative) * 255);
  }
  return out;
};

/**
 * A ray caster over a triangle soup, for build steps that need to know
 * whether something stands in front of a face.
 *
 * @param {Float32Array} soup 9 floats a triangle
 * @returns {(origin: number[], direction: number[], reach: number) => number} distance to the first hit, or `reach`
 */
export const raycaster = (soup) => {
  const bvh = buildBvh(soup);
  return (o, d, reach) =>
    nearestHit(soup, bvh, o[0], o[1], o[2], d[0] || 1e-9, d[1] || 1e-9, d[2] || 1e-9, reach);
};
