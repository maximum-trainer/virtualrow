import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CURTAIN, CURTAIN_WALL_WGSL, GLASS_OFFICE_CODE, LIGHTS, curtainCell, curtainFacade } from '../curtainWall';
import { MATERIAL_ATLAS_TILE } from '../buildingMaterials';

describe('curtainWall (curtain-wall)', () => {
  it('tiles the quad exactly: whole cells near the authored size, the point inside its cell', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 2, max: 80, noNaN: true }),
        fc.double({ min: CURTAIN.minH, max: 300, noNaN: true }),
        fc.double({ min: 0, max: 0.999999, noNaN: true }),
        fc.double({ min: 0, max: 0.999999, noNaN: true }),
        (W, H, u, v) => {
          const [x, y, cw, ch, ix, iy] = curtainCell(u * W, v * H, W, H);
          expect(Number.isInteger(W / cw + 1e-9) || Math.abs(W / cw - Math.round(W / cw)) < 1e-6).toBe(true);
          expect(Math.abs(H / ch - Math.round(H / ch))).toBeLessThan(1e-6);
          expect(cw).toBeGreaterThan(CURTAIN.cellW * 0.6);
          expect(ch).toBeGreaterThan(CURTAIN.storeyM * 0.6);
          expect(ch).toBeLessThan(CURTAIN.storeyM * 1.5);
          expect(x).toBeGreaterThanOrEqual(-1e-9);
          expect(x).toBeLessThanOrEqual(cw + 1e-9);
          expect(y).toBeGreaterThanOrEqual(-1e-9);
          expect(y).toBeLessThanOrEqual(ch + 1e-9);
          expect(ix * cw + x).toBeCloseTo(u * W, 6);
          expect(iy * ch + y).toBeCloseTo(v * H, 6);
        },
      ),
    );
  });

  it('cuts a 30 m by 72 m face into 19 columns of 20 storeys', () => {
    const [, , cw, ch] = curtainCell(0, 0, 30, 72);
    expect(30 / cw).toBeCloseTo(19, 9);
    expect(72 / ch).toBeCloseTo(20, 9);
  });

  it('carries the same grid into the shader', () => {
    expect(CURTAIN_WALL_WGSL).toContain('fn curtainCell(');
    expect(CURTAIN_WALL_WGSL).toContain(CURTAIN.cellW.toFixed(4));
    expect(CURTAIN_WALL_WGSL).toContain(CURTAIN.storeyM.toFixed(4));
    // The parapet band keeps its wall.
    expect(CURTAIN_WALL_WGSL).toContain(`const CURTAIN_PARAPET_M: f32 = ${CURTAIN.parapetM.toFixed(4)};`);
  });

  it('clads the landmark skyscraper as a glass-office curtain wall', async () => {
    const { kitModelMaterial } = await import('../buildingMaterials');
    expect(kitModelMaterial('g01-skyscraper-tower', true)?.facade).toBe('glass-office');
  });

  it("finds the glass-office facade by its atlas code", () => {
    expect(GLASS_OFFICE_CODE).toBe(1 + MATERIAL_ATLAS_TILE['glass-office']);
  });

  it('paints a glass-office wall as lights, mullions and spandrels, all four tones present', () => {
    const k2 = 1 - LIGHTS.keepWall;
    const key = (c: readonly number[], scale = 1): string => c.slice(0, 3).map((n) => (n * scale).toFixed(3)).join();
    const tones = new Set<string>();
    for (let ix = 0; ix < 40; ix += 1) for (let iy = 0; iy < 20; iy += 1) {
      tones.add(key(curtainFacade((ix + 0.5) * CURTAIN.cellW, (iy + 0.6) * CURTAIN.storeyM, 0.01, 0.3)));
    }
    for (const t of [LIGHTS.dark, LIGHTS.sky, LIGHTS.blind, LIGHTS.room]) expect(tones.has(key(t, k2))).toBe(true);
    // At a cell's edge, the mullion; at a storey's foot, the spandrel.
    expect(key(curtainFacade(0.001, 2, 0.01, 0.3))).toBe(key(LIGHTS.mullion, k2));
    expect(key(curtainFacade(0.8, CURTAIN.storeyM * 3 + 0.2, 0.01, 0.3))).toBe(key(CURTAIN.spandrel, k2));
    fc.assert(
      fc.property(fc.double({ min: -100, max: 100, noNaN: true }), fc.double({ min: 0, max: 200, noNaN: true }), fc.double({ min: 0.001, max: 3, noNaN: true }), (u, y, fp) => {
        const c = curtainFacade(u, y, fp, 0.7);
        expect(c[3]).toBe(LIGHTS.keepWall);
        for (const v of c.slice(0, 3)) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
});
