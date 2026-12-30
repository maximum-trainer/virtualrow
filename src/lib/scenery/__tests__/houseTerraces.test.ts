import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { cellHash } from '../seededRandom';
import { boxDistance } from '../groundPatches';
import { standingGround, terraceBox } from '../ground/houseTerraces';
import { ROLL } from '../ground/rolls';
import type { GroundHouse, Roll } from '../ground/types';

const roll: Roll = (x, z, salt) => cellHash(Math.round(x * 2), Math.round(z * 2), salt);
const metres = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const house = fc.record({ x: metres(-500, 500), z: metres(-500, 500), yaw: metres(-3, 3), halfAlong: metres(3, 20), halfAcross: metres(3, 12), use: fc.constantFrom('home', 'block', 'works', 'other') });

describe('rolls', () => {
  it('gives each question a salt of its own, so no two answers go together', () => {
    const salts = Object.values(ROLL);
    expect(new Set(salts).size).toBe(salts.length);
  });
});

describe('houseTerraces', () => {
  it('sets a terrace against the wall, outside the house, and only where it fits before the bank', () => {
    fc.assert(fc.property(house, metres(0, 60), metres(-3, 3), (h: GroundHouse, room, facing) => {
      const box = terraceBox(h, [Math.cos(facing), Math.sin(facing)], room, roll);
      if (!box) return;
      const deep = 2 * Math.min(Math.abs(boxDistance(h, box.x, box.z)), Infinity);
      expect(deep).toBeGreaterThan(2);
      expect(deep).toBeLessThanOrEqual(room - 1 + 1e-6);
      expect(['home', 'block']).toContain(h.use);
    }));
  });

  it('puts ground under every building, whatever it is used for', () => {
    fc.assert(fc.property(house, metres(0, 60), (h: GroundHouse, room) => {
      expect(standingGround(h, [0, 1], room, roll).length).toBeGreaterThan(0);
    }));
  });
});
