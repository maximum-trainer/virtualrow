import { describe, expect, it } from 'vitest';
import { patchBox, type GroundPatch } from '../groundPatches';
import { laidLevel, withoutHousesAt } from '../routeGround';

const yard: GroundPatch = { kind: 'paving', ax: -8, az: 0, bx: 8, bz: 0, half: 6 };
const way: GroundPatch = { kind: 'path', ax: -8, az: 20, bx: 8, bz: 20, half: 1 };
const plan = { patches: [yard, way], props: [], level: { ways: [way], yards: [] }, yards: new Map([[yard, { x: 0, z: 0, yaw: 0, halfAlong: 5, halfAcross: 3 }]]) };

describe('laidLevel', () => {
  it('leaves grass where a yard would hang down a hillside, and every mapped way', () => {
    expect(laidLevel(plan, () => 3)).toEqual([yard, way]);
    expect(laidLevel(plan, (_x, z) => 0.6 * z)).toEqual([way]);
  });

  it('keeps the paving on the sides of the house that lie level', () => {
    const laid = laidLevel(plan, (_x, z) => Math.max(0, z + 1) * 0.6);
    expect(laid).toHaveLength(2);
    expect(patchBox(laid[0]!)).toMatchObject({ x: 0, z: -4.5, halfAlong: 8, halfAcross: 1.5 });
  });

  it('keeps a yard with a bank at one corner', () => {
    expect(laidLevel(plan, (x, z) => (x > 6 && z > 4 ? (x - 6) * 0.8 : 0))).toEqual([yard, way]);
  });
});

describe('withoutHousesAt', () => {
  it('drops the houses taken away, and no neighbour', () => {
    const houses = [{ x: 0, z: 0 }, { x: 12, z: 0 }];
    expect(withoutHousesAt(houses, [[0.2, 0.1]])).toEqual([{ x: 12, z: 0 }]);
    expect(withoutHousesAt(houses, [])).toEqual(houses);
  });
});
