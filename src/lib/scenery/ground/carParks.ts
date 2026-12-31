/** `house-grounds` — car parks, mapped and beside big buildings, their way in, and the cars in their bays. */
import { boxPatch, linePatches, type Box, type Point } from '../groundPatches';
import { closest, wallPoint, wallsOf, yawAlong } from './geometry';
import { ROLL } from './rolls';
import { DRIVE_MAX_M, type GroundSite } from './site';
import type { GroundHouse, GroundProp, Roll } from './types';

export const BAY_M = 2.5;
export const BAY_DEPTH_M = 5;
export const AISLE_M = 6;
/** A building with this much ground under it may have a car park, m². */
export const LOT_MIN_AREA_M2 = 260;
export const LOT_CHANCE = 0.65;
/** An invented car park or a parked car lies on no steeper ground than this, metres a metre. */
export const LOT_SLOPE_MAX = 0.16;

/** A car park on the first side of `h` with room for one, those beside it as the river sees it first. */
export const lotBeside = (h: GroundHouse, inland: Point, free: (x: number, z: number) => boolean): Box | null => {
  const sides = wallsOf(h)
    .map(({ n, off, half }, i) => ({ n, off, face: half, yaw: i < 2 ? h.yaw + Math.PI / 2 : h.yaw, facing: n[0] * inland[0] + n[1] * inland[1] }))
    // Beside the building, where the rower sees it, before behind or in front.
    .sort((p, q) => Math.abs(p.facing - 0.1) - Math.abs(q.facing - 0.1));
  for (const depth of [2 * BAY_DEPTH_M + AISLE_M, BAY_DEPTH_M + AISLE_M]) {
    for (const side of sides) {
      const halfAlong = (BAY_M * Math.max(5, Math.min(16, Math.floor((2 * side.face) / BAY_M)))) / 2;
      const out = side.off + 3 + depth / 2;
      const lot: Box = { x: h.x + side.n[0] * out, z: h.z + side.n[1] * out, yaw: side.yaw, halfAlong, halfAcross: depth / 2 };
      const lc = Math.cos(lot.yaw);
      const ls = Math.sin(lot.yaw);
      let ok = true;
      for (let u = -halfAlong; ok && u <= halfAlong; u += Math.max(2, halfAlong / 4)) {
        for (let v = -depth / 2; ok && v <= depth / 2; v += depth / 5) ok = free(lot.x + lc * u - ls * v, lot.z + ls * u + lc * v);
      }
      if (ok) return lot;
    }
  }
  return null;
};

/** Cars in a little over half the bays, along both long sides where the lot is deep enough. */
export const parkedCars = (lot: Box, roll: Roll): GroundProp[] => {
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const bays = Math.floor((2 * lot.halfAlong) / BAY_M);
  const rows = 2 * lot.halfAcross >= 2 * BAY_DEPTH_M + AISLE_M - 0.5 ? [-1, 1] : 2 * lot.halfAcross >= BAY_DEPTH_M ? [1] : [];
  const out: GroundProp[] = [];
  for (const row of rows) {
    for (let k = 0; k < bays; k += 1) {
      const u = -lot.halfAlong + (k + 0.5) * BAY_M;
      const v = row * (lot.halfAcross - BAY_DEPTH_M / 2);
      const x = lot.x + c * u - s * v;
      const z = lot.z + s * u + c * v;
      if (roll(x, z, ROLL.bayTaken) > 0.55) continue;
      // Nose in, or backed in.
      const nose = roll(x, z, ROLL.bayNoseIn) < 0.75 ? row : -row;
      out.push({ what: 'car', x, z, yaw: yawAlong(-s * nose, c * nose) + (roll(x, z, ROLL.bayAskew) - 0.5) * 0.06, pick: roll(x, z, ROLL.bayColour) });
    }
  }
  return out;
};

/** Every car park the site has: its ground, its cars, and the way in from the nearest street. */
export const layCarParks = (site: GroundSite): void => {
  for (const lot of site.lots) {
    site.patches.push(boxPatch('lot', lot));
    site.props.push(...parkedCars(lot, site.roll).filter((car) => site.slopeAt(car.x, car.z) <= LOT_SLOPE_MAX));
    const reach = DRIVE_MAX_M + lot.halfAlong;
    const way = site.segments.near(lot.x, lot.z, reach).filter((s) => s.drivable).map((s) => closest(lot.x, lot.z, s.a, s.b)).sort((p, q) => p.d - q.d)[0];
    if (!way || way.d >= reach) continue;
    const from = wallPoint(lot, [(way.x - lot.x) / (way.d || 1), (way.z - lot.z) / (way.d || 1)]);
    if (site.clear(from, [way.x, way.z], 2.4)) site.patches.push(...linePatches('asphalt', [from, [way.x, way.z]], 2.6));
  }
};
