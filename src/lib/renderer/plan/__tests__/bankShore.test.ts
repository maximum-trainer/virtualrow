import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { buildBankStrips } from '../bankStrip';
import { SHORE_ALBEDO, SHORE_BAND_M, SHORE_FADE_M, SHORE_WEIGHTS, WET_SAND_SHADE, WET_SOIL, bankShoreWgsl, shoreBandWeight, writeShoreWeights } from '../bankShore';
import bankWgsl from '../../passes/bank.wgsl?raw';

describe('bank shoreline band (#725 FR10)', () => {
  it('writes one-hot weights for sand, reed, gravel and rock, and zeros for grass', () => {
    const out = new Float32Array(SHORE_WEIGHTS);
    writeShoreWeights('reed', out);
    expect(Array.from(out)).toEqual([0, 1, 0, 0]);
    writeShoreWeights('grass', out);
    expect(Array.from(out)).toEqual([0, 0, 0, 0]);
    writeShoreWeights('rock', out);
    expect(Array.from(out)).toEqual([0, 0, 0, 1]);
  });

  it('carries mud below zero in the sand slot: mud under `shore-wet`, sand as before without', () => {
    const out = new Float32Array(SHORE_WEIGHTS);
    writeShoreWeights('mud', out);
    expect(Array.from(out)).toEqual([-1, 0, 0, 0]);
    expect(bankShoreWgsl()).toContain('const SHORE_WET: bool = false;');
    expect(bankShoreWgsl(true)).toContain('const SHORE_WET: bool = true;');
    expect(bankWgsl).toContain('let muddy = in.shore.x < 0.0;');
    // The mud, and sand at the water, are darker than any dry shore.
    const lum = ([r, g, b]: readonly number[]) => 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    expect(lum(SHORE_ALBEDO.mud)).toBeLessThan(lum(SHORE_ALBEDO.sand) * WET_SAND_SHADE);
  });

  it('covers the first metres of bank and fades out above them', () => {
    expect(shoreBandWeight(0)).toBe(1);
    expect(shoreBandWeight(SHORE_BAND_M)).toBe(1);
    expect(shoreBandWeight(SHORE_BAND_M + SHORE_FADE_M / 2)).toBeCloseTo(0.5, 6);
    expect(shoreBandWeight(SHORE_BAND_M + SHORE_FADE_M)).toBe(0);
  });

  it('reads sand lighter than gravel, gravel lighter than rock', () => {
    const lum = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    expect(lum(SHORE_ALBEDO.sand)).toBeGreaterThan(lum(SHORE_ALBEDO.gravel));
    expect(lum(SHORE_ALBEDO.gravel)).toBeGreaterThan(lum(SHORE_ALBEDO.rock));
  });

  it('puts each side its own biome along the strip', () => {
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -500)], false);
    const geom = buildBankStrips({
      curve,
      shoreForProgress: (t, side) => (side === 'left' ? (t < 0.5 ? 'sand' : 'grass') : 'rock'),
    });
    const shores = geom.shores!;
    const verts = geom.positions.length / 3;
    expect(shores).toHaveLength(verts * SHORE_WEIGHTS);
    const half = verts / 2;
    // The left strip comes first: its first row is sand, its last grass; the right strip is rock.
    expect(Array.from(shores.slice(0, 4))).toEqual([1, 0, 0, 0]);
    expect(Array.from(shores.slice((half - 1) * 4, half * 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(shores.slice(half * 4, half * 4 + 4))).toEqual([0, 0, 0, 1]);
  });

  it('leaves the strip without shore data when no biome is given', () => {
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -500)], false);
    expect(buildBankStrips({ curve }).shores).toBeUndefined();
  });

  it('draws the material in the band in bank.wgsl', () => {
    expect(bankShoreWgsl()).toContain('fn shoreBandWeight(shoreDist: f32) -> f32');
    expect(bankWgsl).toContain('let shoreW = vec4<f32>(abs(in.shore.x), in.shore.yzw) * shoreBandWeight(shoreDist);');
    expect(bankWgsl).toContain('@location(4) shore: vec4<f32>');
  });
});

describe('damp soil and the flattened grass tile', () => {
  it('`shore-wet` darkens the soil at the waterline and takes the orange out of it', () => {
    const [r, g, b] = WET_SOIL;
    expect(Math.max(r, g, b)).toBeLessThan(1);
    expect(b).toBeGreaterThan(r);
    expect(bankShoreWgsl(true)).toContain('const WET_SOIL: vec3<f32> = vec3<f32>(0.400, 0.460, 0.800);');
    expect(bankWgsl).toMatch(/let soil = select\(earthTex, earthTex \* mix\(WET_SOIL,.*SHORE_WET\);/);
  });
  it('`shore-wet` fills mapped sea beside the drawn water with tidal flat; without it the ground stays cut', () => {
    expect(bankWgsl).toContain('if (!SHORE_WET || shoreDist > TIDAL_FLAT_M');
    expect(bankWgsl).toMatch(/if \(SHORE_WET\) \{ col = mix\(col, SHORE_MUD .*, tidal\); \}/);
    expect(bankShoreWgsl(true)).toContain('const TIDAL_FLAT_M: f32 = 45.0;');
  });
  it('only `bank-detail` flattens the tile, whose clumps it replaces', () => {
    expect(bankWgsl).toContain('select(farTex, max(farTex, BANK_TILE_FLATTEN), BANK_DETAIL)');
  });
});
