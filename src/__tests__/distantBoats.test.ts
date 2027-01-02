import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeModelGlb } from '../lib/scenery/glbDecodeWorker';
import { classifyPaintSlot, isCrewNodeVisible, paletteFromPreference } from '../lib/renderer/plan/crewPalette';
import { puppetPartOf } from '../lib/renderer/plan/puppetRig';
import { DEFAULT_ROWER_APPEARANCE, HAIRSTYLE_OPTIONS } from '../lib/scene/rowerAppearance';

/**
 * The crews' far and shadow models (`scripts/build-distant-boats.mjs`): cheap,
 * the size of the full boat, and speaking the same node names, so the rig, the
 * picker and the visibility rules work on them unchanged.
 */
const read = async (name: string) => {
  const { primitives } = await decodeModelGlb(new Uint8Array(readFileSync(`public/assets/boat/${name}.glb`)), true);
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of primitives) {
    const m = p.nodeWorldMatrix!;
    for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k += 1) {
      const q = m[k]! * p.positions[i]! + m[4 + k]! * p.positions[i + 1]! + m[8 + k]! * p.positions[i + 2]! + m[12 + k]!;
      lo[k] = Math.min(lo[k]!, q);
      hi[k] = Math.max(hi[k]!, q);
    }
  }
  return { nodes: primitives.map((p) => p.nodeName ?? ''), triangles: primitives.reduce((n, p) => n + p.indices.length / 3, 0), lo, hi };
};

const moving = (nodes: readonly string[]) => new Set(nodes.map(puppetPartOf));
const figures = ['neutral', 'female', 'male'];

describe('the distant crews', () => {
  it.each(figures)('%s: the far model is a tenth of the full one, in place, with every colour the picker sets', async (figure) => {
    const [full, far] = [await read(`scull-puppet-${figure}`), await read(`scull-puppet-${figure}-far`)];
    expect(far.triangles).toBeLessThan(3_600);
    for (const node of far.nodes) expect(full.nodes).toContain(node);
    for (let k = 0; k < 3; k += 1) {
      expect(Math.abs(full.lo[k]! - far.lo[k]!)).toBeLessThan(0.06);
      expect(Math.abs(full.hi[k]! - far.hi[k]!)).toBeLessThan(0.06);
    }
    const slots = (nodes: readonly string[]) => new Set(nodes.map(classifyPaintSlot).filter((s) => s !== undefined && s !== 'joints'));
    expect(slots(far.nodes)).toEqual(slots(full.nodes));
  });

  it.each(figures)('%s: every hairstyle, hat and kit still shows something of its own', async (figure) => {
    const { nodes } = await read(`scull-puppet-${figure}-far`);
    const shown = (over: object) => nodes.filter((n) => isCrewNodeVisible(n, { ...paletteFromPreference(DEFAULT_ROWER_APPEARANCE), ...over })).join();
    const looks = [
      ...HAIRSTYLE_OPTIONS.map((o) => shown({ hairstyle: o.id })),
      ...(['cap', 'visor', 'beanie'] as const).map((hatStyle) => shown({ hatStyle })),
      shown({ sleeves: 'long' }), shown({ legs: 'trousers' }),
    ];
    // The default hairstyle and the plain kit are one and the same look.
    expect(new Set(looks).size).toBe(looks.length);
  });

  it.each(figures)('%s: the shadow model is one node for each thing that moves, always shown', async (figure) => {
    const [full, shadow] = [await read(`scull-puppet-${figure}`), await read(`scull-puppet-${figure}-shadow`)];
    expect(shadow.triangles).toBeLessThan(3_200);
    expect(moving(shadow.nodes).size).toBe(shadow.nodes.length);
    for (const key of ['left:oar', 'right:oar', 'chest', 'head', 'pelvis', 'left:shin', 'right:fore'] as const) expect(moving(shadow.nodes)).toContain(key);
    for (let k = 0; k < 3; k += 1) expect(Math.abs(full.lo[k]! - shadow.lo[k]!)).toBeLessThan(0.15);
    for (const over of [{ sleeves: 'long' as const }, { legs: 'trousers' as const }, { look: 'puppet' as const }]) {
      for (const node of shadow.nodes) expect(isCrewNodeVisible(node, { ...paletteFromPreference(DEFAULT_ROWER_APPEARANCE), ...over }), node).toBe(true);
    }
  });
});
