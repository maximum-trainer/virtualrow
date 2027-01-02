/**
 * Pins `markWindowPanes` and `markWallEaves` over 60 seeded synthetic
 * buildings: walls split into strips, gables, pitched, mansard and flat
 * roofs, a porch roof low on a wall, panes (some textured, some skylights),
 * shutters, bands, degenerate triangles, a stray glass vertex, models in metres and millimetres,
 * and buildings without glass. Each is turned and moved, so the planes are
 * not axis-aligned. The marked `uv` arrays are rounded to six significant
 * figures and digested. Recorded before both functions were split.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { markWallEaves, markWindowPanes, WALL_EAVE_MARK } from '../lib/renderer/engine/sceneryMeshBuffers';

/** mulberry32: a small seeded generator, so the buildings are the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = readonly [number, number, number];
type Rgb = readonly [number, number, number];
const GLASS: Rgb = [0.014, 0.065, 0.392];
const ROOF: Rgb = [0.5, 0.2, 0.15];

interface Mesh { positions: Float32Array; indices: Uint32Array; colors: Float32Array; uvs: Float32Array }

class Builder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];
  private readonly place: (p: P) => P;
  private readonly rnd: () => number;
  constructor(place: (p: P) => P, rnd: () => number) {
    this.place = place;
    this.rnd = rnd;
  }

  /** A convex polygon as a fan; `textured` gives it (u, v, 1) texcoords. */
  poly(pts: readonly P[], c: Rgb, textured = false): void {
    const base = this.pos.length / 3;
    for (const p of pts) {
      const [x, y, z] = this.place(p);
      this.pos.push(x, y, z);
      this.col.push(c[0], c[1], c[2], 1);
      this.uv.push(textured ? this.rnd() : 0, textured ? this.rnd() : 0, textured ? 1 : 0);
    }
    for (let i = 1; i + 1 < pts.length; i += 1) this.idx.push(base, base + i, base + i + 1);
  }

  mesh(): Mesh {
    return {
      positions: new Float32Array(this.pos),
      indices: new Uint32Array(this.idx),
      colors: new Float32Array(this.col),
      uvs: new Float32Array(this.uv),
    };
  }
}

/** A quad on the plane z = `z` (front) spanning x0..x1, y0..y1. */
const frontQuad = (x0: number, x1: number, y0: number, y1: number, z: number): P[] => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
/** A quad on the plane x = `x` (side) spanning z0..z1, y0..y1. */
const sideQuad = (z0: number, z1: number, y0: number, y1: number, x: number): P[] => [[x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1]];

const building = (seed: number): Mesh => {
  const r = seeded(seed);
  const s = r() < 0.3 ? 1000 : 1;
  const yaw = r() * Math.PI * 2;
  const ox = (r() - 0.5) * 200;
  const oz = (r() - 0.5) * 200;
  const place = ([x, y, z]: P): P => [
    (x * Math.cos(yaw) - z * Math.sin(yaw) + ox) * s,
    y * s,
    (x * Math.sin(yaw) + z * Math.cos(yaw) + oz) * s,
  ];
  const b = new Builder(place, r);
  const W = 3 + r() * 15;
  const D = 3 + r() * 10;
  const H = 3 + r() * 12;
  const wall: Rgb = [0.4 + r() * 0.4, 0.3 + r() * 0.3, 0.2 + r() * 0.2];
  const roof = ['pitched', 'mansard', 'flat'][Math.floor(r() * 3)]!;
  const glassy = r() > 0.1;
  const wallTop = roof === 'mansard' ? H + 2 : H;
  // Front and back: strips between window rows, or one face.
  for (const z of [0, -D]) {
    const strips = 1 + Math.floor(r() * 3);
    for (let k = 0; k < strips; k += 1) {
      const y0 = (wallTop * k) / strips;
      const y1 = (wallTop * (k + 1)) / strips - (k + 1 < strips ? 0.6 : 0);
      b.poly(frontQuad(0, W, y0, y1, z), wall, r() < 0.08);
    }
    const panes = glassy ? Math.floor(r() * 5) : 0;
    for (let k = 0; k < panes; k += 1) {
      const x = 0.5 + r() * (W - 2);
      const y = 0.5 + r() * (H - 2);
      b.poly(frontQuad(x, x + 0.6 + r(), y, y + 0.8 + r(), z + 0.01), GLASS, r() < 0.1);
      if (r() < 0.4) b.poly(frontQuad(x - 0.5, x - 0.1, y, y + 1.2, z + 0.05), wall);
    }
    if (r() < 0.4) b.poly(frontQuad(0, W, H * 0.4, H * 0.4 + 0.3, z + 0.02), wall);
  }
  // Ends: a wall to the eave, a gable above it on a pitched roof.
  for (const x of [0, W]) {
    b.poly(sideQuad(-D, 0, 0, wallTop, x), wall);
    if (roof === 'pitched') b.poly([[x, H, 0], [x, H, -D], [x, H + D * (0.2 + r()), -D / 2]], wall);
    if (glassy && r() < 0.5) b.poly(sideQuad(-D / 2 - 0.4, -D / 2 + 0.4, 1, 2, x + 0.01), GLASS);
  }
  if (roof === 'pitched') {
    const ridge = H + D * (0.3 + r());
    b.poly([[0, H, 0], [W, H, 0], [W, ridge, -D / 2], [0, ridge, -D / 2]], ROOF);
    b.poly([[0, ridge, -D / 2], [W, ridge, -D / 2], [W, H, -D], [0, H, -D]], ROOF);
  } else if (roof === 'mansard') {
    const curb = H * (0.8 + r() * 0.15);
    b.poly([[0, curb, 0.2], [W, curb, 0.2], [W, wallTop, -0.8], [0, wallTop, -0.8]], ROOF);
    b.poly([[0, wallTop, -0.8], [W, wallTop, -0.8], [W, wallTop, -D], [0, wallTop, -D]], ROOF);
  } else {
    b.poly([[0, H, 0], [W, H, 0], [W, H, -D], [0, H, -D]], ROOF);
    if (glassy && r() < 0.5) b.poly([[1, H + 0.01, -1], [2, H + 0.01, -1], [2, H + 0.01, -2], [1, H + 0.01, -2]], GLASS);
  }
  // A porch roof leaning on the front wall, low down: not the eave.
  if (r() < 0.3) b.poly([[0, 2.5, 0], [W / 2, 2.5, 0], [W / 2, 2, 1.5], [0, 2, 1.5]], ROOF);
  // A degenerate sliver.
  if (r() < 0.2) b.poly([[1, 1, 0], [1, 1, 0], [2, 2, 0]], wall);
  // A stray glass vertex no triangle uses.
  if (glassy && r() < 0.3) b.poly([[W / 2, 1, 0.02]], GLASS);
  return b.mesh();
};

const copy = (m: Mesh): Mesh => ({ ...m, uvs: new Float32Array(m.uvs) });
const rounded = (a: Float32Array): string => Array.from(a, (v) => Number(v.toPrecision(6))).join(',');
const digest = (a: Float32Array): string => createHash('sha256').update(rounded(a)).digest('hex').slice(0, 16);
const changed = (before: Float32Array, after: Float32Array): number => {
  let n = 0;
  for (let v = 0; v * 3 < before.length; v += 1) if (before[v * 3] !== after[v * 3] || before[v * 3 + 1] !== after[v * 3 + 1]) n += 1;
  return n;
};

const record = (seed: number) => {
  const m = building(seed);
  const panes = copy(m);
  markWindowPanes(panes);
  const eaves = copy(m);
  markWallEaves(eaves);
  const both = copy(panes);
  markWallEaves(both);
  let eaveMarked = 0;
  for (let v = 0; v * 3 < eaves.uvs.length; v += 1) if (eaves.uvs[v * 3] === WALL_EAVE_MARK) eaveMarked += 1;
  return {
    vertices: m.positions.length / 3,
    paneMarked: changed(m.uvs, panes.uvs),
    eaveMarked,
    panes: digest(panes.uvs),
    eaves: digest(eaves.uvs),
    both: digest(both.uvs),
  };
};

describe('building mesh marks characterisation', () => {
  it('marks the first building the same, in full', () => {
    const m = building(1);
    markWindowPanes(m);
    markWallEaves(m);
    expect(rounded(m.uvs)).toMatchSnapshot();
  });

  it('marks 60 seeded buildings the same', () => {
    const cases = Array.from({ length: 60 }, (_, i) => record(i + 1));
    // The corpus reaches both marks and both no-op paths.
    expect(cases.some((c) => c.paneMarked === 0)).toBe(true);
    expect(cases.some((c) => c.eaveMarked === 0)).toBe(true);
    expect(cases.filter((c) => c.paneMarked > 0 && c.eaveMarked > 0).length).toBeGreaterThan(30);
    expect(cases).toMatchSnapshot();
  });
});
