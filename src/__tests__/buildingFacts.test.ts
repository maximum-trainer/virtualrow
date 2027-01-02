import { describe, expect, it } from 'vitest';
import { buildingFacts } from '../lib/utils/buildingFacts';
import { builtFormFromElements } from '../lib/adapters/landscapeService';
import { routeFrame } from '../lib/adapters/landscapeArea';

describe('what the map knows about a building', () => {
  it('reads roof, walls, age, protection, use and name', () => {
    expect(buildingFacts({
      building: 'apartments', 'roof:shape': 'mansard', 'roof:levels': '2', 'roof:material': 'roof_tiles', 'roof:colour': 'darkred',
      'building:colour': 'white', 'building:material': 'plaster', start_date: '~1890', heritage: '4', shop: 'bakery', name: 'Haus am Kai',
    })).toEqual({
      roofShape: 'mansard', roofLevels: 2, roofMaterial: 'roof_tiles', roofColour: 'darkred',
      colour: 'white', material: 'plaster', year: 1890, heritage: true, use: 'bakery', name: 'Haus am Kai',
    });
  });

  it('says nothing where the map does', () => {
    expect(buildingFacts({ building: 'yes', 'roof:levels': 'two', start_date: 'C19', heritage: 'no', shop: 'vacant' })).toEqual({});
    expect(buildingFacts(undefined)).toEqual({});
  });

  it.each([['1925', 1925], ['1958-06-01', 1958], ['before 1910', 1910], ['1960s', 1960], ['12', undefined]])('reads the year of %s', (raw, year) => {
    expect(buildingFacts({ start_date: raw }).year).toBe(year);
  });

  it('a landscape footprint carries them', () => {
    const coordinates = [{ lat: 53.5, lng: 10 }, { lat: 53.504, lng: 10 }];
    const geometry = [[53.501, 10.001], [53.5011, 10.001], [53.5011, 10.0012], [53.501, 10.001]].map(([lat, lon]) => ({ lat: lat!, lon: lon! }));
    const { footprints } = builtFormFromElements([{ type: 'way', id: 1, tags: { building: 'house', 'roof:shape': 'hipped', start_date: '1901' }, geometry }], routeFrame(coordinates)!);
    expect(footprints[0]).toMatchObject({ kind: 'house', roofShape: 'hipped', year: 1901 });
  });
});
