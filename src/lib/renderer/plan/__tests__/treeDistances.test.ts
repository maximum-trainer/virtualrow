import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  buildingFarDistances,
  BUILDING_FAR_METRES,
  treelineFarDistances,
  TREELINE_NEAR_MESH_METRES,
  TREELINE_MESH_METRES,
  TREE_CROSSFADE_SHARE,
  BACKDROP_DRAW_METRES,
  TREE_DRAW_METRES,
  sceneryDrawDistanceAt,
  sceneryDrawDistanceFor,
  treeDistancesFor,
  viewDistanceScaleFor,
} from '../sceneryDrawDistance';
import { tierCapsFor } from '../../engine/tierCaps';

/**
 * #1184 FR1 / FR7 — kit trees draw as meshes to 400 m and as their far rung
 * to 1 500 m (medium) / 2 000 m (high, extra-high); the View distance
 * setting scales both by × 0.6 / 1 / 1.4. Density is unchanged (maintainer, 12-12).
 */
const TIERS = ['basic', 'low', 'medium', 'high', 'extra-high'] as const;

describe('tree draw distances (#1184 FR1/FR7)', () => {
  it('gives the far rung 1 500 m on medium and 2 000 m on high and extra-high, none below', () => {
    expect(TIERS.map((t) => tierCapsFor(t).farTreeMetres)).toEqual([0, 0, 1500, 2000, 2000]);
    expect(treeDistancesFor(1500, 'medium')).toEqual({ meshMetres: 400, farMetres: 1500, farStartMetres: 320 });
    expect(treeDistancesFor(2000, 'high').farMetres).toBeCloseTo(2800);
    expect(treeDistancesFor(0, 'extra-high').farMetres).toBe(0);
  });

  it('scales by the View distance: × 0.6 / 1 / 1.4', () => {
    expect(TIERS.map(viewDistanceScaleFor)).toEqual([0.6, 0.6, 1, 1.4, 1.4]);
    expect(viewDistanceScaleFor(undefined)).toBe(1);
    expect(treeDistancesFor(1500, 'basic')).toEqual({ meshMetres: 240, farMetres: 900, farStartMetres: 192 });
  });

  it('starts the far rung where the mesh begins to fade, and never ends it before the mesh', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4000 }), fc.constantFrom(undefined, ...TIERS), (far, distance) => {
        const d = treeDistancesFor(far, distance);
        expect(d.meshMetres).toBeCloseTo(TREE_DRAW_METRES * viewDistanceScaleFor(distance));
        if (far === 0) {
          expect(d.farMetres).toBe(0);
          expect(d.farStartMetres).toBe(0);
        } else {
          expect(d.farMetres).toBeGreaterThanOrEqual(d.meshMetres);
          expect(d.farStartMetres).toBeCloseTo(d.meshMetres * (1 - TREE_CROSSFADE_SHARE));
        }
      }),
    );
  });

  it('is monotone in the View distance tier', () => {
    const order = TIERS.map((t) => treeDistancesFor(2000, t));
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i]!.meshMetres).toBeGreaterThanOrEqual(order[i - 1]!.meshMetres);
      expect(order[i]!.farMetres).toBeGreaterThanOrEqual(order[i - 1]!.farMetres);
    }
  });

  it('scales only kit trees: detail, landforms and furniture keep their distances', () => {
    expect(sceneryDrawDistanceAt('e04-english-oak', 'high')).toBeCloseTo(560);
    expect(sceneryDrawDistanceAt('e04-english-oak', undefined)).toBe(400);
    for (const id of ['a01-buoy-racing', 'f46-hill-ridge-far', 'e13-mown-bank-grass', 'e30-woodland-block-broadleaved']) {
      expect(sceneryDrawDistanceAt(id, 'basic')).toBe(sceneryDrawDistanceFor(id));
    }
  });
});

// `treeline-far` — a treeline strip draws its ~10 k-triangle mesh only near;
// past TREELINE_MESH_METRES its row of crowns takes over, to the strip's 1.2 km.
describe('treelineFarDistances', () => {
  it('hands the strip to its far rung where the mesh fades, and draws it as far as before', () => {
    const d = treelineFarDistances();
    expect(d.meshMetres).toBe(TREELINE_MESH_METRES);
    expect(d.farStartMetres).toBeLessThan(d.meshMetres);
    expect(d.farStartMetres).toBeCloseTo(d.meshMetres * (1 - TREE_CROSSFADE_SHARE), 6);
    expect(d.farMetres).toBe(BACKDROP_DRAW_METRES);
  });

  // `treeline-far-near` — the crowns hold up nearer: phone medium -0.056 ms (tl250).
  it('hands over at TREELINE_NEAR_MESH_METRES with the near flag, fading the same share', () => {
    const d = treelineFarDistances(true);
    expect(TREELINE_NEAR_MESH_METRES).toBeLessThan(TREELINE_MESH_METRES);
    expect(d.meshMetres).toBe(TREELINE_NEAR_MESH_METRES);
    expect(d.farStartMetres).toBeCloseTo(d.meshMetres * (1 - TREE_CROSSFADE_SHARE), 6);
    expect(d.farMetres).toBe(BACKDROP_DRAW_METRES);
    expect(treelineFarDistances(false)).toEqual(treelineFarDistances());
  });
});

// `building-far` — an OSM building draws its mesh until it is ~14 px wide on a
// phone, then its far box, as far as a building was ever drawn.
describe('buildingFarDistances', () => {
  it('switches a building where it is as wide on screen as any other, within [600, 1500] m', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 60, noNaN: true }), (radius) => {
        const d = buildingFarDistances(radius);
        expect(d.meshMetres).toBeGreaterThanOrEqual(600);
        expect(d.meshMetres).toBeLessThanOrEqual(1500);
        expect(d.farStartMetres).toBeCloseTo(d.meshMetres * (1 - TREE_CROSSFADE_SHARE), 6);
        expect(d.farMetres).toBe(BUILDING_FAR_METRES);
      }),
    );
    expect(buildingFarDistances(7).meshMetres).toBe(1050);
    expect(buildingFarDistances(4).meshMetres).toBe(600);
    expect(buildingFarDistances(25).meshMetres).toBe(1500);
  });

  it('ends a building on the terrain with the hill under it, never before its own mesh', () => {
    expect(buildingFarDistances(7, undefined, true).farMetres).toBe(1700);
    const long = buildingFarDistances(25, 'ultra', true);
    expect(long.farMetres).toBeGreaterThanOrEqual(long.meshMetres);
  });

  it('scales the switch with the View distance, as the trees', () => {
    expect(buildingFarDistances(7, 'low').meshMetres).toBe(630);
    expect(buildingFarDistances(7, 'high').meshMetres).toBe(1470);
    expect(buildingFarDistances(7, 'medium').meshMetres).toBe(1050);
    expect(buildingFarDistances(7, 'low').farMetres).toBe(BUILDING_FAR_METRES);
  });
});
