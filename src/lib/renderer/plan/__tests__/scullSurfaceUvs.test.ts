// #1142 — blade, loom and screen coordinates, against the shipped scull GLB.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeModelGlb } from '../../../scenery/glbDecodeWorker';
import type { GlbPrimitive } from '../../../scenery/glbLoader';
import { bladeUvs, carbonUvs, screenUvs, scullPartUvs, UV_BLADE, UV_CARBON, UV_GLOSS, UV_TEXTURED } from '../scullSurfaceUvs';

const load = async (file: string): Promise<GlbPrimitive[]> =>
  (await decodeModelGlb(new Uint8Array(readFileSync(join(process.cwd(), 'public/assets/boat', file))), true)).primitives;

const pivotOf = (p: GlbPrimitive): [number, number, number] => {
  const m = p.pivotWorldMatrix!;
  return [m[12]!, m[13]!, m[14]!];
};

const worldOf = (p: GlbPrimitive, i: number): [number, number, number] => {
  const m = p.nodeWorldMatrix!;
  const [x, y, z] = [p.positions[i * 3]!, p.positions[i * 3 + 1]!, p.positions[i * 3 + 2]!];
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
};

describe('scull surface coordinates (#1142)', () => {
  for (const file of ['scull.glb', 'scull-male.glb', 'scull-female.glb']) {
    it(`${file}: each blade runs u from the throat to the tip, v from its lower edge up`, async () => {
      const prims = await load(file);
      for (const side of ['Left', 'Right']) {
        const blade = prims.find((p) => p.nodeName === `${side}Oar_Blade`)!;
        expect(blade, side).toBeDefined();
        const uv = bladeUvs(blade.positions, blade.nodeWorldMatrix!, pivotOf(blade));
        const n = blade.positions.length / 3;
        const pivot = pivotOf(blade);
        const reach = (i: number): number => {
          const w = worldOf(blade, i);
          return Math.hypot(w[0] - pivot[0], w[2] - pivot[2]);
        };
        const height = (i: number): number => worldOf(blade, i)[1];
        const all = Array.from({ length: n }, (_, i) => i);
        const tip = all.reduce((a, b) => (reach(b) > reach(a) ? b : a));
        const throat = all.reduce((a, b) => (reach(b) < reach(a) ? b : a));
        const top = all.reduce((a, b) => (height(b) > height(a) ? b : a));
        const bottom = all.reduce((a, b) => (height(b) < height(a) ? b : a));
        for (const i of all) {
          expect(uv[i * 3 + 2]).toBe(UV_BLADE);
          expect(uv[i * 3]).toBeGreaterThanOrEqual(0);
          expect(uv[i * 3]).toBeLessThanOrEqual(1);
          expect(uv[i * 3 + 1]).toBeGreaterThanOrEqual(0);
          expect(uv[i * 3 + 1]).toBeLessThanOrEqual(1);
        }
        expect(uv[tip * 3], `${side} tip`).toBeGreaterThan(0.95);
        expect(uv[throat * 3], `${side} throat`).toBeLessThan(0.05);
        // The oar droops 10°, so the highest point is near the throat, not the top edge's middle.
        expect(uv[top * 3 + 1], `${side} top`).toBeGreaterThan(0.75);
        expect(uv[bottom * 3 + 1], `${side} bottom`).toBeLessThan(0.25);
      }
    });

    it(`${file}: the loom carries carbon-weave cells along its length`, async () => {
      const prims = await load(file);
      const shaft = prims.find((p) => p.nodeName === 'RightOar_Shaft')!;
      const uv = carbonUvs(shaft.positions, shaft.nodeWorldMatrix!, pivotOf(shaft));
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < uv.length; i += 3) {
        expect(uv[i + 2]).toBe(UV_CARBON);
        lo = Math.min(lo, uv[i]!);
        hi = Math.max(hi, uv[i]!);
      }
      // ~2.4 m of loom in 12 mm cells: a weave, not a smear.
      expect(hi - lo).toBeGreaterThan(150);
    });
  }

  it('the stroke coach screen textures only the face turned to the rower, top edge at v 0', async () => {
    const prims = await load('scull-male.glb');
    const screen = prims.find((p) => p.nodeName === 'Monitor_Screen')!;
    expect(screen).toBeDefined();
    const uv = screenUvs(screen.positions, screen.normals, screen.nodeWorldMatrix!);
    const n = screen.positions.length / 3;
    const faced: number[] = [];
    for (let i = 0; i < n; i += 1) if (uv[i * 3 + 2] === UV_TEXTURED) faced.push(i);
    expect(faced.length).toBeGreaterThanOrEqual(4);
    expect(faced.length).toBeLessThan(n);
    // The highest corner of the face is the top of the picture.
    const top = faced.reduce((a, b) => (worldOf(screen, b)[1] > worldOf(screen, a)[1] ? b : a));
    expect(uv[top * 3 + 1]).toBeLessThan(0.05);
  });
});

describe('scull part coordinates: which rule each part takes', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const node = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const codes = (uvs: Float32Array | undefined): number[] | undefined => uvs && Array.from({ length: uvs.length / 3 }, (_, i) => uvs[i * 3 + 2]!);

  it('marks the hull and its underside glossy gelcoat, every vertex, and no other code uses it', () => {
    expect(UV_GLOSS).toBeLessThan(0);
    for (const slot of ['hull', 'hullUnderside'] as const) {
      expect(codes(scullPartUvs({ slot, positions, normals, nodeWorld: node }))).toEqual([UV_GLOSS, UV_GLOSS, UV_GLOSS]);
    }
    expect([UV_TEXTURED, UV_BLADE, UV_CARBON]).not.toContain(UV_GLOSS);
  });

  it('keeps the blade, loom and screen rules, and leaves other parts flat', () => {
    const pivot: [number, number, number] = [-1, 0, 0];
    expect(codes(scullPartUvs({ slot: 'oarBlade', positions, normals, nodeWorld: node, pivot }))).toEqual([UV_BLADE, UV_BLADE, UV_BLADE]);
    expect(codes(scullPartUvs({ slot: 'oarShaft', positions, normals, nodeWorld: node, pivot }))).toEqual([UV_CARBON, UV_CARBON, UV_CARBON]);
    expect(codes(scullPartUvs({ monitor: true, positions, normals, nodeWorld: node }))).toEqual([UV_TEXTURED, UV_TEXTURED, UV_TEXTURED]);
    expect(scullPartUvs({ slot: 'riggers', positions, normals, nodeWorld: node })).toBeUndefined();
    expect(scullPartUvs({ slot: 'top', positions, normals, nodeWorld: node })).toBeUndefined();
    // A blade without its gate, or a part without a node matrix, stays flat.
    expect(scullPartUvs({ slot: 'oarBlade', positions, normals, nodeWorld: node })).toBeUndefined();
    expect(scullPartUvs({ slot: 'hull', positions, normals })).toBeUndefined();
  });
});
