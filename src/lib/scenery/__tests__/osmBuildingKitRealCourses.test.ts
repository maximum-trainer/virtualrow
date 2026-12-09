/**
 * Real-tag coverage for the OSM building kit router.
 *
 * `osmBuildingKit.test.ts` exercises `osmBuildingProfileFor` and
 * `buildingSizeBandFor` against hand-picked OSM values. This file
 * feeds the actual tag + height distribution from the OSM fixtures
 * that carry buildings (61 Boston, 175 Stonehaven, 179 Clyde) and
 * asserts every real tag resolves into the 18-way kit — so an OSM
 * value this project has not seen before can't quietly map to an
 * `assetId` that is not in `OSM_BUILDING_KIT_IDS`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  OSM_BUILDING_KIT_IDS,
  OSM_BUILDING_PROFILES,
  osmBuildingKitKey,
  type OsmBuildingProfile,
} from '../osmBuildingKit';

interface OverpassElement {
  readonly type: string;
  readonly tags?: Record<string, string>;
}

interface OsmFixture {
  readonly elements?: OverpassElement[];
}

const FIXTURES = [
  { id: '61', file: 'osm/61.json' },
  { id: '175', file: 'osm/175.json' },
  { id: '179', file: 'osm/179.json' },
] as const;

const DIR = join(process.cwd(), 'src/__tests__/fixtures');

const readFixture = (file: string): OsmFixture =>
  JSON.parse(readFileSync(join(DIR, file), 'utf8')) as OsmFixture;

const buildingTagsOf = (fixture: OsmFixture): Array<Record<string, string>> =>
  (fixture.elements ?? [])
    .filter((e) => e.tags?.['building'])
    .map((e) => e.tags ?? {});

const parseHeightM = (tags: Record<string, string>): number => {
  const raw = tags['height'] ?? tags['building:height'];
  if (raw) {
    const n = Number.parseFloat(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const levels = tags['building:levels'] ?? tags['levels'];
  if (levels) {
    const n = Number.parseFloat(levels);
    if (Number.isFinite(n) && n > 0) return n * 3;
  }
  // The scenery path treats missing height as "small"; follow that so
  // this test exercises the same mapping the renderer uses.
  return 0;
};

const KIT_ID_SET = new Set(OSM_BUILDING_KIT_IDS);

describe('OSM building kit routing on real fixtures', () => {
  for (const fixture of FIXTURES) {
    describe(`fixture ${fixture.id}`, () => {
      const tags = buildingTagsOf(readFixture(fixture.file));

      it('has at least one tagged building', () => {
        expect(tags.length, `fixture ${fixture.id} buildings`).toBeGreaterThan(0);
      });

      it('routes every tag + height into a valid kit id', () => {
        for (const t of tags) {
          const { assetId, profile } = osmBuildingKitKey(t, parseHeightM(t));
          expect(
            KIT_ID_SET.has(assetId),
            `tag ${JSON.stringify(t)} resolved to ${assetId}, not in OSM_BUILDING_KIT_IDS`,
          ).toBe(true);
          expect(
            OSM_BUILDING_PROFILES as readonly string[],
            `profile ${profile}`,
          ).toContain(profile);
        }
      });
    });
  }

  it('Boston (fixture 61) draws on at least four distinct kit profiles', () => {
    // 753 buildings and a varied downtown + residential mix — a routing
    // that collapses everything onto one profile is a regression.
    const tags = buildingTagsOf(readFixture('osm/61.json'));
    const profiles = new Set<OsmBuildingProfile>();
    for (const t of tags) {
      profiles.add(osmBuildingKitKey(t, parseHeightM(t)).profile);
    }
    expect(profiles.size, `Boston profile mix: ${[...profiles].join(', ')}`).toBeGreaterThanOrEqual(4);
  });
});
