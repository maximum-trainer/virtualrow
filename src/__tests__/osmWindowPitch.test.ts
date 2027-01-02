import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * The OSM houses carried a window every 3.3-5.5 m on their backs and sides
 * and four bays across a 14 m front, so from the water a house read as a
 * blank wall with a few holes in it, worse once the game stretches it to its
 * footprint (2027-01-01). `WINDOW_PITCH_MAX` in
 * `scripts/scenery_kit/tier_d_osm.py` caps the facade windows' pitch and the
 * fronts got more bays. This holds the residential and house models of the
 * facade set (what the game draws) to it: along each long wall, on every
 * storey that has windows (and it must have some), no stretch of blank wall between two openings
 * (glass, or a door) or between a corner and the nearest opening is longer
 * than MAX_GAP_MM, no pane runs past the end of the wall it sits on, and no
 * two panes in the same plane of a wall overlap (a shop window standing in
 * front of the storey's windows is another matter).
 * (An attic window in a gable, above the eaves, stands in a narrowing wall
 * and is left out.)
 */
const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'public/assets/buildings/facades');
/** In linear light, as the GLB stores them. */
const GLAZE = [0.0144, 0.0648, 0.3916];
const DOOR = [0.0482, 0.0273, 0.016];
const WALLS = [[0.5776, 0.4564, 0.314], [0.7913, 0.7011, 0.5271]];
const MAX_GAP_MM = 3200;

type V = [number, number, number];
type Tri = [V, V, V];
type Kind = 'glass' | 'door' | 'wall';
type Box = { lo: V; hi: V };

const same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - (b[i] ?? 0)) < 0.01);

const read = (document: Document): Record<Kind, Tri[]> => {
  const out: Record<Kind, Tri[]> = { glass: [], door: [], wall: [] };
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      const colour = primitive.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const kind: Kind | null = same(GLAZE, colour) ? 'glass' : same(DOOR, colour) ? 'door' : WALLS.some((w) => same(w, colour)) ? 'wall' : null;
      if (!kind) continue;
      const indices = primitive.getIndices();
      const count = indices ? indices.getCount() : position.getCount();
      const at = (k: number): V => {
        const [x = 0, y = 0, z = 0] = position.getElement(indices ? indices.getScalar(k) : k, []);
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      for (let t = 0; t + 2 < count; t += 3) out[kind].push([at(t), at(t + 1), at(t + 2)]);
    }
  }
  return out;
};

const boxOf = (vs: V[]): Box => ({
  lo: [0, 1, 2].map((k) => Math.min(...vs.map((v) => v[k]!))) as V,
  hi: [0, 1, 2].map((k) => Math.max(...vs.map((v) => v[k]!))) as V,
});

/** Triangles grouped into the boxes of connected parts (sharing corners): the panes, the doors. */
const parts = (tris: Tri[]): Box[] => {
  const parent = tris.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const seen = new Map<string, number>();
  tris.forEach((t, i) => {
    for (const v of t) {
      const key = v.map((c) => Math.round(c)).join(',');
      const j = seen.get(key);
      if (j === undefined) seen.set(key, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, V[]>();
  tris.forEach((t, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), ...t]));
  return [...groups.values()].map(boxOf);
};

type Wall = { axis: 0 | 2; sign: 1 | -1; plane: number; lo: number; hi: number; top: number; bottom: number };

/** The four walls of the main body: on each side, the plane of wall faces looking that way with the most area. */
const walls = (wall: Tri[]): { main: Wall[]; all: Wall[] } => {
  const planes = new Map<string, { area: number; w: Wall }>();
  for (const [a, b, c] of wall) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const area = Math.hypot(n[0]!, n[1]!, n[2]!) / 2;
    if (area < 1) continue;
    for (const axis of [0, 2] as const) {
      if (Math.abs(n[axis]!) / (2 * area) < 0.99) continue;
      const sign = n[axis]! > 0 ? 1 : -1;
      const along = axis === 0 ? 2 : 0;
      const key = `${axis}${sign}${Math.round(a[axis] / 5)}`;
      const p = planes.get(key) ?? { area: 0, w: { axis, sign, plane: a[axis], lo: Infinity, hi: -Infinity, top: -Infinity, bottom: Infinity } };
      p.area += area;
      p.w.lo = Math.min(p.w.lo, a[along], b[along], c[along]);
      p.w.hi = Math.max(p.w.hi, a[along], b[along], c[along]);
      p.w.bottom = Math.min(p.w.bottom, a[1], b[1], c[1]);
      planes.set(key, p);
    }
  }
  // The eaves: how high the wall stands at its two ends (a gable or a cross
  // gable's front rises higher in the middle).
  for (const [a, b, c] of wall) {
    for (const p of planes.values()) {
      const along = p.w.axis === 0 ? 2 : 0;
      for (const q of [a, b, c]) {
        if (Math.abs(q[p.w.axis] - p.w.plane) < 3 && (Math.abs(q[along] - p.w.lo) < 3 || Math.abs(q[along] - p.w.hi) < 3)) p.w.top = Math.max(p.w.top, q[1]);
      }
    }
  }
  const best = new Map<string, { area: number; w: Wall }>();
  for (const p of planes.values()) {
    const key = `${p.w.axis}${p.w.sign}`;
    if ((best.get(key)?.area ?? 0) < p.area) best.set(key, p);
  }
  return { main: [...best.values()].map((b) => b.w), all: [...planes.values()].filter((p) => p.area > 500_000).map((p) => p.w) };
};

describe('the OSM houses\' windows', () => {
  it('stand no more than about 3 m apart along the long walls, inside the walls', { timeout: 600_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const wrong: string[] = [];
    let walled = 0;
    for (const name of fs.readdirSync(DIR).filter((f) => /^d-osm-(residential|house)-.*\.(lod0_hq\.)?glb$/.test(f) && !/\.(far|lod1)\.glb$/.test(f)).sort()) {
      const tris = read(await io.read(path.join(DIR, name)));
      const { main: sides, all: faces } = walls(tris.wall);
      if (sides.length < 4) continue;
      const panes = parts(tris.glass);
      const doors = parts(tris.door);
      const spanX = Math.max(...sides.filter((s) => s.axis === 2).map((s) => s.hi - s.lo));
      const spanZ = Math.max(...sides.filter((s) => s.axis === 0).map((s) => s.hi - s.lo));
      for (const wall of sides) {
        const along = wall.axis === 0 ? 2 : 0;
        // A pane or door on this wall: thin across it, its face within 0.3 m out of it.
        const on = (b: Box) => {
          const face = wall.sign > 0 ? b.hi[wall.axis]! - wall.plane : wall.plane - b.lo[wall.axis]!;
          return b.hi[wall.axis]! - b.lo[wall.axis]! < b.hi[along]! - b.lo[along]! && face > -100 && face < 300;
        };
        const glass = panes.filter(on);
        glass.forEach((g, i) => {
          for (const h of glass.slice(i + 1)) {
            if (g.lo[along]! < h.hi[along]! - 5 && h.lo[along]! < g.hi[along]! - 5 && g.lo[1]! < h.hi[1]! - 5 && h.lo[1]! < g.hi[1]! - 5
              && Math.abs(g.hi[wall.axis]! + g.lo[wall.axis]! - h.hi[wall.axis]! - h.lo[wall.axis]!) < 60) {
              wrong.push(`${name}: two panes overlap at ${Math.round(g.lo[along]!)}..${Math.round(g.hi[along]!)} / ${Math.round(h.lo[along]!)}..${Math.round(h.hi[along]!)}, ${Math.round(g.lo[1]!)} mm up`);
            }
          }
        });
        for (const g of glass) {
          if (g.lo[along]! < wall.lo - 5 || g.hi[along]! > wall.hi + 5) wrong.push(`${name}: a pane runs past the end of a wall (${Math.round(g.lo[along]!)}..${Math.round(g.hi[along]!)} on ${Math.round(wall.lo)}..${Math.round(wall.hi)})`);
        }
        const long = (wall.axis === 2 ? spanX : spanZ) >= (wall.axis === 2 ? spanZ : spanX);
        if (!long) continue;
        walled += 1;
        // A turret, bay or risalit standing out of the wall hides that stretch of it.
        const proud = faces.filter((f) => f.axis === wall.axis && f.sign === wall.sign && (f.plane - wall.plane) * wall.sign > 100);
        // Storeys: the panes whose heights overlap, each with the doors beside them.
        const storeys: Box[][] = [];
        for (const g of [...glass].sort((a, b) => a.lo[1]! - b.lo[1]!)) {
          const s = storeys.find((row) => row.some((r) => r.lo[1]! < g.hi[1]! && g.lo[1]! < r.hi[1]!));
          if (s) s.push(g);
          else storeys.push([g]);
        }
        if (storeys.every((row) => Math.max(...row.map((r) => r.hi[1]!)) > wall.top)) wrong.push(`${name}: no windows below the eaves on the ${wall.axis === 0 ? 'x' : 'z'}${wall.sign > 0 ? '+' : '-'} wall`);
        for (const row of storeys) {
          const lo = Math.min(...row.map((r) => r.lo[1]!));
          const hi = Math.max(...row.map((r) => r.hi[1]!));
          if (hi > wall.top) continue; // a gable's attic window: the wall narrows above the eaves
          const openings = [...row, ...doors.filter((d) => on(d) && d.lo[1]! < hi && lo < d.hi[1]! + 400)]
            .map((b) => [b.lo[along]!, b.hi[along]!] as const)
            .concat(proud.filter((f) => f.bottom < hi && lo < f.top).map((f) => [f.lo, f.hi] as const))
            .sort((a, b) => a[0] - b[0]);
          let edge = wall.lo;
          let gap = 0;
          for (const [a, b] of openings) {
            gap = Math.max(gap, a - edge);
            edge = Math.max(edge, b);
          }
          gap = Math.max(gap, wall.hi - edge);
          if (gap > MAX_GAP_MM) wrong.push(`${name}: ${Math.round(gap)} mm of blank wall on the ${wall.axis === 0 ? 'x' : 'z'}${wall.sign > 0 ? '+' : '-'} wall at ${Math.round(lo)} mm`);
        }
      }
    }
    expect(walled).toBeGreaterThanOrEqual(150);
    expect(wrong).toEqual([]);
  });
});
