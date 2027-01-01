import { describe, expect, it } from 'vitest';
import { DEFAULT_ROWER_APPEARANCE, sanitizeAppearance } from '../lib/adapters/rowerAppearanceService';
import { APPEARANCE_KITS, kitOf } from '../lib/scene/appearanceKits';
import { BODY_PALETTE, DECK_PALETTE, SKIN_PALETTE, TRIM_PALETTE, resolveBoatColors, resolveFigureColors } from '../lib/scene/rowerAppearance';
import { hexToRgba, paletteFromPreference, presenceAppearanceFromPreference, srgbToLinear } from '../lib/renderer/plan/crewPalette';
import { figureFor, fleetKitFor, fleetKitPreference } from '../lib/renderer/plan/fleetKit';

const apart = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const srgb = (hex: string) => hexToRgba(hex);

describe('matching kits', () => {
  it.each(APPEARANCE_KITS.map((k) => [k.id, k] as const))('%s: every colour is one the picker offers', (_id, kit) => {
    const worn = { ...DEFAULT_ROWER_APPEARANCE, ...kit.colours };
    // Sanitising swaps an id no palette has for the default.
    expect(sanitizeAppearance(worn)).toEqual(worn);
    expect(kitOf(worn)?.id).toBe(kit.id);
    expect(kitOf({ ...worn, top: worn.top === 'navy' ? 'red' : 'navy' })).toBeUndefined();
  });

  it.each(APPEARANCE_KITS.map((k) => [k.id, k] as const))('%s: the trim shows on the shirt, and the shirt on the figure', (_id, kit) => {
    const p = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, ...kit.colours });
    const top = [srgbToLinear(p.top[0]), srgbToLinear(p.top[1]), srgbToLinear(p.top[2])];
    expect(apart(p.trim!, top)).toBeGreaterThan(0.15);
    expect(apart(p.body!, top)).toBeGreaterThan(0.05);
  });

  it('brings its own blades, whatever they matched before', () => {
    const matched = { ...DEFAULT_ROWER_APPEARANCE, hat: 'cap' as const, bladeMatch: 'hat' as const };
    for (const kit of APPEARANCE_KITS) {
      const worn = { ...matched, ...kit.colours };
      expect(resolveBoatColors(worn).oarBlade, kit.id).toBe(resolveBoatColors({ ...worn, hat: 'none', bladeMatch: 'own' }).oarBlade);
      expect(kitOf({ ...worn, bladeMatch: 'hat' }), kit.id).toBeUndefined();
    }
  });

  it('starts from the first, which is the look as built', () => {
    expect(kitOf(DEFAULT_ROWER_APPEARANCE)).toBeUndefined(); // the hat colour differs until a hat is worn
    expect(APPEARANCE_KITS[0]!.colours.body).toBe(DEFAULT_ROWER_APPEARANCE.body);
    expect(APPEARANCE_KITS[0]!.colours.trim).toBe(DEFAULT_ROWER_APPEARANCE.trim);
  });
});

describe('the figure\u2019s colours', () => {
  it.each(BODY_PALETTE.map((b) => [b.id, b] as const))('%s: its joints show', (_id, body) => {
    expect(apart(srgb(body.hex), srgb(body.joints))).toBeGreaterThan(0.25);
  });

  it('an old stored choice gets the default figure and trim', () => {
    const old: Partial<typeof DEFAULT_ROWER_APPEARANCE> = { ...DEFAULT_ROWER_APPEARANCE };
    delete old.body;
    delete old.trim;
    expect(sanitizeAppearance(old)).toEqual(DEFAULT_ROWER_APPEARANCE);
    expect(resolveFigureColors({ look: 'puppet', body: 'nope', skin: 'nope', trim: 'nope', deck: 'nope' })).toEqual({ body: BODY_PALETTE[0]!.hex, joints: BODY_PALETTE[0]!.joints, trim: TRIM_PALETTE[0]!.hex, deck: DECK_PALETTE[0]!.hex });
  });

  it('others row in timbers of their own, the same one every frame', () => {
    const bodies = new Set(Array.from({ length: 40 }, (_, i) => fleetKitPreference(i * 7919).body));
    expect(bodies.size).toBeGreaterThan(4);
    expect(figureFor(77, 'puppet')).toBe(figureFor(77, 'puppet'));
    expect(figureFor(77, 'puppet').body).toBeDefined();
  });
});

describe('two looks: a puppet of wood, a person of skin', () => {
  it('each keeps its own tone, so changing the look and back loses nothing', () => {
    const tones = { body: 'walnut', skin: 'brown', trim: 'white', deck: 'cedar' };
    expect(resolveFigureColors({ look: 'puppet', ...tones }).body).toBe(BODY_PALETTE.find((o) => o.id === 'walnut')!.hex);
    expect(resolveFigureColors({ look: 'human', ...tones }).body).toBe(SKIN_PALETTE.find((o) => o.id === 'brown')!.hex);
  });

  it('skin tones run from light to dark, in steps one can see', () => {
    const light = SKIN_PALETTE.map((o) => { const c = srgb(o.hex); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; });
    for (let i = 1; i < light.length; i += 1) expect(light[i - 1]! - light[i]!, SKIN_PALETTE[i]!.id).toBeGreaterThan(0.03);
    expect(SKIN_PALETTE.length).toBeGreaterThanOrEqual(8);
  });

  it('a retired figure becomes the neutral puppet', () => {
    expect(sanitizeAppearance({ ...DEFAULT_ROWER_APPEARANCE, figure: 'wood', look: 'felt', skin: 'x', deck: 'x', legs: 'x', sleeves: 'x', bladeMatch: 'x' })).toEqual(DEFAULT_ROWER_APPEARANCE);
  });

  it('the others row in the player\u2019s look, in tones of their own', () => {
    for (const look of ['puppet', 'human'] as const) {
      const palette = look === 'human' ? SKIN_PALETTE : BODY_PALETTE;
      const hexes = palette.map((o) => paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, look, body: o.id, skin: o.id }).body);
      for (const seed of [3, 77, 991]) {
        const kit = fleetKitFor(seed, undefined, look);
        expect(kit.look).toBe(look);
        expect(hexes).toContainEqual(kit.body);
        expect(figureFor(seed, look)).toMatchObject({ look, body: kit.body });
      }
    }
  });
});

describe('blades that match the hat', () => {
  const pick = { ...DEFAULT_ROWER_APPEARANCE, oarBlade: 'sunburst', top: 'teal', hatColor: 'cream' };
  it('take its colour when one is worn, the top\u2019s when none is, and their own unless asked', () => {
    expect(resolveBoatColors({ ...pick, hat: 'cap' }).oarBlade).toBe('#F0B429');
    expect(resolveBoatColors({ ...pick, hat: 'cap', bladeMatch: 'hat' }).oarBlade).toBe('#EFE3C8');
    expect(resolveBoatColors({ ...pick, hat: 'none', bladeMatch: 'hat' }).oarBlade).toBe('#17706F');
  });
  it('and other rowers see the same', () => {
    const boat = presenceAppearanceFromPreference({ ...pick, hat: 'cap', bladeMatch: 'hat' }, 'female').boat!;
    expect(boat.blade[0]).toBeCloseTo(0xef / 255, 3);
  });
});
