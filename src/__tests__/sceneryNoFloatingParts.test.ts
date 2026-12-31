import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeIO, getBounds, type Document, type Node } from '@gltf-transform/core';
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

const readModel = async (file: string): Promise<Document> => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  return io.read(file);
};

const partsOf = async (file: string): Promise<{ name: string; bottom: number; top: number }[]> => {
  const doc = await readModel(file);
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

interface Box {
  min: number[];
  max: number[];
}

/** The model's separate solids: triangles that share a corner, over all colours, as boxes in millimetres. */
const solidsOf = (doc: Document): Box[] => {
  const solids: Box[] = [];
  for (const node of doc.getRoot().listNodes()) {
    const matrix = node.getWorldMatrix();
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const position = prim.getAttribute('POSITION');
      const indices = prim.getIndices()?.getArray();
      if (!position || !indices) continue;
      const points = Array.from({ length: position.getCount() }, (_, i) => {
        const [x = 0, y = 0, z = 0] = position.getElement(i, []);
        return [0, 1, 2].map((r) => matrix[r]! * x + matrix[4 + r]! * y + matrix[8 + r]! * z + matrix[12 + r]!);
      });
      // Flat shading splits a corner into one vertex per face: join them by place.
      const parent = new Map<string, string>();
      const key = (i: number) => points[i]!.map((v) => Math.round(v)).join();
      const root = (k: string): string => {
        const up = parent.get(k) ?? k;
        return up === k ? k : root(up);
      };
      for (let t = 0; t < indices.length; t += 3) {
        const a = root(key(indices[t]!));
        parent.set(root(key(indices[t + 1]!)), a);
        parent.set(root(key(indices[t + 2]!)), a);
      }
      const boxes = new Map<string, Box>();
      points.forEach((p, i) => {
        const box = boxes.get(root(key(i)));
        if (!box) boxes.set(root(key(i)), { min: [...p], max: [...p] });
        else p.forEach((v, axis) => {
          box.min[axis] = Math.min(box.min[axis]!, v);
          box.max[axis] = Math.max(box.max[axis]!, v);
        });
      });
      solids.push(...boxes.values());
    }
  }
  return solids;
};

const TOUCH_MM = 2;
const touches = (a: Box, b: Box): boolean =>
  a.min.every((v, axis) => v <= b.max[axis]! + TOUCH_MM && b.min[axis]! <= a.max[axis]! + TOUCH_MM);

/**
 * The bench `f37` hung its backrest and two bars in the air: the check above
 * takes all pieces of one colour as one part, so it could not see them.
 */
describe('the park bench holds together', () => {
  it.each(['f37-park-bench.glb', 'f37-park-bench.lod0_hq.glb'])('%s: every piece reaches the ground through others', async (file) => {
    const solids = solidsOf(await readModel(join(TIER_F, file)));
    const held = new Set(solids.filter((s) => s.min[1]! <= TOUCH_MM));
    expect(held.size).toBeGreaterThan(0);
    for (const h of held) for (const s of solids) if (touches(h, s)) held.add(s);
    expect(solids.filter((s) => !held.has(s)).map((s) => `${Math.round(s.min[1]!)}-${Math.round(s.max[1]!)} mm`)).toEqual([]);
  });
});
