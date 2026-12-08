import { describe, expect, it } from 'vitest';
import {
  WOODLAND_BLOCK_BUDGET,
  WOODLAND_BLOCK_CLEAR_M,
  WOODLAND_BLOCK_M,
  WOODLAND_BLOCK_MODELS,
  WOODLAND_BLOCK_REACH_M,
  planWoodlandBlocks,
} from '../lib/scenery/woodlandBlockPlan';
import type { LandCoverFeature, ScenePoint } from '../lib/adapters/landscapeService';
import { sceneryDrawDistanceFor, sceneryShadowDistanceFor, TREE_SHADOW_METRES } from '../lib/renderer/plan/sceneryDrawDistance';
import { SILHOUETTE_LOOKAHEAD_METRES, streamLookaheadFloorFor } from '../lib/renderer/engine/sceneryStreamPlan';
import { EVERGREEN_KIT_IDS } from '../lib/scenery/vegetationPalette';

const COURSE: ScenePoint[] = [[0, 4000], [0, -4000]];
const rect = (x0: number, x1: number, z0: number, z1: number): ScenePoint[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const wood = (points: ScenePoint[], extra: Partial<LandCoverFeature> = {}): LandCoverFeature => ({ kind: 'wood', shape: 'polygon', points, ...extra });
const plan = (features: LandCoverFeature[], over: Partial<Parameters<typeof planWoodlandBlocks>[0]> = {}) =>
  planWoodlandBlocks({ features, course: COURSE, regionTrees: ['e04-english-oak'], max: 10_000, ...over });

describe('planWoodlandBlocks', () => {
  it('fills a wood with blocks from the bank clearance out to the reach, nearest first', () => {
    const blocks = plan([wood(rect(20, 3000, -300, 300))]);
    expect(blocks.length).toBeGreaterThan(200);
    for (const b of blocks) {
      expect(b.distance).toBeGreaterThanOrEqual(WOODLAND_BLOCK_CLEAR_M);
      expect(b.distance).toBeLessThanOrEqual(WOODLAND_BLOCK_REACH_M);
      expect(Math.abs(b.z)).toBeLessThanOrEqual(300);
    }
    for (let i = 1; i < blocks.length; i += 1) expect(blocks[i]!.distance).toBeGreaterThanOrEqual(blocks[i - 1]!.distance);
  });

  it('stands the blocks on one world lattice, a block apart, turned by quarter turns', () => {
    const blocks = plan([wood(rect(20, 1200, -300, 300))]);
    const seen = new Set<string>();
    for (const b of blocks) {
      const key = `${Math.floor(b.x / WOODLAND_BLOCK_M)}:${Math.floor(b.z / WOODLAND_BLOCK_M)}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      const quarter = b.yaw / (Math.PI / 2);
      expect(Math.abs(quarter - Math.round(quarter))).toBeLessThan(1e-9);
      expect(b.scale).toBeGreaterThanOrEqual(0.92);
      expect(b.scale).toBeLessThanOrEqual(1.08);
    }
  });

  it('keeps every block inside the wood', () => {
    const blocks = plan([wood(rect(100, 500, -150, 150))]);
    expect(blocks.length).toBeGreaterThan(0);
    const half = WOODLAND_BLOCK_M / 4;
    for (const b of blocks) {
      expect(b.x - half).toBeGreaterThanOrEqual(100);
      expect(b.x + half).toBeLessThanOrEqual(500);
      expect(Math.abs(b.z) + half).toBeLessThanOrEqual(150);
    }
  });

  it('follows the leaf type, and the route species where the map has none', () => {
    const big = rect(20, 1500, -300, 300);
    expect(new Set(plan([wood(big, { leafType: 'broadleaved' })]).map((b) => b.id))).toEqual(new Set([WOODLAND_BLOCK_MODELS.broadleaved]));
    expect(new Set(plan([wood(big, { leafType: 'needleleaved' })]).map((b) => b.id))).toEqual(new Set([WOODLAND_BLOCK_MODELS.needleleaved]));
    expect(new Set(plan([wood(big, { leafType: 'mixed' })]).map((b) => b.id)).size).toBe(2);
    expect(new Set(plan([wood(big)], { regionTrees: ['e08-scots-pine'] }).map((b) => b.id))).toEqual(new Set([WOODLAND_BLOCK_MODELS.needleleaved]));
    expect(new Set(plan([wood(big)]).map((b) => b.id))).toEqual(new Set([WOODLAND_BLOCK_MODELS.broadleaved]));
  });

  it('leaves the cells the individual trees already fill', () => {
    const big = rect(20, 600, -300, 300);
    const all = plan([wood(big)]);
    const first = all[0]!;
    const trees = [0, 1, 2].map((k) => ({ x: first.x + k, z: first.z + k }));
    const thinned = plan([wood(big)], { trees });
    expect(thinned.length).toBe(all.length - 1);
    expect(thinned.some((b) => b.x === first.x && b.z === first.z)).toBe(false);
  });

  it('is repeatable, holds to its budget, and plants nothing on basic or outside woods', () => {
    const big = [wood(rect(20, 3000, -300, 300))];
    expect(plan(big)).toEqual(plan(big));
    expect(plan(big, { max: 40 })).toHaveLength(40);
    expect(WOODLAND_BLOCK_BUDGET.basic).toBe(0);
    expect(plan(big, { max: WOODLAND_BLOCK_BUDGET.basic })).toEqual([]);
    expect(plan([{ ...big[0]!, kind: 'meadow' as LandCoverFeature['kind'] }])).toEqual([]);
  });
});

describe('woodland blocks in the engine', () => {
  const ids = Object.values(WOODLAND_BLOCK_MODELS);

  it('draws them as far as the plan places them, where a kit tree stops at 400 m', () => {
    for (const id of ids) expect(sceneryDrawDistanceFor(id)).toBeGreaterThanOrEqual(WOODLAND_BLOCK_REACH_M);
    expect(sceneryDrawDistanceFor('e04-english-oak')).toBe(400);
  });

  it('casts their shadows only near the boat', () => {
    for (const id of ids) expect(sceneryShadowDistanceFor(id)).toBe(TREE_SHADOW_METRES);
  });

  it('streams them in before they can be seen', () => {
    for (const id of ids) expect(streamLookaheadFloorFor(id)).toBe(SILHOUETTE_LOOKAHEAD_METRES);
  });

  it('counts the conifer block as evergreen', () => {
    expect(EVERGREEN_KIT_IDS).toContain(WOODLAND_BLOCK_MODELS.needleleaved);
    expect(EVERGREEN_KIT_IDS).not.toContain(WOODLAND_BLOCK_MODELS.broadleaved);
  });
});
