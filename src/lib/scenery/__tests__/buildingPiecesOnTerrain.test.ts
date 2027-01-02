import { describe, expect, it } from 'vitest';
import type { BuildingSpec } from '../buildingKit';
import { placeOsmBuildings } from '../osmBuildingPlacement';
import { standOnTerrain } from '../terrainStanding';

// `terrain-heightmap` × `roof-clutter` / `town-aprons`: the terrain stands every
// model on its drawn ground, and only a piece that says what it stands on keeps
// its height over it. A roof plant without that sank to the ground in its block.
const blocks: BuildingSpec[] = Array.from({ length: 30 }, (_, i) => ({ x: 200 + i * 40, z: -300, halfWidth: 12, halfDepth: 8, height: 26, roofShape: 'flat', tagKind: 'commercial', id: 4000 + i }));

// A hill rising 1 m every 10 m east, far from any water.
const hill = {
  groundHeightAt: (x: number) => 5 + x / 10,
  shoreAt: () => ({ shoreM: 500, progress: 0.5, side: 'left' as const, relief: 0 }),
};

const placedOnHill = () => {
  const placed = placeOsmBuildings({
    buildings: blocks,
    course: null,
    caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
    climate: 'na-east',
    options: { roofClutter: true, townAprons: true, bankFooting: true },
    footing: () => 0,
    halfWidthAt: () => 30,
  });
  return standOnTerrain(placed.groups, hill, 1);
};

const nearest = <I extends { position: [number, number, number] }>(list: readonly I[], p: I): I =>
  list.reduce((a, b) => (Math.hypot(b.position[0] - p.position[0], b.position[2] - p.position[2]) < Math.hypot(a.position[0] - p.position[0], a.position[2] - p.position[2]) ? b : a));

describe('building pieces on the terrain', () => {
  it('keeps a roof piece on its own roof, up the hill with its building', () => {
    const groups = placedOnHill();
    const pieces = groups.filter((g) => g.id.startsWith('d-osm-roof-plant-')).flatMap((g) => g.instances);
    const bases = groups.filter((g) => !g.id.startsWith('d-osm-roof-plant-') && g.id !== 'd-osm-apron').flatMap((g) => g.instances);
    expect(pieces.length).toBeGreaterThan(0);
    for (const p of pieces) {
      const over = p.position[1] - nearest(bases, p).position[1];
      expect(over).toBeGreaterThan(15);
      expect(over).toBeLessThan(40);
    }
  });

  it('lays an apron at its building\'s foot, not at its own spot on the slope', () => {
    const groups = placedOnHill();
    const aprons = groups.find((g) => g.id === 'd-osm-apron')?.instances ?? [];
    const bases = groups.filter((g) => !g.id.startsWith('d-osm-roof-plant-') && g.id !== 'd-osm-apron').flatMap((g) => g.instances);
    expect(aprons.length).toBeGreaterThan(0);
    for (const a of aprons) {
      const over = a.position[1] - nearest(bases, a).position[1];
      expect(over).toBeGreaterThanOrEqual(0);
      expect(over).toBeLessThan(0.1);
    }
  });
});
