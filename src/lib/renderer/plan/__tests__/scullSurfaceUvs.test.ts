// #1142 — blade, loom and screen coordinates, against the shipped scull GLB.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeModelGlb } from '../../../scenery/glbDecodeWorker';
import type { GlbPrimitive } from '../../../scenery/glbLoader';
import { bladeUvs, carbonUvs, grainUvs, puppetSurfaceCode, scullPartUvs, UV_BLADE, UV_CARBON, UV_CLOTH, UV_GLOSS, UV_HAIR, UV_SKIN, UV_WOOD, UV_WOOD_FINE } from '../scullSurfaceUvs';
import { LAMP_GLASS_CODE } from '../../engine/sceneryMeshBuffers';
import { classifyPaintSlot, isCrewNodeVisible, DEFAULT_CREW_PALETTE } from '../crewPalette';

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

});

describe('scull part coordinates: which rule each part takes', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const node = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const codes = (uvs: Float32Array | undefined): number[] | undefined => uvs && Array.from({ length: uvs.length / 3 }, (_, i) => uvs[i * 3 + 2]!);

  it('marks the hull and its underside glossy gelcoat, every vertex, and no other code uses it', () => {
    expect(UV_GLOSS).toBeLessThan(0);
    for (const slot of ['hull', 'hullUnderside'] as const) {
      expect(codes(scullPartUvs({ slot, positions, nodeWorld: node }))).toEqual([UV_GLOSS, UV_GLOSS, UV_GLOSS]);
    }
    expect([UV_BLADE, UV_CARBON]).not.toContain(UV_GLOSS);
  });

  it('keeps the blade and loom rules, and leaves other parts flat', () => {
    const pivot: [number, number, number] = [-1, 0, 0];
    expect(codes(scullPartUvs({ slot: 'oarBlade', positions, nodeWorld: node, pivot }))).toEqual([UV_BLADE, UV_BLADE, UV_BLADE]);
    expect(codes(scullPartUvs({ slot: 'oarShaft', positions, nodeWorld: node, pivot }))).toEqual([UV_CARBON, UV_CARBON, UV_CARBON]);
    expect(scullPartUvs({ slot: 'riggers', positions, nodeWorld: node })).toBeUndefined();
    expect(scullPartUvs({ slot: 'top', positions, nodeWorld: node })).toBeUndefined();
    // A blade without its gate, or a part without a node matrix, stays flat.
    expect(scullPartUvs({ slot: 'oarBlade', positions, nodeWorld: node })).toBeUndefined();
    expect(scullPartUvs({ slot: 'hull', positions })).toBeUndefined();
  });
});

describe('the puppet scull\u2019s surfaces', () => {
  it('no scull surface shares the street lamp\u2019s glow code', () => {
    for (const code of [UV_BLADE, UV_CARBON, UV_GLOSS, UV_WOOD, UV_CLOTH, UV_SKIN]) expect(code).not.toBe(LAMP_GLASS_CODE);
  });

  it('body, joints and clothes read as what they are made of', () => {
    for (const node of ['Head_Wood', 'LeftHand_Wood', 'Neck_Wood', 'LeftKnee_Joint']) {
      expect(puppetSurfaceCode(node, 'puppet'), node).toBe(UV_WOOD_FINE);
      expect(puppetSurfaceCode(node, 'human'), node).toBe(UV_SKIN);
    }
    for (const look of ['puppet', 'human'] as const) {
      for (const node of ['Torso_Spine', 'LeftArm_Fore_Jacket', 'RightShin_Trouser', 'Pelvis']) expect(puppetSurfaceCode(node, look), node).toBe(UV_CLOTH);
      for (const node of ['Hair_Long_Carved', 'Hair_Brows']) expect(puppetSurfaceCode(node, look), node).toBe(UV_HAIR);
      expect(puppetSurfaceCode('Deck', look)).toBe(UV_WOOD);
      for (const node of ['LeftOar_Shaft', 'Head_Eyes']) expect(puppetSurfaceCode(node, look), node).toBeNull();
    }
  });

  it('grain runs along a part, whichever way the part lies', () => {
    const rod = new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 1, 0, 0.01, 1, 0, 0, 2, 0, 0.01, 2, 0]);
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const uv = grainUvs(rod, identity, UV_WOOD);
    expect(Math.abs(uv[12]! - uv[0]!)).toBeCloseTo(2, 3);
    expect(uv[2]).toBe(UV_WOOD);
  });

  it('the picker\u2019s slots reach the puppet', () => {
    expect(classifyPaintSlot('Head_Wood')).toBe('body');
    expect(classifyPaintSlot('LeftElbow_Joint')).toBe('joints');
    expect(classifyPaintSlot('Torso_Band_Trim')).toBe('trim');
    expect(classifyPaintSlot('RightArm_Upper_Sleeve')).toBe('top');
    expect(classifyPaintSlot('RightArm_Fore_Jacket')).toBe('top');
    expect(classifyPaintSlot('LeftShin_Trouser')).toBe('shorts');
    expect(classifyPaintSlot('Deck')).toBe('deck');
    expect(classifyPaintSlot('Pelvis')).toBe('shorts');
    expect(classifyPaintSlot('LeftThigh')).toBe('shorts');
  });

  it('balls on the puppet only, and the long kit in place of the short one\u2019s cuffs and socks', () => {
    const shown = (node: string, patch: object): boolean => isCrewNodeVisible(node, { ...DEFAULT_CREW_PALETTE, ...patch });
    expect([shown('LeftKnee_Joint', {}), shown('LeftKnee_Joint', { look: 'puppet' }), shown('LeftKnee_Joint', { look: 'human' })]).toEqual([true, true, false]);
    for (const [cover, bare, long] of [['LeftArm_Fore_Jacket', 'LeftArm_Upper_Trim', { sleeves: 'long' }], ['RightShin_Trouser', 'RightShin_Trim', { legs: 'trousers' }]] as const) {
      expect([shown(cover, {}), shown(bare, {})], cover).toEqual([false, true]);
      expect([shown(cover, long), shown(bare, long)], cover).toEqual([true, false]);
    }
    expect(shown('RightShin_Trouser', { sleeves: 'long' })).toBe(false);
  });

  it('scullPartUvs gives a puppet node its code, and the first crews none of them', () => {
    const positions = new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 1, 0]);
    const nodeWorld = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const code = (nodeName: string, puppet: 'puppet' | 'human' | null) => scullPartUvs({ slot: undefined, positions, nodeWorld, nodeName, puppet })?.[2];
    expect(code('Deck', 'puppet')).toBe(UV_WOOD);
    for (const node of ['Head_Wood', 'LeftHand_Wood']) {
      expect(code(node, 'puppet')).toBeCloseTo(UV_WOOD_FINE, 5);
      expect(code(node, 'human')).toBe(UV_SKIN);
    }
    expect(code('Deck', null)).toBeUndefined();
  });
});

describe('the shader tells carving timber from a varnished deck', () => {
  it('by the codes this module writes', () => {
    const wgsl = readFileSync(join(process.cwd(), 'src/lib/renderer/passes/sceneryMesh.wgsl'), 'utf8');
    const split = Number(/let carved = timber && in\.uv\.z < (-[\d.]+);/.exec(wgsl)?.[1]);
    expect(UV_WOOD).toBeGreaterThan(split);
    expect(UV_WOOD_FINE).toBeLessThan(split);
    expect(UV_WOOD_FINE).toBeGreaterThan(-3.5);
    // Hair keeps its strands whatever its colour; a painted deck shows no grain.
    const painted = Number(/select\(1\.0, smoothstep\(0\.1, 0\.3, warm\), in\.uv\.z > (-[\d.]+)\)/.exec(wgsl)?.[1]);
    expect(UV_WOOD).toBeGreaterThan(painted);
    expect(UV_HAIR).toBeLessThan(painted);
    expect(UV_HAIR).toBeGreaterThan(split);
  });
});

describe('the grain of a head', () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // A level ring round an egg, from the back over one side and the face (toward -z) to the back again.
  const turns = Array.from({ length: 121 }, (_, i) => -Math.PI + 1e-3 + ((2 * Math.PI - 2e-3) * i) / 120);
  const ring = turns.flatMap((t) => [0.08 * Math.sin(t), 0.9, -0.09 * Math.cos(t)]);
  const uv = scullPartUvs({ positions: new Float32Array(ring), nodeWorld: identity, nodeName: 'Head_Wood', puppet: 'puppet' })!;

  it('crosses new grain all the way round, so no side of the head shows rings', () => {
    for (let i = 1; i < turns.length; i += 1) {
      const step = uv[i * 3 + 1]! - uv[i * 3 - 2]!;
      const walked = Math.hypot(ring[i * 3]! - ring[i * 3 - 3]!, ring[i * 3 + 2]! - ring[i * 3 - 1]!);
      expect(step / walked, `at ${turns[i]!.toFixed(2)} rad`).toBeGreaterThan(0.5);
    }
  });

  it('is still timber to the shader, told apart from a deck\'s', () => {
    expect(uv[2]).toBeCloseTo(UV_WOOD_FINE, 5);
    expect(Math.abs(UV_WOOD_FINE - UV_WOOD)).toBeLessThan(0.5);
    expect(UV_WOOD_FINE).toBeLessThan(UV_WOOD);
  });

  it.each(['neutral', 'female', 'male'] as const)('%s: the seam is at the back of the shipped head, not down its face', async (style) => {
    const parts = await load(`scull-puppet-${style}.glb`);
    const head = parts.find((p) => p.nodeName === 'Head_Wood')!;
    const eyes = parts.find((p) => p.nodeName === 'Head_Eyes')!;
    const across = scullPartUvs({ positions: head.positions, nodeWorld: head.nodeWorldMatrix!, nodeName: 'Head_Wood', puppet: 'puppet' })!;
    const eyeZ = worldOf(eyes, 0)[2];
    const face: number[] = [];
    for (let i = 0; i < head.positions.length / 3; i += 1) {
      const [x, , z] = worldOf(head, i);
      if (Math.abs(x) < 0.02 && Math.abs(z - eyeZ) < 0.03) face.push(across[i * 3 + 1]!);
    }
    expect(face.length).toBeGreaterThan(10);
    expect(Math.max(...face) - Math.min(...face)).toBeLessThan(0.08);
  });

  it('runs straight up', () => {
    for (let i = 0; i < turns.length; i += 1) expect(uv[i * 3]).toBeCloseTo(0.9, 5);
  });

  it('stays near parallel on the face: the veins at the chin are not pinched together', () => {
    const at = [-0.02, 0.8, -0.07, 0.02, 0.8, -0.07, -0.02, 0.95, -0.09, 0.02, 0.95, -0.09, 0, 0.9, 0.09, 0.08, 0.9, 0, -0.08, 0.9, 0];
    const face = scullPartUvs({ positions: new Float32Array(at), nodeWorld: identity, nodeName: 'Head_Wood', puppet: 'puppet' })!;
    const chin = face[4]! - face[1]!;
    const brow = face[10]! - face[7]!;
    expect(chin / brow).toBeGreaterThan(0.75);
    expect(chin / brow).toBeLessThan(1.33);
  });
});
