import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { skyFeatureWgsl } from '../sky';
import { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } from '../../../scene/graphicsFeatures';

/**
 * `sky-sun-world` — the tiers without the sky model drew a "cheap sun disc"
 * at a fixed spot on the screen, from the sun's world x and y: it ignored
 * where the camera looked and the aspect ratio, so a budget phone saw a sun
 * in the same place whatever its heading, stretched tall in portrait, near
 * the horizon at midday (phone-low survey, 2026-12-21).
 */
const sky = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sky.wgsl'), 'utf8');

describe('sky-sun-world: the cheap sun disc sits where the sun is', () => {
  it('compiles the flag into a constant, off when omitted', () => {
    expect(skyFeatureWgsl(undefined)).toContain('const SKY_SUN_WORLD: bool = false;\n');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'sky-sun-world').flags;
    expect(skyFeatureWgsl(on)).toContain('const SKY_SUN_WORLD: bool = true;\n');
  });

  it('draws the sun along the pixel’s world ray when the flag is on', () => {
    const branch = sky.slice(sky.indexOf('} else if (SKY_SUN_WORLD) {'), sky.indexOf('} else {', sky.indexOf('} else if (SKY_SUN_WORLD) {')));
    expect(branch).toContain('let sunRay = skyRayAt(in.ndc);');
    expect(branch).toMatch(/dot\(sunRay, sunDir\)/);
    expect(branch).not.toMatch(/in\.ndc - /);
  });

  it('keeps the old screen-space disc only for the flag off', () => {
    expect(sky).toContain('let d = length(in.ndc - sun2 * 0.6);');
  });
});
