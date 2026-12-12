import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CROWN_SWAY_PER_M,
  FLAG_FLUTTER_PER_M,
  PLANT_SWAY_PER_M,
  SCENERY_SWAY_WGSL,
  SWAY_KIND_CODE,
  swayKindFor,
  swayOffset,
  type SwayKind,
} from '../sceneryWind';
import { packMeshParams, SCENERY_MESH_PARAMS_BYTES } from '../../passes/sceneryMesh';
import { WATER_STATES, waterStateParams } from '../../../domain/waterState';

const kinds: SwayKind[] = ['none', 'crown', 'plant', 'flag'];
const anyKind = fc.constantFrom(...kinds);
const coord = fc.double({ min: -2000, max: 2000, noNaN: true });
const time = fc.double({ min: 0, max: 3600, noNaN: true });
const height = fc.double({ min: 0, max: 30, noNaN: true });
const wind = fc.double({ min: 0, max: 1, noNaN: true });
const len = (v: [number, number]): number => Math.hypot(v[0], v[1]);

describe('swayKindFor (#1146 FR1)', () => {
  it('reeds and grass sway whole, flags flutter, trees sway their crowns', () => {
    expect(swayKindFor('e11-reed-bed-clump')).toBe('plant');
    expect(swayKindFor('f20-reed-stand.lod1')).toBe('plant');
    expect(swayKindFor('d-nl-06-reed-bank-edge')).toBe('plant');
    expect(swayKindFor('f18-grass-tuft-clump.lod0_hq')).toBe('plant');
    expect(swayKindFor('e11-reed-bed-clump.far')).toBe('plant'); // #1184 FR1 far rung suffix
    expect(swayKindFor('r-102-fish-creek-cattail-margin')).toBe('plant');
    expect(swayKindFor('a12-regatta-flagpole')).toBe('flag');
    expect(swayKindFor('e04-english-oak')).toBe('crown');
    expect(swayKindFor('b01-boathouse-new-england')).toBe('crown');
  });
});

describe('swayOffset (#1146 FR1)', () => {
  it('law: no wind, no movement', () => {
    fc.assert(
      fc.property(anyKind, time, coord, coord, height, (kind, t, x, z, h) => {
        expect(len(swayOffset({ kind, wind: 0, t, footX: x, footZ: z, height: h, leaf: true, radial: h }))).toBe(0);
      }),
    );
  });

  it('law: the foot never moves (trunks and reed roots stay planted)', () => {
    fc.assert(
      fc.property(fc.constantFrom<SwayKind>('crown', 'plant'), wind, time, coord, coord, (kind, w, t, x, z) => {
        expect(len(swayOffset({ kind, wind: w, t, footX: x, footZ: z, height: 0, leaf: true }))).toBe(0);
      }),
    );
  });

  it('law: a crown mesh moves only its leaf vertices', () => {
    fc.assert(
      fc.property(wind, time, coord, coord, height, (w, t, x, z, h) => {
        expect(len(swayOffset({ kind: 'crown', wind: w, t, footX: x, footZ: z, height: h, leaf: false }))).toBe(0);
      }),
    );
  });

  it('law: a none mesh never moves', () => {
    fc.assert(
      fc.property(wind, time, coord, coord, height, (w, t, x, z, h) => {
        expect(len(swayOffset({ kind: 'none', wind: w, t, footX: x, footZ: z, height: h, leaf: true }))).toBe(0);
      }),
    );
  });

  it('law: displacement is bounded by the per-metre amplitude (the sway stays subtle)', () => {
    fc.assert(
      fc.property(anyKind, wind, time, coord, coord, height, (kind, w, t, x, z, h) => {
        const perM = kind === 'crown' ? CROWN_SWAY_PER_M : kind === 'plant' ? PLANT_SWAY_PER_M : FLAG_FLUTTER_PER_M;
        const d = len(swayOffset({ kind, wind: w, t, footX: x, footZ: z, height: h, leaf: true, radial: h }));
        // along ≤ amp, across ≤ 0.25 amp: |d| ≤ amp·hypot(1, 0.25).
        expect(d).toBeLessThanOrEqual(w * perM * h * Math.hypot(1, 0.25) + 1e-9);
      }),
    );
  });

  it('law: the sway scales linearly with the wind strength', () => {
    fc.assert(
      fc.property(fc.constantFrom<SwayKind>('crown', 'plant', 'flag'), wind, time, coord, coord, height, (kind, w, t, x, z, h) => {
        const args = { kind, t, footX: x, footZ: z, height: h, leaf: true, radial: h };
        const half = swayOffset({ ...args, wind: w / 2 });
        const full = swayOffset({ ...args, wind: w });
        expect(full[0]).toBeCloseTo(half[0] * 2, 9);
        expect(full[1]).toBeCloseTo(half[1] * 2, 9);
      }),
    );
  });

  it('a 15 m crown in headwind chop moves visibly but under 0.4 m', () => {
    const w = waterStateParams('headwind-chop').windStrength;
    let max = 0;
    for (let t = 0; t < 20; t += 0.05) {
      max = Math.max(max, len(swayOffset({ kind: 'crown', wind: w, t, footX: 10, footZ: 3, height: 15, leaf: true })));
    }
    expect(max).toBeGreaterThan(0.1);
    expect(max).toBeLessThan(0.4);
  });

  it('every water state has wind, so the scene is never frozen', () => {
    for (const s of WATER_STATES) {
      const w = waterStateParams(s).windStrength;
      let max = 0;
      for (let t = 0; t < 10; t += 0.1) {
        max = Math.max(max, len(swayOffset({ kind: 'plant', wind: w, t, footX: 0, footZ: 0, height: 2, leaf: false })));
      }
      expect(max).toBeGreaterThan(0.01);
    }
  });

  it('neighbouring trees are not in lock-step (seeded phase)', () => {
    const a = swayOffset({ kind: 'crown', wind: 1, t: 3, footX: 0, footZ: 0, height: 10, leaf: true, seed: 0.1 });
    const b = swayOffset({ kind: 'crown', wind: 1, t: 3, footX: 0, footZ: 0, height: 10, leaf: true, seed: 0.6 });
    expect(len([a[0] - b[0], a[1] - b[1]])).toBeGreaterThan(1e-3);
  });

  it('a flag flutters across the line from the pole, the pole stays put', () => {
    const atPole = swayOffset({ kind: 'flag', wind: 1, t: 1, footX: 0, footZ: 0, height: 5, leaf: false, radial: 0, radialDir: [1, 0] });
    expect(len(atPole)).toBe(0);
    let max = 0;
    for (let t = 0; t < 2; t += 0.01) {
      const d = swayOffset({ kind: 'flag', wind: 1, t, footX: 0, footZ: 0, height: 5, leaf: false, radial: 1.2, radialDir: [1, 0] });
      expect(Math.abs(d[0])).toBeLessThan(1e-12);
      max = Math.max(max, Math.abs(d[1]));
    }
    expect(max).toBeGreaterThan(0.1);
  });
});

describe('SCENERY_SWAY_WGSL (#1146 FR1)', () => {
  it('is generated from the CPU constants', () => {
    expect(SCENERY_SWAY_WGSL).toContain('fn scenerySway(');
    expect(SCENERY_SWAY_WGSL).toContain(CROWN_SWAY_PER_M.toFixed(6));
    expect(SCENERY_SWAY_WGSL).toContain(PLANT_SWAY_PER_M.toFixed(6));
    expect(SCENERY_SWAY_WGSL).toContain(FLAG_FLUTTER_PER_M.toFixed(6));
  });
});

describe('packMeshParams (#1146 FR1)', () => {
  it('packs the #726 reveal vec4 then the sway kind code', () => {
    const out = packMeshParams(12.5, 250, 'plant');
    expect(out.byteLength).toBe(SCENERY_MESH_PARAMS_BYTES);
    expect(out[0]).toBe(12.5);
    expect(out[3]).toBe(250);
    expect(out[4]).toBe(SWAY_KIND_CODE.plant);
  });
});
