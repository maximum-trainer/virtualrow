/**
 * The crew palette reaches the shipped GLBs (bug found 2026-12-21).
 *
 * `CREW_SLOT_PATTERNS` once matched only `<Node>_part` names, but the
 * GLBs `scripts/build_crew.py` writes name their nodes bare (`Torso_Spine`,
 * `LeftThigh`, `Hair_Short_Cap`), and the loader passes that name on as
 * is. No node found a slot, so the picker's colours never reached the
 * rower: every crew rowed in the authored colours. The sibling contract
 * test only sampled made-up `_part` names. This one reads the real files.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CREW_PALETTE, classifyCrewSlot, tintPrimitiveColors, type CrewSlot } from '../lib/renderer/plan/crewPalette';

const BOAT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'assets', 'boat');

interface GlbJson {
  nodes?: { name?: string; mesh?: number }[];
  meshes?: { primitives: { material?: number }[] }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
}

const readGlbJson = (file: string): GlbJson => {
  const bytes = readFileSync(join(BOAT_DIR, file));
  const jsonLength = bytes.readUInt32LE(12);
  const parsed: GlbJson = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  return parsed;
};

const meshNodeNames = (file: string): string[] =>
  (readGlbJson(file).nodes ?? []).flatMap((n) => (n.mesh !== undefined && n.name !== undefined ? [n.name] : []));

/** The authored base colour (linear, as the GLB stores it) of a node's first primitive. */
const authoredColour = (file: string, name: string): number[] => {
  const json = readGlbJson(file);
  const node = (json.nodes ?? []).find((n) => n.name === name);
  const material = json.meshes?.[node?.mesh ?? -1]?.primitives[0]?.material;
  return json.materials?.[material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? [];
};

const EXPECTED: Record<CrewSlot, readonly string[]> = {
  top: ['Torso_Spine', 'Torso_Shoulders'],
  shorts: ['LeftThigh', 'RightThigh'],
  shoes: ['LeftFoot', 'RightFoot'],
  hair: ['Hair_Short_Cap', 'Hair_Short_Fringe', 'Hair_Long_Cap', 'Hair_Long_Tail', 'Hair_Long_Tie', 'Hair_Buzz_Cap', 'Hair_Bun_Cap', 'Hair_Bun_Bun'],
  hat: ['Hat_Cap_Crown', 'Hat_Cap_Brim', 'Hat_Cap_Button', 'Hat_Visor_Band', 'Hat_Visor_Brim', 'Hat_Beanie_Dome'],
};

describe('crew palette slots against the shipped GLBs', () => {
  for (const file of ['scull-male.glb', 'scull-female.glb']) {
    it(`${file}: every recoloured node finds its slot`, () => {
      const names = meshNodeNames(file);
      for (const slot of Object.keys(EXPECTED) as CrewSlot[]) {
        for (const name of EXPECTED[slot]) {
          expect(names).toContain(name);
          expect(classifyCrewSlot(name)).toBe(slot);
        }
      }
    });

    it(`${file}: the stripe, the soles and the skin keep their authored colour`, () => {
      const names = meshNodeNames(file);
      for (const name of ['Torso_Stripe', 'LeftFoot_Sole', 'RightFoot_Sole', 'Head', 'Neck', 'LeftHand', 'LeftShin', 'Hull', 'LeftOar_Blade']) {
        if (names.includes(name)) expect(classifyCrewSlot(name)).toBeUndefined();
      }
    });
  }

  // The palette holds sRGB (what the picker shows); the vertex colours are
  // linear, as the GLB authors them. A rower who never touched the picker
  // must row in exactly the authored look once the slots match.
  it('the default palette lands on the authored colours', () => {
    for (const [slot, name] of [['top', 'Torso_Spine'], ['shorts', 'LeftThigh'], ['shoes', 'LeftFoot'], ['hair', 'Hair_Short_Cap']] as const) {
      const authored = authoredColour('scull-male.glb', name);
      const tinted = tintPrimitiveColors(new Float32Array([0.5, 0.5, 0.5, 1]), slot, DEFAULT_CREW_PALETTE);
      for (let c = 0; c < 3; c += 1) expect(tinted[c]).toBeCloseTo(authored[c] ?? -1, 3);
    }
  });
});
