import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error — build scripts, plain ESM with no types.
import { ROLE_CAPPED_BIOMES, keepsColourByRole, kitBiomeOf } from '../../scripts/snap-scenery-palette.mjs';
// @ts-expect-error — build scripts, plain ESM with no types.
import { NON_TREE_IDS } from '../../scripts/tag-leaf-materials.mjs';

/**
 * #1132 FR5 — every GLB material under `public/assets/scenery/**` and
 * `public/assets/boat/**` has a `baseColorFactor` within ΔE 3 (CIE76 in Lab)
 * of at least one swatch in its biome's palette. The palette is
 * `public/assets/scenery/palette.json`, regenerated with
 * `node scripts/cluster-scenery-palette.mjs`.
 *
 * The lint pins today's authored palette and surfaces the offending GLB and
 * material by name when a new or edited kit drifts past ΔE 3.
 *
 * FR2's ≤24 swatches per biome is a hard gate (maintainer, 12-12) for every biome
 * except tier-e, whose trees are capped by role (leaf / bark / trunk) and
 * keep their species colours. `scripts/snap-scenery-palette.mjs` (in
 * `build:assets`) holds the kits to it.
 */

const ROOT = path.resolve(__dirname, '../..');
const SCENERY = path.join(ROOT, 'public/assets/scenery');
const BOAT = path.join(ROOT, 'public/assets/boat');
const PALETTE = path.join(SCENERY, 'palette.json');
/**
 * Kit models served from outside `scenery/`: the flag-gated variants under
 * `backdrop/`, the building sets under `buildings/`, the card trees under
 * `flora/tree-cards/`. Moving a model into another folder must not take it
 * out of its biome's rules, so each is held to the biome its kit id names.
 */
const VARIANT_ROOTS = ['backdrop', 'buildings', 'flora/tree-cards'].map((d) => path.join(ROOT, 'public/assets', d));
const variantFiles = (): { file: string; biome: string }[] =>
  VARIANT_ROOTS.flatMap((dir) => walk(dir))
    .map((file) => ({ file, biome: (kitBiomeOf as (f: string) => string | null)(file) ?? '' }))
    .filter((v) => v.biome !== '');
/** A leaf card: a leaf part drawn through the card atlas. Its colour is the crown's leaf tone, not a swatch. */
const isLeafCard = (m: GltfMaterial): boolean => /^leaf:/.test(m.name ?? '') && m.pbrMetallicRoughness?.baseColorTexture !== undefined;
const keepsByRole = keepsColourByRole as (name: string | undefined) => boolean;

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

/** Biomes capped by role, not by swatch count (maintainer, 12-12): trees keep species colours. */
const ROLE_CAPPED: readonly string[] = ROLE_CAPPED_BIOMES as string[];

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

interface GltfMaterial {
  name?: string;
  extras?: { leaf?: unknown };
  pbrMetallicRoughness?: {
    baseColorFactor?: number[];
    baseColorTexture?: unknown;
    metallicFactor?: number;
    roughnessFactor?: number;
  };
}

const readGltfJson = (bytes: Buffer): { materials?: GltfMaterial[] } | null => {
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

  it('every biome but tier-e holds 24 swatches or fewer (#1132 FR2, hard cap)', () => {
    const over = Object.entries(palette.biomes)
      .filter(([biome, entry]) => !ROLE_CAPPED.includes(biome) && entry.swatchCount > palette.maxPerBiome)
      .map(([biome, entry]) => `${biome}: ${entry.swatchCount}`);
    expect(palette.maxPerBiome).toBe(24);
    expect(over, 'run node scripts/snap-scenery-palette.mjs, then cluster-scenery-palette.mjs').toEqual([]);
  });

  it('every tier-e material has a role: a tagged tree part or non-tree ground cover', () => {
    const untagged: string[] = [];
    for (const file of walk(path.join(SCENERY, 'tier-e'))) {
      const id = path.basename(file).replace(/(\.lod1|\.lod0_hq|\.far)?\.glb$/, '');
      if (NON_TREE_IDS.includes(id)) continue;
      for (const m of readGltfJson(fs.readFileSync(file))?.materials ?? []) {
        if (!/^(leaf|bark|trunk):/.test(m.name ?? '')) untagged.push(`${path.basename(file)} ${m.name ?? '(unnamed)'}`);
      }
    }
    expect(untagged).toEqual([]);
  });

  it('distant landscape (tier-f) carries no texture: no halftone on the hills (#1132 FR3)', () => {
    const textured = walk(path.join(SCENERY, 'tier-f')).filter((file) =>
      (readGltfJson(fs.readFileSync(file))?.materials ?? []).some((m) => m.pbrMetallicRoughness?.baseColorTexture),
    );
    expect(textured.map((f) => path.basename(f))).toEqual([]);
  });

  it('scenery metalness is binary and dielectric roughness is in [0.4, 1] (#1132 guide)', () => {
    const bad: string[] = [];
    for (const file of walk(SCENERY)) {
      for (const m of readGltfJson(fs.readFileSync(file))?.materials ?? []) {
        const pbr = m.pbrMetallicRoughness ?? {};
        const metal = pbr.metallicFactor;
        const rough = pbr.roughnessFactor ?? 1;
        if (metal !== 0 && metal !== 1) bad.push(`${path.relative(ROOT, file)} ${m.name ?? ''} metallic ${String(metal)}`);
        else if (metal === 0 && (rough < 0.4 || rough > 1)) bad.push(`${path.relative(ROOT, file)} ${m.name ?? ''} roughness ${rough}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });
});

describe('kit models served from outside scenery/ keep their biome rules', () => {
  const nearestDeltaE = (biome: string, colour: readonly number[]): number => {
    const entry = palette.biomes[biome];
    if (!entry) return Infinity;
    const lab = rgbLinearToLab(asVec3(colour.map((v) => Math.max(0, Math.min(1, v)))));
    return Math.min(...entry.swatches.map((sw) => deltaE76(lab, rgbLinearToLab(asVec3(sw.linear)))));
  };

  it('finds the variants, each with the biome its kit id names', () => {
    const found = variantFiles();
    expect(found.length).toBeGreaterThan(400);
    expect(new Set(found.map((v) => v.biome))).toEqual(new Set(['tier-a', 'tier-c', 'tier-d-osm', 'tier-e', 'tier-f']));
  });

  it('every colour but a tree part is within ΔE 3 of its biome palette', () => {
    const misses: string[] = [];
    for (const { file, biome } of variantFiles()) {
      for (const [i, m] of (readGltfJson(fs.readFileSync(file))?.materials ?? []).entries()) {
        const f = m.pbrMetallicRoughness?.baseColorFactor;
        // Tree parts keep their species colours by role, as tier-e's do (maintainer, 12-12).
        if (!Array.isArray(f) || f.length < 3 || keepsByRole(m.name)) continue;
        const de = nearestDeltaE(biome, f);
        if (de > palette.deltaE) misses.push(`${path.relative(ROOT, file)} material[${i}] ${m.name ?? ''} ΔE ${de.toFixed(2)} (biome '${biome}')`);
      }
    }
    expect(misses, 'run node scripts/snap-scenery-palette.mjs').toEqual([]);
  });

  it('a tier-f model carries no texture wherever it is served from, but for its leaf cards (#1132 FR3)', () => {
    // The rule keeps halftone off the hills. A leaf card is foliage: the
    // tree lines' cards (`treeline-cards`, `woodhill-cards`) draw their
    // leaves through the card atlas, and nothing else may.
    const textured: string[] = [];
    for (const { file, biome } of variantFiles()) {
      if (biome !== 'tier-f') continue;
      for (const m of readGltfJson(fs.readFileSync(file))?.materials ?? []) {
        if (m.pbrMetallicRoughness?.baseColorTexture && !isLeafCard(m)) textured.push(`${path.relative(ROOT, file)} ${m.name ?? ''}`);
      }
    }
    expect(textured).toEqual([]);
  });

  it('their metalness is binary and dielectric roughness is in [0.4, 1] (#1132 guide)', () => {
    const bad: string[] = [];
    for (const { file } of variantFiles()) {
      for (const m of readGltfJson(fs.readFileSync(file))?.materials ?? []) {
        const pbr = m.pbrMetallicRoughness ?? {};
        const metal = pbr.metallicFactor;
        const rough = pbr.roughnessFactor ?? 1;
        if (metal !== 0 && metal !== 1) bad.push(`${path.relative(ROOT, file)} ${m.name ?? ''} metallic ${String(metal)}`);
        else if (metal === 0 && (rough < 0.4 || rough > 1)) bad.push(`${path.relative(ROOT, file)} ${m.name ?? ''} roughness ${rough}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('the leaf-card exception covers only textured leaf parts', () => {
    expect(isLeafCard({ name: 'leaf:treeline-0', pbrMetallicRoughness: { baseColorTexture: {} } })).toBe(true);
    expect(isLeafCard({ name: 'leaf:core', pbrMetallicRoughness: {} })).toBe(false);
    expect(isLeafCard({ name: 'mat_0', pbrMetallicRoughness: { baseColorTexture: {} } })).toBe(false);
  });
});
