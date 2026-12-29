/**
 * Vitest for the engine-side crew-palette plan module (#578 FR2).
 *
 * The engine reads this to decide which primitive is a picker slot and
 * to build a tinted vertex-colour buffer. Pure maths; no GPU; no DOM.
 */

import { describe, expect, it } from 'vitest';
import {
  classifyCrewSlot,
  CREW_SLOT_PATTERNS,
  DEFAULT_CREW_PALETTE,
  flatPrimitiveColors,
  hexToRgba,
  isCrewNodeVisible,
  paletteFromPreference,
  withRaceHull,
  tintPrimitiveColors,
  type CrewPalette,
  rowerSceneKey,
} from '../crewPalette';
import { DEFAULT_ROWER_APPEARANCE } from '../../../adapters/rowerAppearanceService';

describe('crewPalette classifyCrewSlot', () => {
  it('matches top and shorts on the authored node names', () => {
    expect(classifyCrewSlot('Torso_Spine_part')).toBe('top');
    expect(classifyCrewSlot('Torso_Shoulders_part')).toBe('top');
    expect(classifyCrewSlot('LeftThigh_part')).toBe('shorts');
    expect(classifyCrewSlot('RightThigh_part')).toBe('shorts');
  });

  it('matches shoes left and right', () => {
    expect(classifyCrewSlot('LeftFoot_part')).toBe('shoes');
    expect(classifyCrewSlot('RightFoot_part')).toBe('shoes');
  });

  it('matches Phase 1 Hair_part and Phase 2 hairstyle siblings', () => {
    expect(classifyCrewSlot('Hair_part')).toBe('hair');
    expect(classifyCrewSlot('Hair_Short_part')).toBe('hair');
    expect(classifyCrewSlot('Hair_Long_Strands_part')).toBe('hair');
    expect(classifyCrewSlot('Hair_Bun_Band_part')).toBe('hair');
  });

  it('matches the three Phase 2 hat variants', () => {
    expect(classifyCrewSlot('Hat_Cap_part')).toBe('hat');
    expect(classifyCrewSlot('Hat_Visor_Brim_part')).toBe('hat');
    expect(classifyCrewSlot('Hat_Beanie_part')).toBe('hat');
  });

  it('returns undefined for nodes outside the picker', () => {
    expect(classifyCrewSlot('HullBody')).toBeUndefined();
    expect(classifyCrewSlot('LeftOar')).toBeUndefined();
    expect(classifyCrewSlot('Head_part')).toBeUndefined();
    expect(classifyCrewSlot('')).toBeUndefined();
  });
});

describe('crewPalette hexToRgba', () => {
  it('parses a 6-digit hex into channels in [0, 1]', () => {
    const [r, g, b, a] = hexToRgba('#1E3A5F');
    expect(r).toBeCloseTo(30 / 255, 5);
    expect(g).toBeCloseTo(58 / 255, 5);
    expect(b).toBeCloseTo(95 / 255, 5);
    expect(a).toBe(1);
  });

  it('expands a 3-digit hex', () => {
    const [r, g, b] = hexToRgba('#f00');
    expect(r).toBe(1);
    expect(g).toBe(0);
    expect(b).toBe(0);
  });

  it('falls back to white on malformed input (sanitiser upstream)', () => {
    expect(Array.from(hexToRgba('nope'))).toEqual([1, 1, 1, 1]);
    expect(Array.from(hexToRgba('#zzzzzz'))).toEqual([1, 1, 1, 1]);
    expect(Array.from(hexToRgba('#1E3A'))).toEqual([1, 1, 1, 1]);
  });
});

describe('crewPalette tintPrimitiveColors', () => {
  const palette: CrewPalette = {
    ...DEFAULT_CREW_PALETTE,
    top: [1, 0, 0, 1],
  };

  it('replaces every vertex RGB with the slot colour, preserving alpha', () => {
    const authored = new Float32Array([
      0.2, 0.3, 0.4, 0.5, // vertex 0
      0.6, 0.7, 0.8, 0.9, // vertex 1
    ]);
    const out = tintPrimitiveColors(authored, 'top', palette);
    expect(out[0]).toBe(1);
    expect(out[1]).toBe(0);
    expect(out[2]).toBe(0);
    expect(out[3]).toBeCloseTo(0.5, 5); // alpha preserved (Float32 ok)
    expect(out[4]).toBe(1);
    expect(out[5]).toBe(0);
    expect(out[6]).toBe(0);
    expect(out[7]).toBeCloseTo(0.9, 5);
  });

  it('does not mutate the input buffer', () => {
    const authored = new Float32Array([0.2, 0.3, 0.4, 1]);
    const snapshot = Array.from(authored);
    tintPrimitiveColors(authored, 'top', palette);
    expect(Array.from(authored)).toEqual(snapshot);
  });
});

describe('crewPalette flatPrimitiveColors', () => {
  it('fills every vertex with the slot RGB and alpha=1', () => {
    const palette: CrewPalette = { ...DEFAULT_CREW_PALETTE, hair: [0.5, 0.25, 0.125, 1] };
    const out = flatPrimitiveColors(2, 'hair', palette);
    expect(out.length).toBe(8);
    expect(Array.from(out)).toEqual([0.5, 0.25, 0.125, 1, 0.5, 0.25, 0.125, 1]);
  });
});

describe('crewPalette paletteFromPreference', () => {
  it('builds a palette from the cold-start default preference', () => {
    const palette = paletteFromPreference(DEFAULT_ROWER_APPEARANCE);
    // The default is navy top; red brick / sage / etc. shouldn't appear.
    expect(palette.top[0]).toBeLessThan(0.5);
    expect(palette.top[2]).toBeGreaterThan(palette.top[0]); // blue dominant
    expect(palette.top[3]).toBe(1);
  });

  it('tracks a changed top colour', () => {
    const red = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, top: 'red' });
    expect(red.top[0]).toBeGreaterThan(0.7);
    expect(red.top[1]).toBeLessThan(0.3);
    expect(red.top[2]).toBeLessThan(0.3);
  });
});

describe('crewPalette CREW_SLOT_PATTERNS', () => {
  it('mirrors every key the pre-#542 path recoloured', () => {
    // The SLOT_NODE_PATTERNS in rowerAppearance.ts has exactly these
    // five keys; a build that renames one has to land in both.
    expect(Object.keys(CREW_SLOT_PATTERNS).sort()).toEqual([
      'hair',
      'hat',
      'shoes',
      'shorts',
      'top',
    ]);
  });
});

describe('crewPalette isCrewNodeVisible (#672)', () => {
  it('shows only the chosen hairstyle sibling', () => {
    const palette = { ...DEFAULT_CREW_PALETTE, hairstyle: 'long' as const };
    expect(isCrewNodeVisible('Hair_Long_Cap_part', palette)).toBe(true);
    expect(isCrewNodeVisible('Hair_Long_Tail_part', palette)).toBe(true);
    expect(isCrewNodeVisible('Hair_Short_Cap_part', palette)).toBe(false);
    expect(isCrewNodeVisible('Hair_Buzz_Cap_part', palette)).toBe(false);
    expect(isCrewNodeVisible('Hair_Bun_Bun_part', palette)).toBe(false);
  });

  it('hides every hat when the hat is none, and shows only the chosen one otherwise', () => {
    expect(isCrewNodeVisible('Hat_Cap_Crown_part', DEFAULT_CREW_PALETTE)).toBe(false);
    expect(isCrewNodeVisible('Hat_Visor_Band_part', DEFAULT_CREW_PALETTE)).toBe(false);
    const visor = { ...DEFAULT_CREW_PALETTE, hatStyle: 'visor' as const };
    expect(isCrewNodeVisible('Hat_Visor_Band_part', visor)).toBe(true);
    expect(isCrewNodeVisible('Hat_Visor_Brim_part', visor)).toBe(true);
    expect(isCrewNodeVisible('Hat_Cap_Brim_part', visor)).toBe(false);
    expect(isCrewNodeVisible('Hat_Beanie_Dome_part', visor)).toBe(false);
  });

  it('defaults to short hair and no hat', () => {
    expect(DEFAULT_CREW_PALETTE.hairstyle).toBe('short');
    expect(DEFAULT_CREW_PALETTE.hatStyle).toBe('none');
    expect(isCrewNodeVisible('Hair_Short_Fringe_part', DEFAULT_CREW_PALETTE)).toBe(true);
  });

  it('never hides the body, boat or an unnamed primitive', () => {
    for (const name of ['Head_part', 'Head_Eyes_part', 'LeftHand_part', 'Hull_part', 'LeftOar', undefined]) {
      expect(isCrewNodeVisible(name, DEFAULT_CREW_PALETTE)).toBe(true);
    }
  });

  it('carries the hairstyle and hat through paletteFromPreference', () => {
    const palette = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, hairstyle: 'bun', hat: 'beanie' });
    expect(palette.hairstyle).toBe('bun');
    expect(palette.hatStyle).toBe('beanie');
  });
});

// #1142 FR3 / FR4 — the boat travels with the rower, and comes back as the same paint.
describe('club blades over presence (#1142)', () => {
  it('publishes the hull and club blades, and a peer paints exactly what was published', async () => {
    const { presenceAppearanceFromPreference, crewPaletteFromPresence, paletteFromPreference, srgbToLinear } = await import(
      '../crewPalette'
    );
    const { DEFAULT_ROWER_APPEARANCE } = await import('../../../adapters/rowerAppearanceService');
    const { packSrgb, hexToSrgb } = await import('../../../domain/bladePattern');
    const pref = {
      ...DEFAULT_ROWER_APPEARANCE,
      hull: 'racing-green',
      oarBlade: 'racing-green',
      bladePattern: 'tipBand' as const,
      bladeAccent: 'white',
    };
    const sent = presenceAppearanceFromPreference(pref, 'female');
    expect(sent.crew).toBe('female');
    // The build chosen is the rower the others see; the neutral one leaves it to the crew.
    expect(presenceAppearanceFromPreference({ ...pref, figure: 'female' }, 'male').crew).toBe('female');
    expect(presenceAppearanceFromPreference({ ...pref, figure: 'male' }, 'female').crew).toBe('male');
    expect(sent.boat).toEqual({
      hull: hexToSrgb('#1F4D35'),
      blade: hexToSrgb('#1F4D35'),
      bladeAccent: hexToSrgb('#F2F2F0'),
      bladePattern: 'tipBand',
    });
    const seen = crewPaletteFromPresence(sent);
    expect(seen.bladePaint).toEqual([2, packSrgb(hexToSrgb('#1F4D35')), packSrgb(hexToSrgb('#F2F2F0')), 0]);
    expect(seen.bladePaint).toEqual(paletteFromPreference(pref).bladePaint);
    expect(seen.hull![0]).toBeCloseTo(srgbToLinear(0x1f / 255), 6);
    // An unknown pattern from a newer client draws plain, not nothing.
    expect(crewPaletteFromPresence({ ...sent, boat: { ...sent.boat!, bladePattern: 'tartan' } }).bladePaint![0]).toBe(1);
    // No boat sent (an older client): the engine keeps its fallback.
    const older = { ...sent };
    delete older.boat;
    expect(crewPaletteFromPresence(older).bladePaint).toBeUndefined();
  });
});

describe('who a scene is built for', () => {
  const palette = (patch: object) => paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, ...patch });
  it('changes with the build and the look, not with colours or clothes', () => {
    const built = palette({});
    expect(rowerSceneKey(palette({ top: 'red', sleeves: 'long', hat: 'cap' }))).toBe(rowerSceneKey(built));
    expect(rowerSceneKey(palette({ look: 'puppet' }))).not.toBe(rowerSceneKey(built));
    expect(rowerSceneKey(palette({ figure: 'female' }))).not.toBe(rowerSceneKey(built));
  });
  it('a palette that does not say is the default rower', () => {
    expect(rowerSceneKey({})).toBe(rowerSceneKey(palette({})));
  });
});

describe('withRaceHull (#1409 RR-12 FR5)', () => {
  it('paints my hull my lane colour in a race and leaves the rest of the kit', () => {
    const p = paletteFromPreference(DEFAULT_ROWER_APPEARANCE);
    const raced = withRaceHull(p, '#FFFFFF');
    expect(raced.hull).toEqual([1, 1, 1, 1]);
    expect(raced.top).toEqual(p.top);
    expect(withRaceHull(p, null)).toBe(p);
  });
});
