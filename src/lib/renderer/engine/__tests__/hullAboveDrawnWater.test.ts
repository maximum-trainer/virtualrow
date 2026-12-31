import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { ALL_PERFORMANCE_MODES } from '../../../domain/performanceTier';
import { graphicsFeaturesForTier } from '../../../scene/graphicsFeatures';
import { buildWaterStrip } from '../../plan/waterStrip';
import { createStripSurface } from '../../plan/waterSwell';
import { PUPPET_WATERLINE_Y } from '../../plan/puppetRig';
import { createPlacement, placeBoat } from '../characterPlacement';
import { floatsOnDrawnWater, hullSitFor } from '../featureOptions';
import type { RideFrame } from '../rideFrame';

/**
 * The bug: on basic, low and medium the scull went under the water now and
 * then while rowing. Those tiers still roll the strip with the ±0.27 m swell
 * (`water-flat-strip` is high and up), but the person rowing (`puppet-rower`,
 * every tier) sat its hull at its painted waterline on the flat water level,
 * and only high and up float the boat on what is drawn (`boat-waterline`).
 * Each crest then came up over the deck.
 *
 * This wires the hull the way `rideScene.ts` does, from the tier's flags, and
 * checks it against the water the shader draws for those flags.
 */

const apply = (m: Float32Array, x: number, y: number, z: number): [number, number, number] => [
  m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
  m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
  m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
];

const frameAt = (distanceMeters: number): RideFrame => ({
  paceSPer500: 120,
  distanceMeters,
  cadence: 24,
  isPlaying: true,
  holdBoat: false,
  finished: false,
  intensityFactor: 1,
  elapsedSeconds: 10,
  ghost: null,
});

/** How far the water may come over the painted waterline before it reads as sinking. */
const WATER_OVER_WATERLINE_MAX_M = 0.04;

describe('the hull stays above the water each tier draws', () => {
  // A bent 1 km river, so the strip has both long straight rows and dense bends.
  const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -300), vec3(120, 0, -600), vec3(60, 0, -1000)], false);
  const strip = buildWaterStrip(curve);

  for (const tier of ALL_PERFORMANCE_MODES) {
    it(`${tier}: no crest comes over the deck while rowing`, () => {
      const flags = graphicsFeaturesForTier(tier);
      // What the water pass draws on this tier (`water.wgsl` vs_main).
      const drawn = createStripSurface(strip, { swell: flags['water-flat-strip'] !== true });
      // What the engine floats the boat on (`rideScene.ts`).
      const floatOn = floatsOnDrawnWater(flags) ? createStripSurface(strip, { swell: flags['water-flat-strip'] !== true }) : null;
      const sitMetres = hullSitFor(flags);
      let worst = -Infinity;
      for (let i = 0; i < 400; i += 1) {
        const t = i * 0.37;
        const metres = 20 + i * 2.4;
        const surface = floatOn ? (x: number, z: number) => floatOn.at(x, z, t) : undefined;
        const place = placeBoat(createPlacement(), curve, frameAt(metres), curve.lengthMeters, curve.lengthMeters, 0, { surface, sitMetres });
        for (let along = -3.5; along <= 3.5; along += 0.5) {
          const p = apply(place.modelMatrix, 0, PUPPET_WATERLINE_Y, along);
          const water = drawn.at(p[0], p[2], t);
          if (water) worst = Math.max(worst, water.y - p[1]);
        }
      }
      expect(worst).toBeLessThanOrEqual(WATER_OVER_WATERLINE_MAX_M);
    });
  }
});
