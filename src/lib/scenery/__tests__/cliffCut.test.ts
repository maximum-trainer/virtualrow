import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../adapters/landscapeService';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { cutSteps } from '../cliffCut';
import { CLIFF_LEAN } from '../cliffs';
import { planCourseTerrain } from '../courseTerrain';
import type { Terrain } from '../terrain';

/** A plateau 30 m up beyond x = 300, 90 m between the map's own heights. */
const LINE: ScenePoint[] = [[300, -700], [300, -300]];
const plan = (points: readonly ScenePoint[] | null): Terrain => {
  const [cols, rows] = [48, 45];
  const terrain = planCourseTerrain({
    grid: {
      originX: -2100, originZ: 1500, stepX: 90, stepZ: -90, spacingM: 90, cols, rows, complete: true,
      heights: Float32Array.from({ length: cols * rows }, (_, i) => (-2100 + (i % cols) * 90 > 300 ? 30 : 8)),
    },
    curve: new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -1000)], false),
    edgesForProgress: () => ({ left: 20, right: 20 }),
    lakes: [],
    tier: 'high',
    cliffs: points ? [{ points }] : [],
  });
  if (!terrain) throw new Error('no terrain');
  return terrain;
};
const cutOf = (t: Terrain) => {
  const steps = cutSteps(t.field, 'high');
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
};

describe('cutSteps', () => {
  it('cuts nothing where the map has no cliff', () => {
    expect(plan(null).cut).toBeNull();
    expect(cutOf(plan(null))).toBeNull();
  });

  it('draws only the ground round the wall finer, as bare rock', () => {
    const t = plan(LINE);
    const cut = cutOf(t);
    if (!cut) throw new Error('no cut');
    const { cols, originX, originZ, cell } = t.field;
    expect(cut.bare).toBe(cut.cells);
    expect(cut.cells.size).toBeGreaterThan(10);
    for (const at of cut.cells) {
      const [x, z] = [originX + ((at % cols) + 0.5) * cell, originZ + (Math.floor(at / cols) + 0.5) * cell];
      expect(Math.abs(x - 303)).toBeLessThan(cell * 3);
      expect(z).toBeGreaterThan(-700 - cell * 3);
      expect(z).toBeLessThan(-300 + cell * 3);
    }
  });

  it('leaves the rim of the cut as the field has it, so no gap opens beside it', () => {
    const t = plan(LINE);
    const cut = cutOf(t);
    if (!cut) throw new Error('no cut');
    const { cols } = t.field;
    for (const at of cut.cells) {
      if (cut.cells.has(at - 1)) continue;
      const [i, j] = [(at % cols) * cut.per, Math.floor(at / cols) * cut.per];
      for (let k = 0; k <= cut.per; k += 1) expect(cut.offset(i, j + k)).toBe(0);
    }
  });

  it('spends far fewer triangles on the wall than an even grid would', () => {
    const [t, plain] = [plan(LINE), plan(null)];
    const even = (t.cut?.cells.size ?? 0) * (t.cut?.per ?? 0) ** 2 * 2;
    expect((t.mesh.indices.length - plain.mesh.indices.length) / 3).toBeLessThan(even / 2);
  });

  it('makes the wall as steep as the rock that stands on it', () => {
    const t = plan(LINE);
    let steepest = 0;
    for (let x = 290; x < 325; x += 1) steepest = Math.max(steepest, (t.groundHeightAt(x + 2, -500) - t.groundHeightAt(x, -500)) / 2);
    expect(steepest).toBeGreaterThan(0.75 / CLIFF_LEAN);
    expect(steepest).toBeLessThan(1.25 / CLIFF_LEAN);
  });
});
