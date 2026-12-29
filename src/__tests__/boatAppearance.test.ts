// #650 — scull colour slots: storage (FR3, D7-a), engine palette (FR5, FR8)
// and the GLB contract (AC2, AC3, AC6).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BOAT_SLOTS,
  BOAT_SLOT_PALETTE,
  classifyBoatSlot,
} from '../lib/scene/rowerAppearance';
import {
  createLocalStorageRowerAppearanceService,
  DEFAULT_ROWER_APPEARANCE,
  DEFAULT_SCULL_APPEARANCE,
  ROWER_APPEARANCE_STORAGE_KEY,
  ROWER_APPEARANCE_V1_STORAGE_KEY,
  sanitizeAppearance,
} from '../lib/adapters/rowerAppearanceService';
import {
  boatHexToRgba,
  classifyPaintSlot,
  DEFAULT_CREW_PALETTE,
  paletteFromPreference,
  tintPrimitiveColors,
} from '../lib/renderer/plan/crewPalette';

/** Node name → linear baseColorFactor, from a GLB's JSON chunk. */
const glbNodeColours = (file: string): Map<string, number[]> => {
  const bytes = readFileSync(join(process.cwd(), 'public/assets/boat', file));
  const len = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + len).toString('utf8')) as {
    nodes: { name?: string; mesh?: number }[];
    meshes: { primitives: { material?: number }[] }[];
    materials: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  };
  const out = new Map<string, number[]>();
  for (const node of json.nodes) {
    if (!node.name || node.mesh === undefined) continue;
    const material = json.meshes[node.mesh]!.primitives[0]?.material;
    const colour = material === undefined ? undefined : json.materials[material]?.pbrMetallicRoughness?.baseColorFactor;
    if (colour) out.set(node.name, colour);
  }
  return out;
};

describe('boat slots in the scull GLBs (#650 AC2, AC3)', () => {
  for (const file of ['scull-male.glb', 'scull-female.glb']) {
    it(`${file}: every boat slot matches at least one node, and nothing else`, () => {
      const nodes = glbNodeColours(file);
      for (const slot of BOAT_SLOTS) {
        expect([...nodes.keys()].some((n) => classifyBoatSlot(n) === slot), slot).toBe(true);
      }
      // Gates, collars, seat and crew stay out of the boat slots.
      for (const n of ['LeftGate', 'LeftOar_Collar', 'Seat_Pan', 'Cockpit']) {
        if (nodes.has(n)) expect(classifyBoatSlot(n), n).toBeUndefined();
      }
      expect(classifyPaintSlot('Torso_Spine_part')).toBe('top');
      expect(classifyPaintSlot('LeftOar_Blade')).toBe('oarBlade');
    });

    it(`${file}: the default boat palette reproduces the authored colours (#650 FR8, AC6)`, () => {
      const nodes = glbNodeColours(file);
      const palette = paletteFromPreference(DEFAULT_ROWER_APPEARANCE);
      for (const [name, authored] of nodes) {
        const slot = classifyBoatSlot(name);
        if (!slot) continue;
        const drawn = palette[slot]!;
        for (let c = 0; c < 3; c += 1) expect(drawn[c], `${name}[${c}]`).toBeCloseTo(authored[c]!, 3);
      }
    });
  }
});

describe('boat palettes (#650 FR7 / D9-a)', () => {
  it('eight or more named options per slot, the authored colour first', () => {
    for (const slot of BOAT_SLOTS) {
      const options = BOAT_SLOT_PALETTE[slot];
      expect(options.length, slot).toBeGreaterThanOrEqual(8);
      expect(new Set(options.map((o) => o.id)).size, slot).toBe(options.length);
      expect(DEFAULT_SCULL_APPEARANCE[slot]).toBe(options[0]!.id);
    }
  });

  it('decodes a pick from sRGB to linear for the engine', () => {
    expect(boatHexToRgba('#FFFFFF')).toEqual([1, 1, 1, 1]);
    expect(boatHexToRgba('#000000')).toEqual([0, 0, 0, 1]);
    expect(boatHexToRgba('#808080')[0]).toBeCloseTo(0.2158, 3);
  });

  it('the engine palette carries a non-default pick, and the crew default leaves the boat alone', () => {
    const palette = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, hull: 'club-red' });
    expect(palette.hull).toEqual(boatHexToRgba('#B5212F'));
    const authored = new Float32Array([0.5, 0.5, 0.5, 1]);
    expect(tintPrimitiveColors(authored, 'hull', DEFAULT_CREW_PALETTE)).toBe(authored);
    expect(Array.from(tintPrimitiveColors(authored, 'hull', palette)).slice(0, 3)).toEqual(
      Array.from(new Float32Array(palette.hull!.slice(0, 3))),
    );
  });
});

describe('appearance storage v2 (#650 FR3, D7-a, AC2)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('stores under the v2 key', () => {
    expect(ROWER_APPEARANCE_STORAGE_KEY).toBe('virtualrow:appearance:v2');
    const service = createLocalStorageRowerAppearanceService();
    service.write({ ...DEFAULT_ROWER_APPEARANCE, oarBlade: 'purple' });
    expect(JSON.parse(localStorage.getItem(ROWER_APPEARANCE_STORAGE_KEY)!).oarBlade).toBe('purple');
  });

  it('lifts a v1 payload onto v2 once, keeping the rower and defaulting the boat', () => {
    localStorage.setItem(
      ROWER_APPEARANCE_V1_STORAGE_KEY,
      JSON.stringify({ top: 'red', shorts: 'forest', shoes: 'white', hair: 'blond', hairstyle: 'bun', hat: 'cap', hatColor: 'navy' }),
    );
    const read = createLocalStorageRowerAppearanceService().read();
    expect(read).toEqual({
      top: 'red',
      shorts: 'forest',
      shoes: 'white',
      hair: 'blond',
      hairstyle: 'bun',
      hat: 'cap',
      hatColor: 'navy',
      ...DEFAULT_SCULL_APPEARANCE,
      bladePattern: 'plain',
      bladeAccent: 'white',
      body: 'beech',
      trim: 'white',
      figure: 'neutral',
      look: 'puppet',
      skin: 'medium',
      sleeves: 'short',
      legs: 'shorts',
      deck: 'cedar',
      bladeMatch: 'own',
    });
    expect(localStorage.getItem(ROWER_APPEARANCE_V1_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(ROWER_APPEARANCE_STORAGE_KEY)!)).toEqual(read);
  });

  it('keeps a known blade pattern and accent, and defaults anything else (#1142 FR3)', () => {
    expect(sanitizeAppearance({ ...DEFAULT_ROWER_APPEARANCE, bladePattern: 'quartered', bladeAccent: 'sunburst' })).toMatchObject({
      bladePattern: 'quartered',
      bladeAccent: 'sunburst',
    });
    expect(sanitizeAppearance({ ...DEFAULT_ROWER_APPEARANCE, bladePattern: 'tartan', bladeAccent: 'mauve' })).toMatchObject({
      bladePattern: 'plain',
      bladeAccent: 'white',
    });
    // A stored v2 choice from before #1142 has neither: a plain blade.
    const older: Partial<typeof DEFAULT_ROWER_APPEARANCE> = { ...DEFAULT_ROWER_APPEARANCE };
    delete older.bladePattern;
    delete older.bladeAccent;
    expect(sanitizeAppearance(older)).toMatchObject({ bladePattern: 'plain', bladeAccent: 'white' });
  });

  it('defaults an unknown boat id per slot', () => {
    const result = sanitizeAppearance({ ...DEFAULT_ROWER_APPEARANCE, hull: 'tartan', riggers: 'gold' });
    expect(result.hull).toBe(DEFAULT_SCULL_APPEARANCE.hull);
    expect(result.riggers).toBe('gold');
  });
});
