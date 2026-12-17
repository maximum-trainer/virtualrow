// #1409 (RR-12) — race hull colours tell the crews apart, colour-blind or not.
import { describe, expect, it } from 'vitest';
import { HEAD_RACE_COLOURS, REGATTA_COLOURS, hexToSrgb01, raceColour } from '../lib/scene/raceColours';

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
type M = readonly (readonly [number, number, number])[];
// Machado, Oliveira & Fernandes 2009, severity 1.0, in linear RGB.
const PROTAN: M = [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]];
const DEUTAN: M = [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]];
const apply = (m: M, v: readonly number[]) => m.map((r) => Math.min(1, Math.max(0, r[0] * v[0]! + r[1] * v[1]! + r[2] * v[2]!)));
const lab = (l: readonly number[]) => {
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = (0.4124 * l[0]! + 0.3576 * l[1]! + 0.1805 * l[2]!) / 0.95047;
  const y = 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!;
  const z = (0.0193 * l[0]! + 0.1192 * l[1]! + 0.9505 * l[2]!) / 1.08883;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};
const dE = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const linear = (hex: string) => hexToSrgb01(hex).map(lin);
const minPair = (set: readonly string[], view: (l: number[]) => number[]) => {
  let m = Infinity;
  for (let i = 0; i < set.length; i += 1)
    for (let j = i + 1; j < set.length; j += 1) m = Math.min(m, dE(lab(view(linear(set[i]!))), lab(view(linear(set[j]!)))));
  return m;
};

describe('race colours (#1409 RR-12)', () => {
  it('FR1 — the six lane colours stay 20 ΔE apart with normal vision, deuteranopia and protanopia', () => {
    expect(REGATTA_COLOURS).toHaveLength(6);
    expect(minPair(REGATTA_COLOURS, (l) => l)).toBeGreaterThanOrEqual(20);
    expect(minPair(REGATTA_COLOURS, (l) => apply(DEUTAN, l))).toBeGreaterThanOrEqual(20);
    expect(minPair(REGATTA_COLOURS, (l) => apply(PROTAN, l))).toBeGreaterThanOrEqual(20);
  });

  // #1460 — on the laptop, sky blue (lane 3) and blue (lane 5) were 34 ΔE
  // apart yet read as one hue on lit hulls. Every pair of chromatic lanes
  // (chroma ≥ 20) is now at least 30° apart in CIELAB hue, and the six stay
  // 20 ΔE apart as lit hulls: shaded, flat and bright light through the
  // scene's ACES tone map, with normal vision and both colour-blind views.
  it('#1460 — no two lanes share a hue, and they stay apart on lit hulls', () => {
    const hues = REGATTA_COLOURS.map((c) => lab(linear(c)))
      .filter((l) => Math.hypot(l[1]!, l[2]!) >= 20)
      .map((l) => (Math.atan2(l[2]!, l[1]!) * 180) / Math.PI);
    for (let i = 0; i < hues.length; i += 1)
      for (let j = i + 1; j < hues.length; j += 1) {
        const d = Math.abs(hues[i]! - hues[j]!) % 360;
        expect(Math.min(d, 360 - d)).toBeGreaterThanOrEqual(30);
      }
    const aces = (x: number) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
    for (const light of [0.4, 1, 1.6]) {
      const lit = (l: number[]) => l.map((c) => aces(c * light));
      expect(minPair(REGATTA_COLOURS, lit)).toBeGreaterThanOrEqual(20);
      expect(minPair(REGATTA_COLOURS, (l) => apply(DEUTAN, lit(l)))).toBeGreaterThanOrEqual(20);
      expect(minPair(REGATTA_COLOURS, (l) => apply(PROTAN, lit(l)))).toBeGreaterThanOrEqual(20);
    }
  });

  it('FR2 — the head-race set extends the same six to twenty, all 20 ΔE apart', () => {
    expect(HEAD_RACE_COLOURS).toHaveLength(20);
    expect(HEAD_RACE_COLOURS.slice(0, 6)).toEqual([...REGATTA_COLOURS]);
    expect(new Set(HEAD_RACE_COLOURS).size).toBe(20);
    expect(minPair(HEAD_RACE_COLOURS, (l) => l)).toBeGreaterThanOrEqual(20);
  });

  it('colours a regatta crew by lane and a head-race crew by start order', () => {
    expect([1, 2, 3, 4, 5, 6].map((lane) => raceColour('regatta', { lane, startOrder: null }))).toEqual([...REGATTA_COLOURS]);
    expect(raceColour('regatta', { lane: null, startOrder: 2 })).toBeNull();
    expect(raceColour('head', { lane: null, startOrder: 19 })).toBe(HEAD_RACE_COLOURS[19]);
    expect(raceColour('head', { lane: null, startOrder: null })).toBeNull();
    expect(hexToSrgb01('#FF8000')).toEqual([1, 128 / 255, 0]);
  });
});
