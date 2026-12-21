import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeIO, getBounds, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/**
 * A kit model is built from parts (`scripts/scenery_kit/`). A part whose
 * bottom is above the top of every other part hangs in the air. The meadow
 * ridge `f10` had one: a "hedge line on crest", a straight bar at 10.5 m over
 * two domes that peak at 8 m. It floated over every hill real terrain set
 * down (gfx lab, course 1, 2026-12-21). The landscape kits (tier-f) are the
 * models that stand alone on open ground, so the rule is checked there.
 */
const TIER_F = join(process.cwd(), 'public/assets/scenery/tier-f');
/** The kit is authored in millimetres (`60000 x 40000 x 12000mm`). */
const SLACK_MM = 50;

const partsOf = async (file: string): Promise<{ name: string; bottom: number; top: number }[]> => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(file);
  return doc
    .getRoot()
    .listNodes()
    .filter((n: Node) => n.getMesh() !== null)
    .map((n: Node) => {
      const { min, max } = getBounds(n);
      return { name: n.getName(), bottom: min[1], top: max[1] };
    });
};

describe('tier-f kit models have no floating parts', () => {
  const models = readdirSync(TIER_F).filter((f) => f.endsWith('.glb'));

  it('reads the kit', () => {
    expect(models.length).toBeGreaterThan(20);
  });

  it.each(models)('%s', async (file) => {
    const parts = await partsOf(join(TIER_F, file));
    if (parts.length < 2) return;
    const floating = parts.filter((p) => parts.every((q) => q === p || q.top + SLACK_MM < p.bottom));
    expect(floating.map((p) => `${p.name} from ${Math.round(p.bottom)} mm`)).toEqual([]);
  });
});
