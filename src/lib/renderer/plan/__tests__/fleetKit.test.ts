// #713 D5a / #577 FR2, FR3 (AC9) — fleet kit and golden-ratio stroke phase.
import { describe, expect, it } from 'vitest';
import {
  GOLDEN_RATIO,
  fleetKitFor,
  fleetKitPreference,
  fleetStrokeOffsetFor,
  oarAngleFor,
} from '../fleetKit';
import { hexToRgba } from '../crewPalette';
import { TOP_PALETTE } from '../../../scene/rowerAppearance';
import { DEFAULT_ROWER_APPEARANCE, DEFAULT_SCULL_APPEARANCE } from '../../../adapters/rowerAppearanceService';

const seeds = Array.from({ length: 64 }, (_, i) => ((i + 1) * 2654435761) >>> 0);

describe('fleetStrokeOffsetFor (#577 FR3)', () => {
  it('is frac(i × φ)', () => {
    expect(fleetStrokeOffsetFor(0)).toBe(0);
    expect(fleetStrokeOffsetFor(1)).toBeCloseTo(GOLDEN_RATIO - 1, 12);
    expect(fleetStrokeOffsetFor(2)).toBeCloseTo(2 * GOLDEN_RATIO - 3, 12);
  });

  it('never puts two of an eight-boat fleet on the same beat', () => {
    const offsets = Array.from({ length: 8 }, (_, i) => fleetStrokeOffsetFor(i)).sort((a, b) => a - b);
    for (let i = 1; i < offsets.length; i += 1) expect(offsets[i]! - offsets[i - 1]!).toBeGreaterThan(0.05);
  });
});

describe('oarAngleFor (#577 FR3, AC9)', () => {
  it('is the shared phase plus (boatId × φ) mod 2π', () => {
    // 30 strokes a minute: half a stroke a second.
    expect(oarAngleFor(0, 0, 30)).toBe(0);
    expect(oarAngleFor(0, 1, 30)).toBeCloseTo(Math.PI, 12);
    expect(oarAngleFor(1, 0, 30)).toBeCloseTo(2 * Math.PI * (GOLDEN_RATIO - 1), 12);
  });

  it('stays in [0, 2π) and is periodic in the stroke', () => {
    for (const t of [0, 0.3, 7.9, 123.4]) {
      const a = oarAngleFor(3, t, 24);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(2 * Math.PI);
      expect(oarAngleFor(3, t + 60 / 24, 24)).toBeCloseTo(a, 9);
    }
  });
});

describe('fleetKitPreference (#713 D5a)', () => {
  it('is people, like a new rower, until the player is a puppet', () => {
    expect(fleetKitPreference(7).look).toBe(DEFAULT_ROWER_APPEARANCE.look);
    expect(fleetKitPreference(7, undefined, 'puppet').look).toBe('puppet');
  });

  it('is deterministic per seed', () => {
    for (const seed of seeds) expect(fleetKitPreference(seed)).toEqual(fleetKitPreference(seed));
  });

  it('varies across a fleet: several tops, hairstyles and some hats', () => {
    const kits = seeds.map((s) => fleetKitPreference(s));
    expect(new Set(kits.map((k) => k.top)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(kits.map((k) => k.hairstyle)).size).toBe(4);
    const hats = kits.filter((k) => k.hat !== 'none').length;
    expect(hats).toBeGreaterThan(seeds.length / 6);
    expect(hats).toBeLessThan(seeds.length / 2);
  });

  it('never wears the player top colour', () => {
    for (const option of TOP_PALETTE) {
      const playerTop = hexToRgba(option.hex);
      for (const seed of seeds) {
        expect(fleetKitPreference(seed, playerTop).top).not.toBe(option.id);
      }
    }
  });

  it('keeps the authored hull, riggers and looms whatever the player paints (#650)', () => {
    const authored: Partial<typeof DEFAULT_SCULL_APPEARANCE> = { ...DEFAULT_SCULL_APPEARANCE };
    delete authored.oarBlade;
    for (const seed of seeds.slice(0, 8)) expect(fleetKitPreference(seed)).toMatchObject(authored);
  });

  it('rows each club in its own blades: seeded base, pattern and accent (#1142 FR3)', () => {
    const looks = new Set(
      seeds.map((seed) => {
        const p = fleetKitPreference(seed);
        return `${p.oarBlade}/${p.bladePattern}/${p.bladeAccent}`;
      }),
    );
    expect(looks.size).toBeGreaterThan(seeds.length / 2);
    for (const seed of seeds.slice(0, 8)) {
      expect(fleetKitPreference(seed)).toEqual(fleetKitPreference(seed));
      expect(fleetKitFor(seed).bladePaint?.[0]).toBeGreaterThanOrEqual(1);
    }
  });

  it('turns into the engine palette the picker would give', () => {
    const kit = fleetKitFor(seeds[0]!);
    const pref = fleetKitPreference(seeds[0]!);
    const topHex = TOP_PALETTE.find((o) => o.id === pref.top)!.hex;
    expect(kit.top).toEqual(hexToRgba(topHex));
    expect(kit.hairstyle).toBe(pref.hairstyle);
    expect(kit.hatStyle).toBe(pref.hat);
  });
});
