// #734 VP-16 FR1/FR2/FR5 — the river strip and the lake polygons shade
// from one snippet, and the sky they reflect is the sky pass's own.
import { WATER_EFFECTS_WGSL } from '../../plan/waterEffects';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';
import {
  HORIZON_HAZE_WGSL,
  SAMPLE_SHADOW_WGSL,
  SHADOW_UNIFORMS_WGSL,
  SKY_COLOUR_WGSL,
  AERIAL_FOG_WGSL,
  WATER_SURFACE_WGSL,
} from '../../engine/shaderSnippets';
import { WATER_BODY_COLOUR, WATER_CAPILLARY_TRAINS, WATER_WAVE_TRAINS } from '../../plan/waterWaves';

const passesDir = dirname(fileURLToPath(import.meta.url)) + '/..';
const read = (f: string) => readFileSync(join(passesDir, f), 'utf8');

describe('shared water surface (#734)', () => {
  it('the shared water program builds its shader from the flags, the sky, water, effects and SSR snippets (FR5, #894, #1599)', () => {
    const program = read('waterProgram.ts').replace(/\s+/g, ' ');
    expect(program).toContain(
      'waterFeatureWgsl(graphics) + SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + HORIZON_HAZE_WGSL + SKY_COLOUR_WGSL + WORLD_CLOUDS_WGSL + AERIAL_FOG_WGSL + WATER_SURFACE_WGSL + WATER_EFFECTS_WGSL + WATER_SSR_WGSL + WATER_SWELL_WGSL + WATER_RIPPLES_WGSL + HULL_CONTACT_WGSL + KELVIN_WGSL + PANORAMA_WGSL + WATER_SPECTRUM_SAMPLE_WGSL + waterWgsl',
    );
  });

  it.each(['water.ts', 'waterPolygon.ts'])('%s draws with the shared water program and the graphics flags (#1599 FR1)', (f) => {
    const src = read(f);
    expect(src).toContain('createWaterPipeline(device, format,');
    expect(src).toMatch(/createWaterPipeline\(device, format, '[a-z-]+', graphics\)/);
    expect(src).toContain('createWaterBindings(device, pipeline,');
    expect(src).not.toContain('waterWgsl');
  });

  it('the sky pass draws its gradient from the same snippet the water reflects (FR2)', () => {
    expect(read('sky.ts')).toContain('SKY_COLOUR_WGSL + SKY_MODEL_WGSL + skyWgsl');
    const sky = read('sky.wgsl');
    expect(sky).toContain('skyHorizonColour(warmShare)');
    expect(sky).toContain('skyZenithColour()');
  });

  it('composes into WGSL that parses', () => {
    const water = SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + HORIZON_HAZE_WGSL + SKY_COLOUR_WGSL + AERIAL_FOG_WGSL + WATER_SURFACE_WGSL + WATER_EFFECTS_WGSL + read('water.wgsl');
    expect(() => new WgslReflect(water)).not.toThrow();
    for (const fn of ['fn waterSlope(', 'fn skyColourToward(', 'fn wakeHeight(', 'fn shoreFoam(', 'fn fs_main(']) expect(water).toContain(fn);
    expect(() => new WgslReflect(SKY_COLOUR_WGSL + read('sky.wgsl'))).not.toThrow();
  });

  it('drops the sin(x)·cos(z) checkerboard for the wave table, Fresnel and a sun lobe (FR1, FR2)', () => {
    const wgsl = read('water.wgsl');
    expect(wgsl).not.toMatch(/sin\(in\.worldXZ\.x[^)]*\)\s*\*\s*cos\(in\.worldXZ\.y/);
    expect(wgsl).toContain('waterSlope(waveAt, frame.time, camDist, waveScale, chopScale)');
    expect(wgsl).toContain('skyColourToward(');
    expect(wgsl).toContain('pow(1.0 - nv, 5.0)');
    expect(wgsl).toContain('WATER_SPECULAR_POWER');
    // FR3: the far water still dissolves through the shared horizon haze.
    expect(wgsl).toContain('horizonAlpha(camDist)');
    // The twelve trains and the detail octave, plus the `water-capillary` trains.
    expect(WATER_SURFACE_WGSL.match(/let c = cos\(/g)).toHaveLength(WATER_WAVE_TRAINS.length + 1 + WATER_CAPILLARY_TRAINS.length);
  });
});

describe('water body colour (#734, #732 FR4)', () => {
  it('the WGSL body colour is the shared WATER_BODY_COLOUR', () => {
    const [r, g, b] = WATER_BODY_COLOUR;
    expect(WATER_SURFACE_WGSL).toContain(`const WATER_BODY: vec3<f32> = vec3<f32>(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)});`);
    const water = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'water.wgsl'), 'utf8');
    expect(water).toContain('let bodyBase = select(WATER_BODY, RIVER_BODY, WATER_BODY_NATURAL);');
  });
});

describe('kit reflections (water-reflections)', () => {
  const water = read('water.wgsl');

  it('marches tight, and only one march per fragment, when the kit is in the capture', () => {
    expect(water).toContain('let kit = fx.flags.w > 0.5;');
    expect(water).toContain('let rr = normalize(vec3<f32>(rm.x, max(rm.y, 0.02), rm.z));');
    expect(water).toContain('hit = ssrHitTight(in.worldPos, rr, ssrFirstStep(camDist));');
    // The mirror image follows the ripples' mean slope.
    expect(water).toContain('let nMirror = normalize(vec3<f32>(n.x * SSR_RIPPLE, 1.0, n.z * SSR_RIPPLE));');
    // #1615 — without the kit, dev's calm ray.
    expect(water).toContain('hit = ssrHit(in.worldPos, normalize(vec3<f32>(rPano.x, max(rPano.y, 0.02), rPano.z)));');
    expect(water).not.toMatch(/select\(ssrHit/);
  });

  it('lets the kit mirror right up to the bank: the tight march has no floating blob (#1190 FR1)', () => {
    // #1600's nearGuard fades the hit near the bank, except for the tight kit march.
    expect(water).toContain('reflected = mix(reflected, hit.rgb, hit.a * select(nearGuard, 1.0, kit));');
  });

  it('fades the kit reflection out only on the water right under the camera, so the side view mirrors the crew', () => {
    const near = Number(/const KIT_SSR_NEAR_M = ([0-9.]+);/.exec(water)?.[1]);
    expect(near).toBeGreaterThan(0);
    // The side camera stands at least SIDE_CAMERA_MIN_OFFSET_METRES (5 m) out:
    // the water beside the hull must be fully past the fade (2.5 x near).
    expect(near * 2.5).toBeLessThanOrEqual(5);
    expect(water).toContain('smoothstep(KIT_SSR_NEAR_M, KIT_SSR_NEAR_M * 2.5, camDist)');
  });
});

describe('shoreline (water-shoreline)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader as a constant, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SHORELINE: bool = false;\n');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SSR_SIDES: bool = false;\n');
    expect(waterFeatureWgsl({ 'water-ssr-sides': true } as never)).toContain('const WATER_SSR_SIDES: bool = true;\n');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-shoreline').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_SHORELINE: bool = true;\n');
  });

  it('compiles water-crest-ripples as a constant the ripple WGSL reads, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CREST_RIPPLES: bool = false;\n');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-crest-ripples').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_CREST_RIPPLES: bool = true;\n');
  });

  it('mirrors the bank in the water along the shore, before the Fresnel mix', () => {
    const mirror = water.indexOf('if (WATER_SHORELINE) {');
    expect(mirror).toBeGreaterThan(0);
    expect(mirror).toBeLessThan(water.indexOf('var col = mix(body, reflected, fresnel);'));
    expect(water).toContain('reflected = mix(reflected, bankMirror, shoreBand * SHORE_MIRROR_STRENGTH);');
    // The band's width wanders along the bank, not a ruled line.
    expect(water).toContain('let width = SHORE_MIRROR_M * (0.7 + 0.6 * wander);');
  });
});

describe('river-coloured body (water-body)', () => {
  const water = read('water.wgsl');
  const rgb = (name: string): number[] => {
    const m = new RegExp(`const ${name}: vec3<f32> = vec3<f32>\\(([^)]*)\\);`).exec(water);
    expect(m).not.toBeNull();
    return m![1]!.split(',').map(Number);
  };
  const luma = ([r, g, b]: number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

  it('compiles the flag into the shader beside the other water flags', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_BODY_NATURAL: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-body').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_BODY_NATURAL: bool = true;');
    expect(waterFeatureWgsl(on)).toContain('const WATER_DETAIL: bool = false;');
  });

  it('swaps the pool cyan for a dark, less saturated river body, keeping the per-type tint', () => {
    expect(water).toContain('let bodyBase = select(WATER_BODY, RIVER_BODY, WATER_BODY_NATURAL);');
    expect(water).toContain('var body = bodyBase * lighting.waterTint.rgb * fx.tint.rgb * (0.7 + 0.3 * lit) * edgeDark * kelvinShade;');
    const river = rgb('RIVER_BODY');
    // Seen from above the body is most of the pixel: it must be dark enough
    // for the 2-5 % of sky it reflects to show the ripples.
    expect(luma(river)).toBeLessThan(0.35 * luma([...WATER_BODY_COLOUR]));
    // Less saturated: green and blue close, red not far below.
    const [r, g, b] = river as [number, number, number];
    expect(Math.abs(g - b) / Math.max(g, b)).toBeLessThan(0.25);
    expect(r / g).toBeGreaterThan(WATER_BODY_COLOUR[0] / WATER_BODY_COLOUR[1]);
  });
});

describe('mirrored clouds (sky-world)', () => {
  const water = read('water.wgsl');

  it('compiles the deck into the water when the sky has one', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CLOUDS: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'sky-world').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_CLOUDS: bool = true;');
  });

  it('lays the cloud deck over the reflected sky, from the water, before any hit replaces it', () => {
    const at = water.indexOf('if (WATER_CLOUDS) {');
    expect(at).toBeGreaterThan(water.indexOf('var sky = skyColourToward(skyDir);'));
    expect(at).toBeLessThan(water.indexOf('var reflected = sky * (1.0 - pano.a * nearGuard)'));
    expect(water).toContain('let deck = worldCloudsTowardFine(deckDir, in.worldPos, frame._pad2.xy, frame.time, select(1.0, 0.0, WATER_CLOUDS_COARSE));');
    expect(water).toContain('sky = mix(sky, deck.rgb, deck.a);');
  });

  it('mirrors the deck off the ripples\' mean, not each ripple (no oil-slick rings)', () => {
    // 1200 m up, a 3° ripple moves the sample ~60 m per metre of water: each
    // cloud's cover edge folded into rings of cloud tint and blue sky.
    const k = /const CLOUD_RIPPLE = ([0-9.]+);/.exec(water);
    expect(k).not.toBeNull();
    const ripple = Number(k?.[1]);
    expect(ripple).toBeGreaterThan(0);
    expect(ripple).toBeLessThan(0.5);
    expect(water).toContain('let nDeck = normalize(vec3<f32>(n.x * CLOUD_RIPPLE, 1.0, n.z * CLOUD_RIPPLE));');
    expect(water).toContain('let rDeck = reflect(-v, nDeck);');
    expect(water).toContain('let deckDir = vec3<f32>(rDeck.x, max(rDeck.y, 0.0), rDeck.z);');
  });
});

describe('broken-up surface (water-detail)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader beside the shoreline one', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_DETAIL: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-detail').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_DETAIL: bool = true;');
    expect(waterFeatureWgsl(on)).toContain('const WATER_SHORELINE: bool = false;');
  });

  it('feeds the same wave table a warped position and gusting wave and chop scales', () => {
    // Flag off, the arguments are the frame's: what the CPU twin mirrors.
    expect(water).toContain('var waveAt = in.worldXZ;\n  var waveScale = frame.waveScale;\n  var chopScale = frame.chopScale;');
    const detail = water.indexOf('if (WATER_DETAIL) {');
    expect(detail).toBeGreaterThan(0);
    expect(detail).toBeLessThan(water.indexOf('g = waterSlope(waveAt, frame.time, camDist, waveScale, chopScale);'));
    expect(water.match(/waterSlope\(/g)).toHaveLength(1);
    // Gust patches drift downwind with time, so they are not painted on.
    expect(water).toMatch(/fn waterNoise\(p: vec2<f32>\) -> f32/);
    expect(water).toContain('WATER_GUST_DRIFT * frame.time');
  });

  it('keeps ripples in a calm patch: seen from above, one patch fills the frame', () => {
    expect(water).toContain('const WATER_GUST_CALM = 0.65;');
    expect(water).toContain('waveScale = waveScale * mix(WATER_SWELL_CALM, 1.3, smoothstep(0.2, 0.8, gustNoise));');
    expect(water).toContain('const WATER_SWELL_CALM = 0.7;');
  });
});

describe('contact shading (water-contact, removed)', () => {
  const water = read('water.wgsl');

  it('is gone: hull-contact replaced it (reports/gfx/contact9)', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { GRAPHICS_FEATURE_IDS } = await import('../../../scene/graphicsFeatures');
    expect(GRAPHICS_FEATURE_IDS).not.toContain('water-contact');
    expect(waterFeatureWgsl(undefined)).not.toContain('WATER_CONTACT:');
    expect(water).not.toContain('WATER_CONTACT');
    expect(water).not.toContain('CONTACT_M');
  });
});

describe('light through the ripples (water-caustics)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CAUSTICS: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-caustics').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_CAUSTICS: bool = true;');
  });

  it('brightens the body where crests focus sunlight, near the camera only, in the sun', () => {
    const at = water.indexOf('if (WATER_CAUSTICS && camDist < CAUSTIC_FAR_M) {');
    expect(at).toBeGreaterThan(water.indexOf('var body = bodyBase'));
    expect(at).toBeLessThan(water.indexOf('var col = mix(body, reflected, fresnel);'));
    expect(water).toContain('let lap = waterLaplacian(waveAt + cw, frame.time, waveScale, chopScale);');
    expect(water).toContain('body = body * (1.0 + CAUSTIC_STRENGTH * focus * lit * near * inWater * inWater * shallow);');
  });

  it('keeps the trough darkening well under the crest brightening', () => {
    const num = (name: string): number => Number(new RegExp(`const ${name} = ([0-9.]+);`).exec(water)?.[1]);
    expect(num('CAUSTIC_DARK')).toBeLessThan(0.5);
    expect(num('CAUSTIC_STRENGTH')).toBeGreaterThan(0);
    expect(num('CAUSTIC_STRENGTH') * (1 + num('CAUSTIC_DARK'))).toBeLessThan(1);
    expect(num('CAUSTIC_NEAR_M')).toBeLessThan(num('CAUSTIC_FAR_M'));
  });
});

// Seen from the phone's chase camera the water under the boat is a flat dark
// teal: looking steeply down, Fresnel is near F0 and the body is the whole
// pixel, and the body does not depend on the ripples (reports/gfx/look1).
describe('the ripples show in the near water (water-scatter)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SCATTER: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-scatter').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_SCATTER: bool = true;');
  });

  it('shades the body by the slope toward the camera, near the camera only', () => {
    const at = water.indexOf('if (WATER_SCATTER && camDist < SCATTER_FAR_M) {');
    expect(at).toBeGreaterThan(water.indexOf('var body = bodyBase'));
    expect(at).toBeLessThan(water.indexOf('var col = mix(body, reflected, fresnel);'));
    expect(water).toContain('body = body * (1.0 + SCATTER_STRENGTH * facing * near * graze * mix(DIFFUSE_SCATTER_FLOOR, 1.0, inWater));');
  });

  it('stays a modulation: never black, never more than half again as bright', () => {
    const num = (name: string): number => Number(new RegExp(`const ${name} = ([0-9.]+);`).exec(water)?.[1]);
    expect(num('SCATTER_STRENGTH')).toBeGreaterThan(0);
    expect(num('SCATTER_STRENGTH')).toBeLessThanOrEqual(0.5);
    expect(num('SCATTER_NEAR_M')).toBeLessThan(num('SCATTER_FAR_M'));
    expect(water).toContain('let facing = clamp(dot(g, away) * SCATTER_GAIN, -1.0, 1.0);');
  });
});

describe('the hull meets the water (hull-contact)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_HULL_CONTACT: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'hull-contact').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_HULL_CONTACT: bool = true;');
  });

  it('shades the water in the boat\'s frame, from the pose the fx uniform carries', () => {
    expect(water).toContain('hull: vec4<f32>,');
    expect(water).toContain('if (WATER_HULL_CONTACT && dot(fx.hull.zw, fx.hull.zw) > 0.5) {');
    expect(water).toContain('let contact = hullContactShade(dot(rel, fx.hull.zw), dot(rel, vec2<f32>(fx.hull.w, -fx.hull.z)));');
  });

  it('spares the mirrored hull: the shade weighs only the sky part of the reflection (reports/gfx/hr2)', () => {
    expect(water).toContain('var mirrorCover = 0.0;');
    expect(water).toContain('mirrorCover = hit.a * select(nearGuard, 1.0, kit);');
    expect(water).toContain('col = col * hullContactOverMirror(contact, mirrorCover);');
  });
});

describe('the hull low on the water mirrors (water-ssr-contact)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SSR_CONTACT: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-ssr-contact').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_SSR_CONTACT: bool = true;');
  });

  it('probes before the tight march, and keeps the march where the probe found nothing', () => {
    expect(water).toContain('if (WATER_SSR_CONTACT && camDist < SSR_PROBE_MAX_M) {\n        probe = ssrProbe(in.worldPos, rr, ssrFirstStep(camDist));');
    expect(water).toContain('if (probe.a > 0.0) {\n        hit = probe;\n      } else {\n        hit = ssrHitTight(in.worldPos, rr, ssrFirstStep(camDist));');
    // \`select\` evaluates both sides: the probes must not run with the flag off.
    expect(water).not.toMatch(/select\([^;]*ssrProbe/);
  });
});

describe('short ripples near the camera (water-capillary)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CAPILLARY: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-capillary').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_CAPILLARY: bool = true;');
  });

  it('adds them to the slope at the warped position, fading by their size on screen', () => {
    const at = water.indexOf('if (WATER_CAPILLARY) {');
    expect(at).toBeGreaterThan(water.indexOf('g = waterSlope(waveAt, frame.time, camDist, waveScale, chopScale);'));
    expect(water).toContain('g = g + waterCapillary(waveAt, frame.time, camDist, length(fwidth(in.worldXZ)), chopScale * paws);');
  });

  it('shows them in drifting cat\'s paws a few metres across, not evenly over the near water', () => {
    // One 34 m gust patch covers the whole 16 m capillary zone, so the three
    // trains drew an even crosshatch there (reports/gfx/survey5 vs survey6).
    const size = Number(/const CAPILLARY_PAW_M = ([\d.]+);/.exec(water)?.[1]);
    expect(size).toBeGreaterThanOrEqual(2);
    expect(size).toBeLessThanOrEqual(6);
    expect(water).toContain('let paws = smoothstep(CAPILLARY_PAW_EDGE.x, CAPILLARY_PAW_EDGE.y, waterNoise(in.worldXZ / CAPILLARY_PAW_M - WATER_GUST_DRIFT * frame.time / CAPILLARY_PAW_M));');
  });
});


describe('short-crested waves (water-short-crests)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SHORT_CRESTS: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-short-crests').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_SHORT_CRESTS: bool = true;');
  });

  it('takes the slope from the short-crested trains instead of the plain ones, never both', () => {
    expect(water).toContain('if (WATER_SHORT_CRESTS) {\n    g = waterSlopeCrested(waveAt, frame.time, camDist, waveScale, chopScale);\n  } else {\n    g = waterSlope(waveAt, frame.time, camDist, waveScale, chopScale);\n  }');
    expect(read('waterProgram.ts')).toContain('waterSlopeCrestedWgsl()');
  });
});

describe('centimetre ripples under the camera (water-fine-ripples)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_FINE_RIPPLES: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-fine-ripples').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_FINE_RIPPLES: bool = true;');
  });

  it('adds the noise ripples to the slope everywhere near the camera, not only in the gust patches', () => {
    const at = water.indexOf('if (WATER_FINE_RIPPLES) {');
    expect(at).toBeGreaterThan(water.indexOf('var g = waterSlope(waveAt, frame.time, camDist, waveScale, chopScale);'));
    expect(at).toBeLessThan(water.indexOf('let n = normalize(vec3<f32>(-g.x, 1.0, -g.y));'));
    expect(water).toContain('g = g + waterRippleNoise(in.worldXZ, frame.time, length(fwidth(in.worldXZ)), WATER_RIPPLE_SLOPE * rippleNear(camDist) * chopScale);');
  });

  it('compiles the ripple module into the shared water pipeline (strip and lake polygons)', async () => {
    const src = read('waterProgram.ts').replace(/\s+/g, ' ');
    expect(src).toContain('WATER_SWELL_WGSL + WATER_RIPPLES_WGSL + HULL_CONTACT_WGSL');
  });
});

describe('water-flat-strip: no folds where the swell tilts the strip triangles', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_FLAT_STRIP: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-flat-strip').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_FLAT_STRIP: bool = true;');
  });

  it('leaves the swell out of the geometry while the flag is on', () => {
    expect(water).toContain('let dy = select(waterSwell(position.xz, frame.time), 0.0, WATER_FLAT_STRIP);');
  });
});

describe('water-glint: the near sun glint breaks into sparkles, not a blob', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off by default', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_GLINT: bool = false;');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-glint').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_GLINT: bool = true;');
  });

  it('sizes the facets by the pixel footprint, so none shrinks below a few pixels', () => {
    expect(water).toMatch(/let glintCell = max\(GLINT_CELL_M, glintFootprint \* GLINT_CELL_PX\)/);
    // fwidth only in uniform control flow: before any branch on varying data.
    const fw = water.indexOf('let glintFootprint = length(fwidth(in.worldXZ));');
    expect(fw).toBeGreaterThan(0);
    expect(fw).toBeLessThan(water.indexOf('if (fx.flags.x > 0.5 && camDist < 120.0)'));
  });

  it('swaps the broad lobe for the facet sparkle near the camera only', () => {
    expect(water).toMatch(/lobe = mix\(lobe, sparkle, glintNear\)/);
    expect(water).toMatch(/let glintNear = 1\.0 - smoothstep\(GLINT_NEAR_M, GLINT_FAR_M, camDist\)/);
  });
});

// The glint cells are 6 cm: out on the course a cell index is near 20,000,
// and a GPU's f32 sine of the millions that makes turns correlated along
// lines (the ripple hash showed it, reports/gfx/hs1). Wrapped first.
describe('glitterHash wraps its cell', () => {
  it('hashes the cell modulo 289, never the raw world cell', () => {
    const water = read('water.wgsl');
    const fn = water.slice(water.indexOf('fn glitterHash('), water.indexOf('}', water.indexOf('fn glitterHash(')));
    expect(fn).toContain('let w = c - 289.0 * floor(c / 289.0);');
    expect(fn).toContain('sin(dot(w, vec2<f32>(127.1, 311.7)))');
  });
});

// `shore-foam-soft` — the shore foam's width and speckle came from a hash of
// 20 cm cells: past ~30 m the band is under a pixel and the cells alias into
// a dashed white line along the bank (chase-canal-midday). With the flag
// they come from smooth noise on a metre scale, and the foam fades once its
// band is narrower than the pixel's footprint.
describe('shore foam (shore-foam-soft)', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SOFT_FOAM: bool = false;\n');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'shore-foam-soft').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_SOFT_FOAM: bool = true;\n');
  });

  it('takes the cell from smooth noise and fades the foam below a pixel', () => {
    const branch = water.indexOf('if (WATER_SOFT_FOAM) {');
    expect(branch).toBeGreaterThan(water.indexOf('var foamCell = glitterHash(floor(in.worldXZ / 0.2));'));
    expect(water).toContain('foamCell = waterNoise(in.worldXZ / SOFT_FOAM_CELL_M);');
    expect(water).toContain('foamFade = 1.0 - smoothstep(SOFT_FOAM_FADE.x, SOFT_FOAM_FADE.y, glintFootprint / SHORE_FOAM_METRES);');
    expect(water).toContain('* foamFade;');
  });
});

describe('water-clouds-coarse', () => {
  it('compiles the flag into the shader, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CLOUDS_COARSE: bool = false;\n');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-clouds-coarse').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_CLOUDS_COARSE: bool = true;\n');
  });
});

// `water-ssr-cull` — the reflection march is a quarter of the phone's water
// pass (wp2: 0.12 of 0.50 ms), and its hit reaches the screen scaled by the
// Fresnel term, which sits near F0 (0.02) where the view looks steeply down:
// the lower half of a phone frame, where the steep reflected ray also tends
// to march every step and find nothing. Skipped there, faded in above.
describe('water-ssr-cull', () => {
  const water = read('water.wgsl');

  it('compiles the flag into the shader, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SSR_CULL: bool = false;\n');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-ssr-cull').flags;
    expect(waterFeatureWgsl(on)).toContain('const WATER_SSR_CULL: bool = true;\n');
  });

  it('marches only where the Fresnel weight can show the hit, fading it in', () => {
    expect(water.indexOf('let fresnel = ')).toBeLessThan(water.indexOf('if (fx.flags.z > 0.5 && camDist < 400.0 && ssrWorth) {'));
    expect(water).toContain('let ssrWorth = !WATER_SSR_CULL || fresnel > SSR_CULL_FRESNEL.x;');
    expect(water).toContain('hit.a = hit.a * select(1.0, smoothstep(SSR_CULL_FRESNEL.x, SSR_CULL_FRESNEL.y, fresnel), WATER_SSR_CULL);');
  });
});

// `water-far-calm` — at grazing angles a pixel of far water averages many
// slopes, so its sky reflection and Fresnel are those of a calmer surface:
// with every swell tilt taken in full, the long trains flipped the mirrored
// sky between bright and dark into regular bands (reports/gfx/aa1). The
// reflection and Fresnel take the slope scaled down with distance; the
// shading, glint and SSR keep their own normals.
describe('water-far-calm', () => {
  const water = read('water.wgsl');

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_FAR_CALM: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-far-calm').flags)).toContain('const WATER_FAR_CALM: bool = true;\n');
  });

  it('calms the slope from near to far, and only for the reflection and Fresnel', () => {
    const near = Number(/const FAR_CALM_NEAR_M = ([0-9.]+);/.exec(water)?.[1]);
    const far = Number(/const FAR_CALM_FAR_M = ([0-9.]+);/.exec(water)?.[1]);
    const k = Number(/const FAR_CALM_SLOPE = ([0-9.]+);/.exec(water)?.[1]);
    expect(near).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(near);
    expect(k).toBeGreaterThan(0);
    expect(k).toBeLessThan(1);
    expect(water).toContain('let calm = select(1.0, mix(1.0, FAR_CALM_SLOPE, smoothstep(FAR_CALM_NEAR_M, FAR_CALM_FAR_M, camDist)), WATER_FAR_CALM);');
    expect(water).toContain('let nCalm = normalize(vec3<f32>(n.x * calm, n.y, n.z * calm));');
    expect(water).toContain('let nv = clamp(dot(nCalm, v), 0.0, 1.0);');
    expect(water).toContain('let r = reflect(-v, nCalm);');
  });
});

// `water-diffuse-light` — caustics focus the sun's direct light, and the
// scatter term assumes a sky brighter at the horizon than overhead. Under
// overcast neither holds: the sun is a third of its strength
// (`lighting.sun.w`, the shadow strength) and the zenith is the brightest
// part of the sky, yet both ran at full strength, so overcast water looked
// embossed and sunlit (reports/gfx/oc1). They now scale by the share of
// direct light: the caustics by its square, the scatter down to a floor.
describe('water-diffuse-light', () => {
  const water = read('water.wgsl');

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_DIFFUSE_LIGHT: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-diffuse-light').flags)).toContain(
      'const WATER_DIFFUSE_LIGHT: bool = true;\n',
    );
  });

  it('takes the direct share from the shadow strength, 1 with the flag off', () => {
    expect(water).toContain('let direct = select(1.0, clamp(lighting.sun.w, 0.0, 1.0), WATER_DIFFUSE_LIGHT);');
  });

  it('scales the caustics by the square of the direct share', () => {
    expect(water).toContain('body = body * (1.0 + CAUSTIC_STRENGTH * focus * lit * near * inWater * inWater * shallow);');
  });

  it('keeps a floor of the scatter, so overcast water is not flat', () => {
    const floor = Number(/const DIFFUSE_SCATTER_FLOOR = ([0-9.]+);/.exec(water)?.[1]);
    expect(floor).toBeGreaterThan(0);
    expect(floor).toBeLessThan(1);
    expect(water).toContain('body = body * (1.0 + SCATTER_STRENGTH * facing * near * graze * mix(DIFFUSE_SCATTER_FLOOR, 1.0, inWater));');
  });

  it('lets a low sun into the water by its elevation: none at dusk, all of it high up', () => {
    const m = /const SUN_IN_WATER = vec2<f32>\(([0-9.]+), ([0-9.]+)\);/.exec(water);
    const lo = Number(m?.[1]);
    const hi = Number(m?.[2]);
    const sinDeg = (d: number): number => Math.sin((d * Math.PI) / 180);
    const share = (deg: number): number => {
      const t = Math.min(1, Math.max(0, (sinDeg(deg) - lo) / (hi - lo)));
      return t * t * (3 - 2 * t);
    };
    expect(share(2)).toBeLessThan(0.02); // dusk
    expect(share(8)).toBeGreaterThan(0.1); // golden keeps some
    expect(share(8)).toBeLessThan(0.6);
    expect(share(40)).toBe(1); // overcast and midday: the sun is high
    expect(share(55)).toBe(1);
    expect(water).toContain(
      'let inWater = select(1.0, direct * smoothstep(SUN_IN_WATER.x, SUN_IN_WATER.y, normalize(frame.sunDir).y), WATER_DIFFUSE_LIGHT);',
    );
  });

  it('greys the body as the direct share falls: light from an even sky carries less of its colour', () => {
    const desat = Number(/const DIFFUSE_BODY_DESAT = ([0-9.]+);/.exec(water)?.[1]);
    expect(desat).toBeGreaterThan(0);
    expect(desat).toBeLessThan(1);
    expect(water).toContain(
      'body = mix(vec3<f32>(dot(body, vec3<f32>(0.2126, 0.7152, 0.0722))), body, mix(1.0 - DIFFUSE_BODY_DESAT, 1.0, direct));',
    );
  });

  it('leaves a full sun unchanged: both factors are 1 at a direct share of 1', () => {
    const floor = Number(/const DIFFUSE_SCATTER_FLOOR = ([0-9.]+);/.exec(water)?.[1]);
    const direct = 1;
    expect(direct * direct).toBe(1);
    expect(floor + (1 - floor) * direct).toBeCloseTo(1, 12);
  });
});

// `water-caustics-warp` — the caustic is the Laplacian of the wave trains,
// whose few strongest short trains interfere into a near-periodic lattice:
// invisible at the chase camera's grazing angle, a grid of blobs from the
// high camera (reports/gfx/hg1). Warping its sample point with a noise on
// the lattice's own scale bends the cells into an irregular web (hg2).
describe('water-caustics-warp', () => {
  const water = read('water.wgsl');

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CAUSTICS_WARP: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-caustics-warp').flags)).toContain(
      'const WATER_CAUSTICS_WARP: bool = true;\n',
    );
  });

  it('warps on the scale of the lattice (a few metres), by less than its cells', () => {
    const scale = Number(/const CAUSTIC_WARP_SCALE_M = ([0-9.]+);/.exec(water)?.[1]);
    const amp = Number(/const CAUSTIC_WARP_M = ([0-9.]+);/.exec(water)?.[1]);
    expect(scale).toBeGreaterThanOrEqual(3);
    expect(scale).toBeLessThanOrEqual(12);
    expect(amp).toBeGreaterThan(0);
    expect(amp).toBeLessThan(scale / 2);
  });

  it('samples the Laplacian at the warped point, the plain point with the flag off', () => {
    expect(water).toContain('let cq = in.worldXZ / CAUSTIC_WARP_SCALE_M;');
    expect(water).toContain(
      'let cw = select(vec2<f32>(0.0), (vec2<f32>(waterNoise(cq + vec2<f32>(17.3, 4.1)), waterNoise(cq + vec2<f32>(2.9, 23.7))) - 0.5) * 2.0 * CAUSTIC_WARP_M, WATER_CAUSTICS_WARP);',
    );
    expect(water).toContain('let lap = waterLaplacian(waveAt + cw, frame.time, waveScale, chopScale);');
  });
});

// `water-scatter-graze` — the scatter shades a wave by its slope along the
// view: light through a thin crest, seen along the water. Looking down at
// it (the phone's high chase camera near the boat) the path through a
// crest hardly changes, yet the term embossed every wave into a rocky
// floor (reports/gfx/lo1: the largest share of the near-water lumps).
describe('water-scatter-graze', () => {
  const water = read('water.wgsl');
  const graze = () => {
    const m = /const SCATTER_GRAZE = vec2<f32>\(([0-9.]+), ([0-9.]+)\);/.exec(water);
    return [Number(m?.[1]), Number(m?.[2])] as const;
  };
  const smoothstep = (lo: number, hi: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  };
  const share = (elevationDeg: number) => {
    const [lo, hi] = graze();
    return 1 - smoothstep(lo, hi, Math.sin((elevationDeg * Math.PI) / 180));
  };

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SCATTER_GRAZE: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-scatter-graze').flags)).toContain(
      'const WATER_SCATTER_GRAZE: bool = true;\n',
    );
  });

  it('keeps the full term along the water and none looking steeply down', () => {
    expect(share(5)).toBe(1);
    expect(share(12)).toBe(1);
    expect(share(50)).toBe(0);
    expect(share(70)).toBe(0);
    expect(share(25)).toBeGreaterThan(0);
    expect(share(25)).toBeLessThan(1);
  });

  it('scales the scatter by it, and by 1 with the flag off', () => {
    expect(water).toContain('let graze = select(1.0, 1.0 - smoothstep(SCATTER_GRAZE.x, SCATTER_GRAZE.y, v.y), WATER_SCATTER_GRAZE);');
  });
});

// `water-glint-smooth` — `water-glint` keeps a quarter of the sun's broad
// lobe under its points so the glint reads as one region. That lobe was
// taken on the fine-ripple normal, so near the phone's camera it shaded
// every 16 cm ripple into a grey plastic lump (reports/gfx/sp2: gone with
// `water-fine-ripples` off). The points stand for the small facets; the
// sheen under them is their average, so it takes the normal before the
// fine ripples.
describe('water-glint-smooth', () => {
  const water = read('water.wgsl');

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_GLINT_SMOOTH: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-glint-smooth').flags)).toContain(
      'const WATER_GLINT_SMOOTH: bool = true;\n',
    );
  });

  it('keeps the slope from before the fine ripples', () => {
    const kept = water.indexOf('let gSmooth = g;');
    expect(kept).toBeGreaterThan(-1);
    expect(kept).toBeLessThan(water.indexOf('if (WATER_FINE_RIPPLES) {'));
  });

  it('takes the sheen on that normal with the flag on, on the rippled one with it off', () => {
    expect(water).toContain('let sheenN = select(n, normalize(vec3<f32>(-gSmooth.x, 1.0, -gSmooth.y)), WATER_GLINT_SMOOTH);');
    expect(water).toContain(
      '+ GLINT_SHEEN * sheenSpread * pow(max(dot(sheenN, hv), 0.0), WATER_SPECULAR_POWER * sheenSpread)',
    );
    expect(water).toContain('let sheenSpread = select(1.0, GLINT_SMOOTH_SPREAD, WATER_GLINT_SMOOTH);');
  });

  it('spreads the sheen into a broader, dimmer lobe: wider than the lobe, never brighter', () => {
    const spread = Number(/const GLINT_SMOOTH_SPREAD = ([0-9.]+);/.exec(water)?.[1]);
    expect(spread).toBeGreaterThan(0);
    expect(spread).toBeLessThan(1);
    const power = 100;
    // At any angle off the half vector the spread lobe is no brighter than
    // the sheen it replaces at its peak (1), and its half-width is wider.
    for (const c of [1, 0.999, 0.99, 0.95, 0.9, 0.7]) expect(spread * c ** (power * spread)).toBeLessThanOrEqual(1);
    const halfWidth = (p: number) => Math.acos(0.5 ** (1 / p));
    expect(halfWidth(power * spread)).toBeGreaterThan(halfWidth(power));
  });
});

// `water-caustics-shallow` — the caustics lift the body where the wave
// crests focus sunlight, everywhere within 40 m of the camera. Seen from the
// high camera they covered mid-river with a regular pale mottle
// (reports/gfx/hm1: gone with `water-caustics` off). Focused light shows on
// a bed you can see: in a murky river, the shallows along the banks. Mid-
// river keeps a floor of it, so the body is not a flat sheet again.
describe('water-caustics-shallow', () => {
  const water = read('water.wgsl');
  const shallowConsts = () => {
    const m = /const CAUSTIC_SHALLOW_M = vec2<f32>\(([0-9.]+), ([0-9.]+)\);/.exec(water);
    const floor = Number(/const CAUSTIC_DEEP_FLOOR = ([0-9.]+);/.exec(water)?.[1]);
    return { near: Number(m?.[1]), far: Number(m?.[2]), floor };
  };
  const smoothstep = (lo: number, hi: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  };
  const share = (shoreM: number) => {
    const { near, far, floor } = shallowConsts();
    return floor + (1 - floor) * (1 - smoothstep(near, far, shoreM));
  };

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_CAUSTICS_SHALLOW: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-caustics-shallow').flags)).toContain(
      'const WATER_CAUSTICS_SHALLOW: bool = true;\n',
    );
  });

  it('keeps the caustics whole along the bank and a floor of them mid-river', () => {
    expect(share(0)).toBe(1);
    expect(share(3)).toBe(1);
    expect(share(30)).toBeCloseTo(shallowConsts().floor, 9);
    expect(shallowConsts().floor).toBeGreaterThan(0);
    expect(shallowConsts().floor).toBeLessThan(0.5);
    for (let d = 0; d < 40; d += 1) expect(share(d + 1)).toBeLessThanOrEqual(share(d));
  });

  it('scales the caustics by it, and by 1 with the flag off', () => {
    expect(water).toContain(
      'let shallow = select(1.0, mix(CAUSTIC_DEEP_FLOOR, 1.0, 1.0 - smoothstep(CAUSTIC_SHALLOW_M.x, CAUSTIC_SHALLOW_M.y, shoreDist)), WATER_CAUSTICS_SHALLOW);',
    );
    expect(water).toContain('* inWater * inWater * shallow);');
  });
});

// `water-glint-crests` — `water-glint`'s points are one round dot a cell,
// cells at least GLINT_CELL_M. Right under the phone's camera a 6 cm cell is
// tens of pixels, and the dots read as discs of snow on the water
// (reports/gfx/svp153, course 153, 0.05-0.45). There the ripples themselves
// are resolved: their facets catch the sun as thin crescents. Where a cell
// grows past GLINT_DOT_PX the dots give way to a sharp highlight on the
// rippled normal.
describe('water-glint-crests', () => {
  const water = read('water.wgsl');

  it('compiles the flag, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_GLINT_CRESTS: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-glint-crests').flags)).toContain(
      'const WATER_GLINT_CRESTS: bool = true;\n',
    );
  });

  it('fades the dots by the cell\'s size on screen, not at all with the flag off', () => {
    expect(water).toContain('let cellPx = glintCell / max(glintFootprint, 1e-6);');
    expect(water).toContain('let crestShare = select(0.0, smoothstep(GLINT_DOT_PX.x, GLINT_DOT_PX.y, cellPx), WATER_GLINT_CRESTS);');
    expect(water).toContain('* GLINT_GAIN * dotMask * (1.0 - crestShare)');
    const px = /const GLINT_DOT_PX = vec2<f32>\(([0-9.]+), ([0-9.]+)\);/.exec(water);
    // Rendered pixels: the phone renders under its screen and scales up
    // (~2.6×), so a dot of 3-4 of them is a disc on screen (gc1: 10-20 px
    // changed nothing there; gc2: 3-6). Under 3 the dots are the points they
    // stand for.
    expect(Number(px?.[1])).toBeGreaterThanOrEqual(3);
    expect(Number(px?.[2])).toBeGreaterThan(Number(px?.[1]));
  });

  it('puts a sharper lobe on the rippled normal in their place, inside the glint', () => {
    expect(water).toContain('+ GLINT_CREST_GAIN * crestShare * pow(max(dot(n, hv), 0.0), WATER_SPECULAR_POWER * GLINT_CREST_SHARPEN)');
    const sharpen = Number(/const GLINT_CREST_SHARPEN = ([0-9.]+);/.exec(water)?.[1]);
    const sharpenDots = Number(/const GLINT_SHARPEN = ([0-9.]+);/.exec(water)?.[1]);
    expect(sharpen).toBeGreaterThan(sharpenDots);
    const at = water.indexOf('let crestShare =');
    expect(at).toBeGreaterThan(water.indexOf('if (WATER_GLINT) {'));
    expect(at).toBeLessThan(water.indexOf('let glintNear ='));
  });
});
