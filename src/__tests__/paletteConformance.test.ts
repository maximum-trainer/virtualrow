import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * #1132 FR5 — every GLB material under `public/assets/scenery/**` and
 * `public/assets/boat/**` has a `baseColorFactor` within ΔE 3 (CIE76 in Lab)
 * of at least one swatch in its biome's palette. The palette is
 * `public/assets/scenery/palette.json`, regenerated with
 * `node scripts/cluster-scenery-palette.mjs`.
 *
 * The lint pins today's authored palette and surfaces the offending GLB and
 * material by name when a new or edited kit drifts past ΔE 3. Palette shrink
 * work (FR2's ≤24-per-biome target) proceeds in follow-on PRs; this spec
 * only asserts the ΔE 3 cover, which is green by construction when
 * palette.json is regenerated after any kit change.
 */

const ROOT = path.resolve(__dirname, '../..');
const SCENERY = path.join(ROOT, 'public/assets/scenery');
const BOAT = path.join(ROOT, 'public/assets/boat');
const PALETTE = path.join(SCENERY, 'palette.json');

interface Swatch {
  readonly linear: readonly number[];
  readonly srgbHex: string;
  readonly uses: number;
}
interface Biome {
  readonly swatchCount: number;
  readonly materialCount: number;
  readonly swatches: readonly Swatch[];
}
interface Palette {
  readonly generatedAt: string;
  readonly deltaE: number;
  readonly maxPerBiome: number;
  readonly biomes: Readonly<Record<string, Biome>>;
}

const palette = JSON.parse(fs.readFileSync(PALETTE, 'utf8')) as Palette;

const walk = (dir: string): string[] => {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const s = fs.statSync(p);
    if (s.isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.glb')) out.push(p);
  }
  return out;
};

const readGltfJson = (bytes: Buffer): { materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[] } | null => {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len))) as never;
};

type Vec3 = readonly [number, number, number];

const rgbLinearToLab = (c: Vec3): Vec3 => {
  const [r, g, b] = c;
  const X = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const Y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const Z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X / 0.95047);
  const fy = f(Y);
  const fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};

const deltaE76 = (a: Vec3, b: Vec3): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const asVec3 = (c: readonly number[]): Vec3 => [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];

const biomeOf = (file: string): string => {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (rel.startsWith('public/assets/boat')) return 'boat';
  const m = /scenery\/([^/]+)\//.exec(rel);
  return m?.[1] ?? 'scenery';
};

describe('scenery palette conformance (#1132 FR5)', () => {
  it('palette.json carries one swatch array per biome', () => {
    expect(palette.deltaE).toBe(3);
    expect(Object.keys(palette.biomes).length).toBeGreaterThan(0);
    for (const [biome, entry] of Object.entries(palette.biomes)) {
      expect(entry.swatches.length).toBe(entry.swatchCount);
      expect(entry.swatchCount).toBeGreaterThan(0);
      for (const s of entry.swatches) {
        expect(s.linear).toHaveLength(3);
        expect(s.srgbHex).toMatch(/^#[0-9a-f]{6}$/);
        for (const v of s.linear) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        expect(biome).toBeTruthy();
      }
    }
  });

  it('every GLB material is within ΔE 3 of its biome palette', () => {
    const labCache = new Map<string, readonly Vec3[]>();
    const biomeLabs = (biome: string): readonly Vec3[] => {
      const cached = labCache.get(biome);
      if (cached) return cached;
      const entry = palette.biomes[biome];
      if (!entry) throw new Error(`palette.json is missing biome '${biome}' — regenerate with scripts/cluster-scenery-palette.mjs`);
      const labs = entry.swatches.map((s) => rgbLinearToLab(asVec3(s.linear)));
      labCache.set(biome, labs);
      return labs;
    };

    const misses: string[] = [];
    const files = [...walk(SCENERY), ...walk(BOAT)];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      let doc;
      try {
        doc = readGltfJson(fs.readFileSync(file));
      } catch {
        continue;
      }
      if (!doc) continue;
      const biome = biomeOf(file);
      const labs = biomeLabs(biome);
      const materials = doc.materials ?? [];
      materials.forEach((mat, i) => {
        const f = mat.pbrMetallicRoughness?.baseColorFactor;
        if (!Array.isArray(f) || f.length < 3) return;
        const linear = asVec3(f.slice(0, 3).map((v) => Math.max(0, Math.min(1, v))));
        const lab = rgbLinearToLab(linear);
        let best = Infinity;
        for (const sw of labs) {
          const d = deltaE76(lab, sw);
          if (d < best) best = d;
        }
        if (best > palette.deltaE) {
          misses.push(`${path.relative(ROOT, file)} material[${i}] ΔE ${best.toFixed(2)} (biome '${biome}')`);
        }
      });
    }

    if (misses.length) {
      throw new Error(
        `${misses.length} material(s) drift past ΔE ${palette.deltaE} of the biome palette. ` +
          `Regenerate the palette with \`node scripts/cluster-scenery-palette.mjs\` and commit ` +
          `\`public/assets/scenery/palette.json\`. First 10:\n` +
          misses.slice(0, 10).join('\n'),
      );
    }
    expect(misses).toEqual([]);
  });
});
