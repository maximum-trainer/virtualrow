/**
 * Round the curved surfaces of a shipped mesh, for an HQ rung with no CAD
 * source to rebuild it from.
 *
 * A model's smooth-shaded faces say, through their vertex normals, what
 * surface they were cut from: a cylinder's side, a crown, a hillside. Each
 * such edge is the chord of a curve, and `refineCurved` puts the missing
 * point back on it (the midpoint of the edge's point-normal cubic) and
 * splits the triangles that touch it. An edge whose faces are flat has no
 * curve to recover and is left alone, so a wall stays two triangles and a
 * building made only of flat faces comes back unchanged.
 *
 * The new point is decided once per edge, by position, and used by every
 * triangle on that edge whatever its own normals say. That keeps a round
 * side and the flat cap it meets on the same rim: no cracks.
 *
 * Input and output are triangle soups, one entry per corner, so attributes
 * that differ across a hard edge survive.
 */

const keyOf = (p, at, grain) =>
  `${Math.round(p[at] / grain)},${Math.round(p[at + 1] / grain)},${Math.round(p[at + 2] / grain)}`;

const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** One pass: every curved edge gains its midpoint. */
const refineOnce = (mesh, grain, flatness) => {
  const { positions, normals, attributes, tags } = mesh;
  const triangles = positions.length / 9;
  /** edge -> [dx, dy, dz, |d|], the largest bulge any face asks of it */
  const bulge = new Map();
  const keys = new Array(triangles * 3);

  for (let t = 0; t < triangles; t += 1) {
    for (let c = 0; c < 3; c += 1) keys[t * 3 + c] = keyOf(positions, t * 9 + c * 3, grain);
    for (let c = 0; c < 3; c += 1) {
      const a = t * 9 + c * 3;
      const b = t * 9 + ((c + 1) % 3) * 3;
      const ex = positions[b] - positions[a];
      const ey = positions[b + 1] - positions[a + 1];
      const ez = positions[b + 2] - positions[a + 2];
      const length = Math.hypot(ex, ey, ez);
      if (!(length > 0)) continue;
      const wa = ex * normals[a] + ey * normals[a + 1] + ez * normals[a + 2];
      const wb = -(ex * normals[b] + ey * normals[b + 1] + ez * normals[b + 2]);
      // Midpoint of the cubic through a and b that leaves each along its
      // tangent plane, less the midpoint of the chord.
      let dx = -(wa * normals[a] + wb * normals[b]) / 8;
      let dy = -(wa * normals[a + 1] + wb * normals[b + 1]) / 8;
      let dz = -(wa * normals[a + 2] + wb * normals[b + 2]) / 8;
      let size = Math.hypot(dx, dy, dz);
      if (!(size > flatness * length)) continue;
      // A normal that disagrees wildly with its face is damage, not a curve.
      const limit = 0.2 * length;
      if (size > limit) {
        dx *= limit / size;
        dy *= limit / size;
        dz *= limit / size;
        size = limit;
      }
      const key = edgeKey(keys[t * 3 + c], keys[t * 3 + ((c + 1) % 3)]);
      const held = bulge.get(key);
      if (!held || size > held[3]) bulge.set(key, [dx, dy, dz, size]);
    }
  }
  if (bulge.size === 0) return { mesh, curvedEdges: 0 };

  const outP = [];
  const outN = [];
  const outA = attributes.map(() => []);
  const outT = [];

  // A corner is { p: [x,y,z], n: [x,y,z], a: [[...], ...] }.
  const corner = (t, c) => ({
    p: [positions[t * 9 + c * 3], positions[t * 9 + c * 3 + 1], positions[t * 9 + c * 3 + 2]],
    n: [normals[t * 9 + c * 3], normals[t * 9 + c * 3 + 1], normals[t * 9 + c * 3 + 2]],
    a: attributes.map(({ size, data }) => Array.from(data.subarray((t * 3 + c) * size, (t * 3 + c + 1) * size))),
  });
  const between = (u, v, d) => {
    const n = [u.n[0] + v.n[0], u.n[1] + v.n[1], u.n[2] + v.n[2]];
    const length = Math.hypot(n[0], n[1], n[2]);
    return {
      p: [(u.p[0] + v.p[0]) / 2 + d[0], (u.p[1] + v.p[1]) / 2 + d[1], (u.p[2] + v.p[2]) / 2 + d[2]],
      n: length > 1e-9 ? [n[0] / length, n[1] / length, n[2] / length] : u.n,
      a: u.a.map((values, i) => values.map((value, j) => (value + v.a[i][j]) / 2)),
    };
  };
  const emit = (tag, x, y, z) => {
    for (const k of [x, y, z]) {
      outP.push(k.p[0], k.p[1], k.p[2]);
      outN.push(k.n[0], k.n[1], k.n[2]);
      k.a.forEach((values, i) => outA[i].push(...values));
    }
    outT.push(tag);
  };

  for (let t = 0; t < triangles; t += 1) {
    const v = [corner(t, 0), corner(t, 1), corner(t, 2)];
    const tag = tags ? tags[t] : 0;
    const m = [0, 1, 2].map((c) => {
      const d = bulge.get(edgeKey(keys[t * 3 + c], keys[t * 3 + ((c + 1) % 3)]));
      return d ? between(v[c], v[(c + 1) % 3], d) : null;
    });
    const curved = m.filter(Boolean).length;
    if (curved === 0) {
      emit(tag, v[0], v[1], v[2]);
    } else if (curved === 3) {
      emit(tag, v[0], m[0], m[2]);
      emit(tag, m[0], v[1], m[1]);
      emit(tag, m[2], m[1], v[2]);
      emit(tag, m[0], m[1], m[2]);
    } else if (curved === 1) {
      const c = m.findIndex(Boolean);
      const [a, b, o] = [v[c], v[(c + 1) % 3], v[(c + 2) % 3]];
      emit(tag, a, m[c], o);
      emit(tag, m[c], b, o);
    } else {
      // Two curved edges meet at one corner; the third edge is straight.
      const s = m.findIndex((x) => !x);
      const [a, b, o] = [v[(s + 1) % 3], v[(s + 2) % 3], v[s]];
      const mab = m[(s + 1) % 3];
      const mbo = m[(s + 2) % 3];
      emit(tag, mab, b, mbo);
      emit(tag, a, mab, mbo);
      emit(tag, a, mbo, o);
    }
  }

  return {
    mesh: {
      positions: Float32Array.from(outP),
      normals: Float32Array.from(outN),
      attributes: attributes.map(({ size }, i) => ({ size, data: Float32Array.from(outA[i]) })),
      tags: Uint32Array.from(outT),
    },
    curvedEdges: bulge.size,
  };
};

/**
 * @param {object} mesh a triangle soup
 * @param {Float32Array} mesh.positions 9 floats a triangle
 * @param {Float32Array} mesh.normals 9 floats a triangle, unit length
 * @param {{size: number, data: Float32Array}[]} [mesh.attributes] anything else carried per corner
 * @param {Uint32Array} [mesh.tags] one value a triangle, handed down to its pieces
 * @param {object} [options]
 * @param {number} [options.levels] passes; each can quadruple a curved face
 * @param {number} [options.grain] positions closer than this are one point
 * @param {number} [options.flatness] an edge bulging less than this share of its length is straight
 * @returns {{positions: Float32Array, normals: Float32Array, attributes: {size: number, data: Float32Array}[], tags: Uint32Array, curvedEdges: number}}
 */
export const refineCurved = (mesh, { levels = 2, grain = 0.5, flatness = 0.004 } = {}) => {
  let current = {
    positions: mesh.positions,
    normals: mesh.normals,
    attributes: mesh.attributes ?? [],
    tags: mesh.tags ?? new Uint32Array(mesh.positions.length / 9),
  };
  let curvedEdges = 0;
  for (let level = 0; level < levels; level += 1) {
    const pass = refineOnce(current, grain, flatness);
    if (pass.curvedEdges === 0) break;
    if (level === 0) curvedEdges = pass.curvedEdges;
    current = pass.mesh;
  }
  return { ...current, curvedEdges };
};

/**
 * The normals a faceted mesh would have had if it were shaded smooth.
 *
 * Much of the generated kit is flat-shaded: every corner carries its own
 * face's normal, which says nothing about the surface the faces were cut
 * from. This recovers it the way a modelling tool's auto-smooth does: a
 * corner's normal is the angle-weighted sum of the faces around that point
 * that turn less than `creaseDegrees` away from the corner's own face. A
 * hillside, a crown or a twelve-sided silo comes out smooth; the corner of
 * a wall, where the faces turn a right angle, stays hard.
 *
 * @param {Float32Array} positions a triangle soup, 9 floats a triangle
 * @param {object} [options]
 * @param {number} [options.creaseDegrees] faces turning more than this apart do not blend
 * @param {number} [options.grain] positions closer than this are one point
 * @returns {{normals: Float32Array, faceNormals: Float32Array}} per corner, and per triangle
 */
export const smoothNormals = (positions, { creaseDegrees = 40, grain = 0.5 } = {}) => {
  const triangles = positions.length / 9;
  const faceNormals = new Float32Array(triangles * 3);
  const weights = new Float32Array(triangles * 3);
  const around = new Map();
  for (let t = 0; t < triangles; t += 1) {
    const p = positions.subarray(t * 9, t * 9 + 9);
    const ux = p[3] - p[0];
    const uy = p[4] - p[1];
    const uz = p[5] - p[2];
    const vx = p[6] - p[0];
    const vy = p[7] - p[1];
    const vz = p[8] - p[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length > 0) {
      nx /= length;
      ny /= length;
      nz /= length;
    }
    faceNormals.set([nx, ny, nz], t * 3);
    for (let c = 0; c < 3; c += 1) {
      const a = c * 3;
      const b = ((c + 1) % 3) * 3;
      const o = ((c + 2) % 3) * 3;
      const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
      const e2 = [p[o] - p[a], p[o + 1] - p[a + 1], p[o + 2] - p[a + 2]];
      const l1 = Math.hypot(...e1);
      const l2 = Math.hypot(...e2);
      const cos = l1 > 0 && l2 > 0 ? (e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / (l1 * l2) : 1;
      weights[t * 3 + c] = length > 0 ? Math.acos(Math.max(-1, Math.min(1, cos))) : 0;
      const key = keyOf(positions, t * 9 + a, grain);
      const list = around.get(key);
      if (list) list.push(t * 3 + c);
      else around.set(key, [t * 3 + c]);
    }
  }

  const limit = Math.cos((creaseDegrees * Math.PI) / 180);
  const normals = new Float32Array(triangles * 9);
  for (const list of around.values()) {
    for (const corner of list) {
      const t = (corner / 3) | 0;
      let x = 0;
      let y = 0;
      let z = 0;
      for (const other of list) {
        const u = (other / 3) | 0;
        const dot =
          faceNormals[t * 3] * faceNormals[u * 3] +
          faceNormals[t * 3 + 1] * faceNormals[u * 3 + 1] +
          faceNormals[t * 3 + 2] * faceNormals[u * 3 + 2];
        if (dot < limit) continue;
        x += faceNormals[u * 3] * weights[other];
        y += faceNormals[u * 3 + 1] * weights[other];
        z += faceNormals[u * 3 + 2] * weights[other];
      }
      const length = Math.hypot(x, y, z);
      if (length > 1e-9) normals.set([x / length, y / length, z / length], corner * 3);
      else normals.set(faceNormals.subarray(t * 3, t * 3 + 3), corner * 3);
    }
  }
  return { normals, faceNormals };
};
