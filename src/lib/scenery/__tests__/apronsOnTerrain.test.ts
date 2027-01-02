import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { apronsLyingLevel } from '../apronsOnTerrain';
import { FOUNDATION_MIN_M } from '../foundations';
import { APRON_ID } from '../townAprons';

const S = 0.01; // the asset scale of these instances: model units per metre
// A 16 m by 12 m apron (the kit's is 10 m a side) and a house, both at the height of their middle.
const apron = (x: number, y: number) => ({ position: [x, y, 0] as [number, number, number], rotationY: 0, scale: S, scaleXZ: [1.6 * S, 1.2 * S] as [number, number] });
const house = (x: number, y: number) => ({ position: [x, y, 0] as [number, number, number], rotationY: 0, scale: S });
const far = () => ({ shoreM: 500, progress: 0.5, side: 'left' as const, relief: 0 });

describe('apronsLyingLevel (town-aprons on the terrain)', () => {
  it('lifts no paving onto a plinth: an apron that would hang over a slope goes, its building stays', () => {
    // 1 m in 10 east: 1.6 m over the apron's 16 m.
    const terrain = { groundHeightAt: (x: number) => x / 10, shoreAt: far };
    const out = apronsLyingLevel([{ id: APRON_ID, instances: [apron(0, 0)] }, { id: 'd-osm-house-small', instances: [house(0, 0)] }], terrain, S);
    expect(out.find((g) => g.id === APRON_ID)).toBeUndefined();
    expect(out.find((g) => g.id === 'd-osm-house-small')?.instances).toHaveLength(1);
  });

  it('keeps an apron on level ground, and on ground that falls less than a foundation would fill', () => {
    const flat = { groundHeightAt: () => 2, shoreAt: far };
    expect(apronsLyingLevel([{ id: APRON_ID, instances: [apron(0, 2)] }], flat, S)[0]?.instances).toHaveLength(1);
    // Falls 0.2 m to its lowest corner: under the foundation's 0.3 m.
    const gentle = { groundHeightAt: (x: number) => x / 40, shoreAt: far };
    expect(apronsLyingLevel([{ id: APRON_ID, instances: [apron(0, 0)] }], gentle, S)[0]?.instances).toHaveLength(1);
  });

  it('keeps one on the bank strip, which is not the terrain', () => {
    const steepBank = { groundHeightAt: (x: number) => x / 10, shoreAt: () => ({ shoreM: 5, progress: 0.5, side: 'left' as const, relief: 0 }) };
    expect(apronsLyingLevel([{ id: APRON_ID, instances: [apron(0, 0)] }], steepBank, S)[0]?.instances).toHaveLength(1);
  });

  it('law: every apron kept hangs less than a foundation would fill under it', () => {
    fc.assert(
      fc.property(fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: -3, max: 3, noNaN: true }), (gx, gz, lift) => {
        const terrain = { groundHeightAt: (x: number, z: number) => gx * x + gz * z, shoreAt: far };
        for (const a of apronsLyingLevel([{ id: APRON_ID, instances: [apron(0, lift)] }], terrain, S).flatMap((g) => g.instances)) {
          for (const [x, z] of [[-8, -6], [8, -6], [-8, 6], [8, 6], [0, 6], [8, 0]] as const) {
            expect(a.position[1] - terrain.groundHeightAt(x, z)).toBeLessThan(FOUNDATION_MIN_M);
          }
        }
      }),
    );
  });
});
