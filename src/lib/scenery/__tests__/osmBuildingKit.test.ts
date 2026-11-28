import { describe, expect, it } from 'vitest';
import {
  OSM_BUILDING_PROFILES,
  BUILDING_SIZE_BANDS,
  osmBuildingKitKey,
  buildingSizeBandFor,
  osmBuildingProfileFor,
  OSM_BUILDING_KIT_IDS,
} from '../osmBuildingKit';
import type { OsmBuildingProfile, BuildingSizeBand } from '../osmBuildingKit';

describe('osmBuildingKit', () => {
  it('lists the six D3b profiles once each, in a stable order', () => {
    const expected: OsmBuildingProfile[] = [
      'residential',
      'commercial',
      'industrial',
      'house',
      'apartments',
      'church',
    ];
    expect([...OSM_BUILDING_PROFILES]).toEqual(expected);
    expect(new Set(OSM_BUILDING_PROFILES).size).toBe(OSM_BUILDING_PROFILES.length);
  });

  it('lists three size bands in rising order', () => {
    const expected: BuildingSizeBand[] = ['small', 'medium', 'large'];
    expect([...BUILDING_SIZE_BANDS]).toEqual(expected);
  });

  it('enumerates all 18 kit ids as `d-osm-<profile>-<band>`', () => {
    expect(OSM_BUILDING_KIT_IDS).toHaveLength(18);
    expect(new Set(OSM_BUILDING_KIT_IDS).size).toBe(18);
    for (const profile of OSM_BUILDING_PROFILES) {
      for (const band of BUILDING_SIZE_BANDS) {
        expect(OSM_BUILDING_KIT_IDS).toContain(`d-osm-${profile}-${band}`);
      }
    }
  });

  describe('osmBuildingProfileFor', () => {
    it('maps the canonical OSM `building=` tag values directly', () => {
      expect(osmBuildingProfileFor({ building: 'residential' })).toBe('residential');
      expect(osmBuildingProfileFor({ building: 'commercial' })).toBe('commercial');
      expect(osmBuildingProfileFor({ building: 'industrial' })).toBe('industrial');
      expect(osmBuildingProfileFor({ building: 'house' })).toBe('house');
      expect(osmBuildingProfileFor({ building: 'apartments' })).toBe('apartments');
      expect(osmBuildingProfileFor({ building: 'church' })).toBe('church');
    });

    it('folds retail and office into commercial, warehouse into industrial', () => {
      expect(osmBuildingProfileFor({ building: 'retail' })).toBe('commercial');
      expect(osmBuildingProfileFor({ building: 'office' })).toBe('commercial');
      expect(osmBuildingProfileFor({ building: 'warehouse' })).toBe('industrial');
    });

    it('folds detached/terrace/semi/bungalow into house', () => {
      expect(osmBuildingProfileFor({ building: 'detached' })).toBe('house');
      expect(osmBuildingProfileFor({ building: 'terrace' })).toBe('house');
      expect(osmBuildingProfileFor({ building: 'semidetached_house' })).toBe('house');
      expect(osmBuildingProfileFor({ building: 'bungalow' })).toBe('house');
    });

    it('folds chapel/cathedral/mosque/temple/synagogue into church', () => {
      for (const b of ['chapel', 'cathedral', 'mosque', 'temple', 'synagogue']) {
        expect(osmBuildingProfileFor({ building: b })).toBe('church');
      }
    });

    it('picks residential as the generic fallback', () => {
      expect(osmBuildingProfileFor({ building: 'yes' })).toBe('residential');
      expect(osmBuildingProfileFor({ building: 'unknown-weird-value' })).toBe('residential');
      expect(osmBuildingProfileFor({})).toBe('residential');
    });

    it('ignores case on the `building=` value', () => {
      expect(osmBuildingProfileFor({ building: 'CHURCH' })).toBe('church');
      expect(osmBuildingProfileFor({ building: 'Apartments' })).toBe('apartments');
    });
  });

  describe('buildingSizeBandFor', () => {
    it('bands by height: < 7 m small, < 18 m medium, otherwise large', () => {
      expect(buildingSizeBandFor(3)).toBe('small');
      expect(buildingSizeBandFor(6.9)).toBe('small');
      expect(buildingSizeBandFor(7)).toBe('medium');
      expect(buildingSizeBandFor(12)).toBe('medium');
      expect(buildingSizeBandFor(17.9)).toBe('medium');
      expect(buildingSizeBandFor(18)).toBe('large');
      expect(buildingSizeBandFor(60)).toBe('large');
    });

    it('treats non-finite or non-positive heights as small', () => {
      expect(buildingSizeBandFor(0)).toBe('small');
      expect(buildingSizeBandFor(-5)).toBe('small');
      expect(buildingSizeBandFor(Number.NaN)).toBe('small');
      expect(buildingSizeBandFor(Number.POSITIVE_INFINITY)).toBe('large');
    });
  });

  describe('osmBuildingKitKey', () => {
    it('combines profile and sizeBand into a resolved kit id', () => {
      expect(osmBuildingKitKey({ building: 'church' }, 25)).toEqual({
        profile: 'church',
        sizeBand: 'large',
        assetId: 'd-osm-church-large',
      });
      expect(osmBuildingKitKey({ building: 'house' }, 4)).toEqual({
        profile: 'house',
        sizeBand: 'small',
        assetId: 'd-osm-house-small',
      });
    });

    it('is deterministic for the same tags + height', () => {
      const a = osmBuildingKitKey({ building: 'residential' }, 10);
      const b = osmBuildingKitKey({ building: 'residential' }, 10);
      expect(a).toEqual(b);
    });
  });
});
