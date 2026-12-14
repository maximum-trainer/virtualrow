import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BANK_DEFAULT, BIOME_MAP, SHORE_BIOMES, SHORE_CODE, SHORE_FROM_CODE, biomeForTags, resetBiomeLog } from '../biomeMap';
import { mapOsmTagsToSceneryProfile } from '../../utils/sceneryFromTags';

const rows = Object.entries(BIOME_MAP).filter(([tag]) => !tag.endsWith('=*'));
const parents = Object.entries(BIOME_MAP).filter(([tag]) => tag.endsWith('=*'));
const bagFor = (tag: string): Record<string, string> => {
  const [key, value] = tag.split('=');
  // A wetland subtype is only ever mapped on a natural=wetland area.
  return key === 'wetland' ? { natural: 'wetland', wetland: value! } : { [key!]: value! };
};

beforeEach(() => resetBiomeLog());

describe('BIOME_MAP (#712 FR7, AC11)', () => {
  it.each(rows)('%s maps to its row', (tag, row) => {
    const got = biomeForTags(bagFor(tag), 'r', () => undefined);
    expect(got.profile).toBe(row.profile);
    expect(got.shore).toBe(row.shore);
    expect(got.level).toBe('specific');
  });

  it.each(rows)('%s agrees with mapOsmTagsToSceneryProfile on the profile', (tag, row) => {
    expect(mapOsmTagsToSceneryProfile(bagFor(tag))).toBe(row.profile);
  });

  it('has a parent row for every key it reads', () => {
    expect(parents.map(([tag]) => tag).sort()).toEqual(['landuse=*', 'leisure=*', 'natural=*', 'wetland=*']);
  });

  it('covers all five shoreline biomes (#725 FR10)', () => {
    expect(new Set(Object.values(BIOME_MAP).map((r) => r.shore))).toEqual(new Set(SHORE_BIOMES));
    for (const b of SHORE_BIOMES) expect(SHORE_FROM_CODE[SHORE_CODE[b]]).toBe(b);
  });
});

describe('biomeForTags fallback chain (#712 FR7)', () => {
  it('takes the specific row first, the most specific key winning', () => {
    expect(biomeForTags({ natural: 'wetland', wetland: 'reedbed' }).shore).toBe('reed');
    expect(biomeForTags({ natural: 'wetland', wetland: 'wet_meadow' }).shore).toBe('grass');
    expect(biomeForTags({ natural: 'sand' }, 'r', () => undefined)).toMatchObject({ shore: 'sand', level: 'specific', tag: 'natural=sand' });
  });

  it('falls back to the parent row for a value the table does not list, and logs it once per route', () => {
    const log = vi.fn();
    expect(biomeForTags({ natural: 'glacier' }, 'route-1', log)).toMatchObject({ level: 'parent', tag: 'natural=*', shore: 'grass' });
    biomeForTags({ natural: 'glacier' }, 'route-1', log);
    expect(log).toHaveBeenCalledTimes(1);
    biomeForTags({ natural: 'glacier' }, 'route-2', log);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0]![0]).toContain('natural=glacier');
  });

  it('is the bank default with none of its keys', () => {
    expect(biomeForTags({ building: 'yes' }, 'r', () => undefined)).toEqual({ ...BANK_DEFAULT, level: 'default' });
    expect(biomeForTags(undefined, 'r', () => undefined).level).toBe('default');
  });

  it('keeps sand on a beach whatever the landuse says (AC-R2 input)', () => {
    expect(biomeForTags({ natural: 'sand', landuse: 'recreation_ground' }).shore).toBe('sand');
  });
});
