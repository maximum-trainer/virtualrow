import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAMP_IDS, LAID_SURFACES, linearColour, STREET_REGIONS, STREET_STYLES, streetRegionFor, streetStyleFor } from '../lib/scenery/streetStyles';
import { TREE_CLIMATES, treeClimateFor } from '../lib/scenery/treeClimate';
import { resolveRegion } from '../lib/scene/sceneryRegion';

const styles = STREET_REGIONS.map((r) => [r, STREET_STYLES[r]] as const);
const luminance = (hex: string) => {
  const [r, g, b] = linearColour(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const at = (lat: number, lng: number) => {
  const c = [{ lat, lng }];
  return streetRegionFor(treeClimateFor(c), resolveRegion(c));
};

describe('streetRegionFor', () => {
  it.each([
    ['Henley', 51.54, -0.9, 'britain'], ['Amsterdam', 52.35, 4.9, 'low-countries'], ['Paris', 48.85, 2.35, 'france'],
    ['Prague', 50.07, 14.41, 'central-europe'], ['Hamburg', 53.57, 10, 'central-europe'], ['Stockholm', 59.3, 18, 'nordic'],
    ['Rome', 41.9, 12.5, 'mediterranean'], ['Boston', 42.36, -71.1, 'north-east-america'], ['Seattle', 47.6, -122.3, 'pacific-northwest'],
    ['Penrith', -33.7, 150.7, 'australia'], ['Mid-Atlantic', 45, -30, 'other'],
  ])('paves %s as its region does', (_, lat, lng, region) => {
    expect(at(lat, lng)).toBe(region);
  });

  it('has a style for every climate', () => {
    for (const c of TREE_CLIMATES) expect(streetStyleFor(c, null).cars.length).toBeGreaterThan(0);
  });
});

describe('STREET_STYLES', () => {
  it.each(styles)('%s: laid ground does not glare, and a path stands out from the asphalt', (_, { colours }) => {
    for (const k of ['asphalt', 'setts', 'slabs', 'brick', 'concrete', 'gravel', 'path', 'earth', 'kerb'] as const) expect(luminance(colours[k])).toBeLessThan(0.3);
    expect(luminance(colours.asphalt)).toBeLessThan(0.13);
    expect(luminance(colours.path)).toBeGreaterThan(1.7 * luminance(colours.asphalt));
    expect(luminance(colours.path)).toBeGreaterThan(luminance(colours.earth) * 0.95);
    // Paler than the grass it crosses.
    expect(linearColour(colours.earth)[1]).toBeGreaterThan(0.13);
  });

  it.each(styles)('%s: names lamps and cars the kit has', (_, s) => {
    for (const id of [s.pathLamp, s.streetLamp, ...s.cars]) expect(fs.existsSync(`public/assets/scenery/tier-${id[0]}/${id}.glb`), id).toBe(true);
    expect(LAMP_IDS.has(s.pathLamp) && LAMP_IDS.has(s.streetLamp)).toBe(true);
  });

  it('is the table in docs/art-direction.md', () => {
    const doc = fs.readFileSync('docs/art-direction.md', 'utf8');
    for (const [name, s] of styles) {
      const row = doc.split('\n').find((l) => l.startsWith(`| \`${name}\` |`));
      expect(row, name).toBeDefined();
      expect(row).toContain(`| ${s.pavement} | ${s.lane} | ${s.terrace} | ${s.drive} |`);
      const colours = doc.split('\n').filter((l) => l.startsWith(`| \`${name}\` |`))[1];
      expect(colours, `${name} colours`).toBe(`| \`${name}\` | ${(['asphalt', 'setts', 'slabs', 'brick', 'concrete', 'gravel', 'path', 'earth', 'kerb', 'centreLine', 'edgeLine'] as const).map((k) => `\`${s.colours[k]}\``).join(' | ')} |`);
    }
  });

  it('numbers the surfaces with the plain one first, so an unset lane is it', () => {
    expect(LAID_SURFACES[0]).toBe('plain');
  });
});
