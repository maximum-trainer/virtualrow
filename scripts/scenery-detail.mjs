/**
 * Authored detail for a kit mesh that has no CAD source (#973 HQ rung).
 *
 * The route-specific models name their materials for what they are:
 * `windows`, `boat-doors`, `slate-roof`, `granite-wall`, `riprap`,
 * `grass-verge`, `girders`. That is enough to dress each surface the way a
 * modeller would: frames, bars and sills round a window, planks on a door,
 * seams down a roof, a plinth and cornice on a wall, proud blocks on
 * masonry, stiffeners on a girder, stones on riprap and tufts on grass.
 *
 * Everything here is pure geometry on triangle soups in the model's own
 * units (millimetres), about a given up axis, and seeded: the same mesh always dresses the
 * same way. Detail is added on top of the faces it belongs to and never
 * moves them.
 */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** A small seeded generator (mulberry32): detail must not change run to run. */
export const seeded = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** What a material name says its surface is, or null for one left alone. */
export const roleOf = (name) => {
  const n = name.toLowerCase();
  if (/window|glazing/.test(n)) return 'glazing';
  if (/door/.test(n)) return 'door';
  if (/roof/.test(n)) return 'roof';
  if (/girder/.test(n)) return 'girder';
  if (/sail/.test(n)) return 'lattice';
  if (/riprap|boulder|rock/.test(n)) return 'rock';
  if (/grass|lawn|verge/.test(n)) return 'grass';
  if (/granite|dam|revetment|pier|abutment|quay|seawall|stone/.test(n)) return 'masonry';
  if (/wall|brick|clapboard|render|church|base|body|tower/.test(n)) return 'wall';
  return null;
};

/**
 * The flat, connected faces of a soup: each a plane, a frame on it and the
 * rectangle its triangles fill.
 *
 * @param {Float32Array} positions 9 floats a triangle
 * @returns {{normal: number[], pitch: number, u: number[], v: number[], origin: number[], min: number[], max: number[], area: number, fill: number, triangles: number[]}[]}
 *   `u` runs level and `v` up the face; `min`/`max` bound it in (u, v) from `origin`; `fill` is its area over its rectangle's.
 */
export const planarPanels = (positions, { grain = 1, up = [0, 1, 0] } = {}) => {
  const count = positions.length / 9;
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const corner = (t, c) => [positions[t * 9 + c * 3], positions[t * 9 + c * 3 + 1], positions[t * 9 + c * 3 + 2]];
  const normals = [];
  const areas = [];
  const byPoint = new Map();
  for (let t = 0; t < count; t += 1) {
    const [a, b, c] = [corner(t, 0), corner(t, 1), corner(t, 2)];
    const n = cross(sub(b, a), sub(c, a));
    const size = Math.hypot(n[0], n[1], n[2]);
    areas.push(size / 2);
    normals.push(size > 0 ? mul(n, 1 / size) : [0, 0, 0]);
    if (!(size > 0)) continue;
    const m = normals[t];
    const plane = `${Math.round(m[0] * 50)},${Math.round(m[1] * 50)},${Math.round(m[2] * 50)},${Math.round(dot(m, a) / (grain * 5))}`;
    for (const p of [a, b, c]) {
      const key = `${plane}|${Math.round(p[0] / grain)},${Math.round(p[1] / grain)},${Math.round(p[2] / grain)}`;
      const first = byPoint.get(key);
      if (first === undefined) byPoint.set(key, t);
      else parent[find(t)] = find(first);
    }
  }
  const groups = new Map();
  for (let t = 0; t < count; t += 1) {
    if (!(areas[t] > 0)) continue;
    const root = find(t);
    const list = groups.get(root);
    if (list) list.push(t);
    else groups.set(root, [t]);
  }
  const panels = [];
  for (const triangles of groups.values()) {
    const normal = normals[triangles[0]];
    const pitch = dot(normal, up);
    const level = Math.abs(pitch) > 0.999 ? unit(cross(up, [up[2], up[0], up[1]])) : unit(cross(up, normal));
    const rise = cross(normal, level);
    const origin = corner(triangles[0], 0);
    const min = [Infinity, Infinity];
    const max = [-Infinity, -Infinity];
    let area = 0;
    for (const t of triangles) {
      area += areas[t];
      for (let c = 0; c < 3; c += 1) {
        const d = sub(corner(t, c), origin);
        const x = dot(d, level);
        const y = dot(d, rise);
        if (x < min[0]) min[0] = x;
        if (y < min[1]) min[1] = y;
        if (x > max[0]) max[0] = x;
        if (y > max[1]) max[1] = y;
      }
    }
    const rectangle = (max[0] - min[0]) * (max[1] - min[1]);
    panels.push({ normal, pitch, u: level, v: rise, origin, min, max, area, fill: rectangle > 0 ? area / rectangle : 0, triangles });
  }
  return panels;
};

/** Collects triangles by colour. */
export const collector = () => {
  const byColour = new Map();
  const soupOf = (colour) => {
    const key = colour.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255)).join(',');
    let entry = byColour.get(key);
    if (!entry) {
      entry = { colour: key.split(',').map((c) => Number(c) / 255), positions: [] };
      byColour.set(key, entry);
    }
    return entry.positions;
  };
  return {
    /** A triangle, wound so that it faces `outward`. */
    triangle(colour, a, b, c, outward) {
      const flip = outward && dot(cross(sub(b, a), sub(c, a)), outward) < 0;
      soupOf(colour).push(...a, ...(flip ? c : b), ...(flip ? b : c));
    },
    /** A box standing `depth` proud of a face: its five visible sides. */
    box(colour, panel, x0, y0, x1, y1, depth) {
      const at = (x, y, z) => add(add(add(panel.origin, mul(panel.u, x)), mul(panel.v, y)), mul(panel.normal, z));
      const q = [at(x0, y0, depth), at(x1, y0, depth), at(x1, y1, depth), at(x0, y1, depth)];
      const f = [at(x0, y0, 0), at(x1, y0, 0), at(x1, y1, 0), at(x0, y1, 0)];
      const centre = at((x0 + x1) / 2, (y0 + y1) / 2, depth / 2);
      const quad = (a, b, c, d) => {
        const out = sub(mul(add(add(a, b), add(c, d)), 0.25), centre);
        this.triangle(colour, a, b, c, out);
        this.triangle(colour, a, c, d, out);
      };
      quad(q[0], q[1], q[2], q[3]);
      for (let i = 0; i < 4; i += 1) quad(f[i], f[(i + 1) % 4], q[(i + 1) % 4], q[i]);
    },
    get triangles() {
      let n = 0;
      for (const entry of byColour.values()) n += entry.positions.length / 9;
      return n;
    },
    /** @returns {{colour: number[], positions: Float32Array}[]} */
    soups() {
      return [...byColour.values()].map((entry) => ({ colour: entry.colour, positions: Float32Array.from(entry.positions) }));
    },
  };
};

const shade = (colour, by) => colour.map((c) => Math.min(1, c * by));
/**
 * One of four tones from a roll in [0, 1): every colour is a primitive of
 * its own in the file, so a stone a shade apart from its neighbour would
 * cost more in accessors than in triangles.
 */
const tones = (roll, from, span) => from + (Math.floor(roll * 4) / 3) * span;
const FRAME = [0.93, 0.92, 0.88];

/** Whether a panel is a clean rectangle standing upright. */
const upright = (panel) => Math.abs(panel.pitch) < 0.15 && panel.fill > 0.9;
const sizeOf = (panel) => [panel.max[0] - panel.min[0], panel.max[1] - panel.min[1]];

const dressers = {
  /** Frame, glazing bars and a sill round each pane. */
  glazing(out, panel, colour) {
    const [w, h] = sizeOf(panel);
    if (!upright(panel) || w < 350 || h < 350) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const bar = Math.min(80, w / 6, h / 6);
    out.box(FRAME, panel, x0 - bar / 2, y0, x0 + bar / 2, y1, 45);
    out.box(FRAME, panel, x1 - bar / 2, y0, x1 + bar / 2, y1, 45);
    out.box(FRAME, panel, x0 - bar / 2, y1 - bar / 2, x1 + bar / 2, y1 + bar / 2, 45);
    out.box(FRAME, panel, x0 - bar / 2, y0 - bar / 2, x1 + bar / 2, y0 + bar / 2, 45);
    // A pane much wider than a sash is a run of windows: a mullion each.
    const lights = Math.max(1, Math.min(8, Math.round(w / 1100)));
    for (let i = 1; i < lights + (w > 700 && lights === 1 ? 1 : 0); i += 1) {
      const x = x0 + (w * i) / Math.max(lights, 2);
      out.box(FRAME, panel, x - bar / 4, y0, x + bar / 4, y1, 30);
    }
    if (h > 900) out.box(FRAME, panel, x0, y0 + h * 0.55 - bar / 4, x1, y0 + h * 0.55 + bar / 4, 30);
    out.box(shade(FRAME, 0.85), panel, x0 - bar * 1.2, y0 - bar * 1.1, x1 + bar * 1.2, y0 - bar / 2, 90);
    void colour;
  },
  /** A frame and planks. */
  door(out, panel, colour) {
    const [w, h] = sizeOf(panel);
    if (!upright(panel) || w < 600 || h < 1500) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const frame = shade(colour, 1.6);
    out.box(frame, panel, x0 - 50, y0, x0 + 50, y1, 50);
    out.box(frame, panel, x1 - 50, y0, x1 + 50, y1, 50);
    out.box(frame, panel, x0 - 50, y1 - 50, x1 + 50, y1 + 50, 50);
    const planks = Math.max(2, Math.min(14, Math.round(w / 450)));
    for (let i = 1; i < planks; i += 1) {
      const x = x0 + (w * i) / planks;
      out.box(shade(colour, 0.7), panel, x - 12, y0 + 40, x + 12, y1 - 60, 14);
    }
    // Two rails across, the way a ledged boat-bay door is braced.
    for (const share of [0.22, 0.72]) {
      out.box(shade(colour, 1.3), panel, x0 + 60, y0 + h * share - 45, x1 - 60, y0 + h * share + 45, 28);
    }
  },
  /** Standing seams down a pitched roof, and a fascia along its eave. */
  roof(out, panel, colour) {
    const [w, h] = sizeOf(panel);
    const { pitch } = panel;
    if (pitch < 0.15 || pitch > 0.97 || panel.fill < 0.85 || w < 2000 || h < 1200) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const seams = Math.max(2, Math.min(48, Math.round(w / 650)));
    for (let i = 0; i <= seams; i += 1) {
      const x = x0 + (w * i) / seams;
      out.box(shade(colour, 0.82), panel, x - 22, y0, x + 22, y1, 38);
    }
    out.box(shade(colour, 0.7), panel, x0, y0, x1, y0 + 120, 55);
  },
  /** A plinth, a cornice and a string course at each storey. */
  wall(out, panel, colour, probe) {
    const [w, h] = sizeOf(panel);
    if (!upright(panel)) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const [long, short] = [Math.max(w, h), Math.min(w, h)];
    if (long >= 8000 && short >= 800 && short < 2400 && panel.fill > 0.9) {
      // A leg or a beam rather than a wall: a collar at each joint along it.
      const joints = Math.min(16, Math.round(long / 3000));
      for (let i = 0; i <= joints; i += 1) {
        const s = Math.min(long - 90, Math.max(90, (long * i) / joints));
        if (w >= h) out.box(shade(colour, 1.12), panel, x0 + s - 90, y0, x0 + s + 90, y1, 60);
        else out.box(shade(colour, 1.12), panel, x0, y0 + s - 90, x1, y0 + s + 90, 60);
      }
      return;
    }
    if (w < 1800 || h < 2400) return;
    out.box(shade(colour, 0.82), panel, x0, y0, x1, y0 + 420, 45);
    out.box(shade(colour, 1.08), panel, x0, y1 - 200, x1, y1, 70);
    for (let y = y0 + 3100; y < y1 - 1500; y += 3100) {
      // Not across a window or a door standing in this wall.
      const clear = [0.2, 0.5, 0.8].every((share) => probe(panel, x0 + w * share, y, 400) >= 400);
      if (clear) out.box(shade(colour, 1.06), panel, x0, y - 70, x1, y + 70, 35);
    }
  },
  /** Coursed blocks, some standing a little proud. */
  masonry(out, panel, colour, probe, random) {
    const [w, h] = sizeOf(panel);
    if (!upright(panel) || w < 1500 || h < 800) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const course = Math.max(380, h / 14);
    const length = Math.max(course * 2.1, w / 40);
    let row = 0;
    for (let y = y0; y + course <= y1 + 1; y += course, row += 1) {
      for (let x = x0 - (row % 2 ? length / 2 : 0); x < x1; x += length) {
        const roll = random();
        if (roll > 0.42) continue;
        const a = Math.max(x0, x + 18);
        const b = Math.min(x1, x + length - 18);
        if (b - a < length * 0.4) continue;
        if (probe(panel, (a + b) / 2, y + course / 2, 300) < 300) continue;
        out.box(shade(colour, tones(roll / 0.42, 0.9, 0.2)), panel, a, y + 18, b, y + course - 18, 22 + roll * 40);
      }
    }
  },
  /** The bars of a windmill sail: stringers along it and laths across. */
  lattice(out, panel, colour) {
    const [w, h] = sizeOf(panel);
    if (panel.fill < 0.9 || Math.max(w, h) < 3000 || Math.min(w, h) < 600) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const tone = shade(colour, 0.7);
    const tall = h >= w;
    const laths = Math.min(40, Math.round((tall ? h : w) / 420));
    for (let i = 0; i <= laths; i += 1) {
      const s = i / laths;
      if (tall) out.box(tone, panel, x0, y0 + h * s - 18, x1, y0 + h * s + 18, 30);
      else out.box(tone, panel, x0 + w * s - 18, y0, x0 + w * s + 18, y1, 30);
    }
    for (const s of [0.02, 0.5, 0.98]) {
      if (tall) out.box(tone, panel, x0 + w * s - 25, y0, x0 + w * s + 25, y1, 45);
      else out.box(tone, panel, x0, y0 + h * s - 25, x1, y0 + h * s + 25, 45);
    }
  },
  /** Web stiffeners along a plate girder. */
  girder(out, panel, colour) {
    const [w, h] = sizeOf(panel);
    if (!upright(panel) || w < 4000 || h < 500) return;
    const [x0, y0] = panel.min;
    const [x1, y1] = panel.max;
    const bays = Math.max(2, Math.min(40, Math.round(w / 2200)));
    for (let i = 0; i <= bays; i += 1) {
      const x = Math.min(x1 - 15, Math.max(x0 + 15, x0 + (w * i) / bays));
      out.box(shade(colour, 1.25), panel, x - 15, y0, x + 15, y1, 110);
    }
    out.box(shade(colour, 1.15), panel, x0, y1 - 60, x1, y1, 140);
    out.box(shade(colour, 1.15), panel, x0, y0, x1, y0 + 60, 140);
  },
};

/** Roles dressed panel by panel, and the roles scattered over their triangles. */
const SCATTER = { rock: { each: 1.1e6, most: 170 }, grass: { each: 0.9e6, most: 200 } };

const scatter = (out, role, positions, colour, random, up) => {
  const count = positions.length / 9;
  const corner = (t, c) => [positions[t * 9 + c * 3], positions[t * 9 + c * 3 + 1], positions[t * 9 + c * 3 + 2]];
  const faces = [];
  let total = 0;
  for (let t = 0; t < count; t += 1) {
    const [a, b, c] = [corner(t, 0), corner(t, 1), corner(t, 2)];
    const n = cross(sub(b, a), sub(c, a));
    const size = Math.hypot(n[0], n[1], n[2]);
    // Stones lie on anything that is not an overhang; grass grows on top.
    if (!(size > 0) || dot(n, up) / size < (role === 'grass' ? 0.5 : -0.1)) continue;
    total += size / 2;
    faces.push({ a, b, c, normal: mul(n, 1 / size), upTo: total });
  }
  const { each, most } = SCATTER[role];
  const wanted = Math.min(most, Math.round(total / each));
  for (let i = 0; i < wanted; i += 1) {
    const pick = random() * total;
    const face = faces.find((f) => f.upTo >= pick) ?? faces[faces.length - 1];
    let s = random();
    let t = random();
    if (s + t > 1) {
      s = 1 - s;
      t = 1 - t;
    }
    const foot = add(face.a, add(mul(sub(face.b, face.a), s), mul(sub(face.c, face.a), t)));
    const turn = random() * Math.PI * 2;
    const flat = Math.abs(dot(face.normal, up)) > 0.99 ? unit(cross(up, [up[2], up[0], up[1]])) : unit(cross(up, face.normal));
    const side = cross(face.normal, flat);
    const along = add(mul(flat, Math.cos(turn)), mul(side, Math.sin(turn)));
    const across = cross(face.normal, along);
    if (role === 'rock') {
      // A squat, six-pointed stone, half sunk in the face it sits on.
      const r = 160 + random() * 330;
      const tone = shade(colour, tones(random(), 0.78, 0.4));
      const top = add(foot, mul(face.normal, r * (0.45 + random() * 0.35)));
      const ring = [0, 1, 2, 3, 4].map((k) => {
        const angle = (k / 5) * Math.PI * 2;
        const reach = r * (0.7 + random() * 0.5);
        return add(
          add(foot, add(mul(along, Math.cos(angle) * reach), mul(across, Math.sin(angle) * reach * 0.8))),
          mul(face.normal, r * 0.12 * random()),
        );
      });
      for (let k = 0; k < 5; k += 1) {
        const p = ring[k];
        const q = ring[(k + 1) % 5];
        out.triangle(tone, p, q, top, sub(mul(add(add(p, q), top), 1 / 3), foot));
        // The skirt down to the face, so the stone does not float.
        const under = add(foot, mul(face.normal, -r * 0.1));
        out.triangle(shade(tone, 0.8), q, p, under, sub(mul(add(p, q), 0.5), foot));
      }
    } else {
      // A tuft: three blades leaning out from one foot.
      const tall = 220 + random() * 330;
      const tone = shade(colour, tones(random(), 0.75, 0.45));
      for (let k = 0; k < 3; k += 1) {
        const angle = turn + (k / 3) * Math.PI * 2;
        const lean = add(mul(along, Math.cos(angle)), mul(across, Math.sin(angle)));
        const wide = cross(face.normal, lean);
        const tip = add(foot, add(mul(face.normal, tall), mul(lean, tall * 0.45)));
        const l = add(foot, mul(wide, 45));
        const r = add(foot, mul(wide, -45));
        const spine = add(foot, mul(lean, 40));
        out.triangle(tone, l, spine, tip, sub(mul(add(l, spine), 0.5), r));
        out.triangle(tone, spine, r, tip, sub(mul(add(r, spine), 0.5), l));
        out.triangle(shade(tone, 0.85), r, l, tip, mul(lean, -1));
      }
    }
  }
};

/**
 * Dress one model.
 *
 * @param {{name: string, colour: number[], positions: Float32Array}[]} parts one per material, as triangle soups
 * @param {object} [options]
 * @param {number} [options.seed]
 * @param {number[]} [options.up] the model's up axis; the generated tiers are authored z-up
 * @param {(origin: number[], direction: number[], reach: number) => number} [options.cast] a ray caster over the whole model
 * @returns {{colour: number[], positions: Float32Array}[]} the detail to add, grouped by colour
 */
export const dress = (parts, { seed = 1, cast, up = [0, 1, 0] } = {}) => {
  const out = collector();
  const random = seeded(seed);
  // How far in front of a point on a panel the next surface is, up to `reach`.
  const probe = (panel, x, y, reach) => {
    if (!cast) return reach;
    const from = add(add(add(panel.origin, mul(panel.u, x)), mul(panel.v, y)), mul(panel.normal, 2));
    return cast(from, panel.normal, reach);
  };
  for (const part of parts) {
    const role = roleOf(part.name);
    if (!role) continue;
    if (SCATTER[role]) {
      scatter(out, role, part.positions, part.colour, random, up);
      continue;
    }
    for (const panel of planarPanels(part.positions, { up })) {
      // A face with something right in front of it is buried in the wall
      // it belongs to: the back of a window slab, the inside of a parapet.
      const [w, h] = sizeOf(panel);
      if (probe(panel, panel.min[0] + w / 2, panel.min[1] + h / 2, 250) < 250) continue;
      dressers[role](out, panel, part.colour, probe, random);
    }
  }
  return out.soups();
};
