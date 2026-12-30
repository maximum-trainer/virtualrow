import { describe, expect, it } from 'vitest';
import type { SceneryGlbGroup } from '../../ui/sceneryRoute';
import { packWay } from '../../utils/groundWays';
import { runSteps } from '../../utils/steps';
import { routeGroundSteps, type RouteGroundInput } from '../layRouteGround';
import { STREET_STYLES } from '../streetStyles';

const STEPS = 40;
const land = (code: string) => ({
  stepMeters: 25, left: 's'.repeat(STEPS), right: 's'.repeat(STEPS), leftPath: '-'.repeat(STEPS), rightPath: '-'.repeat(STEPS), leftLand: code.repeat(STEPS), rightLand: code.repeat(STEPS),
});
const base: RouteGroundInput = {
  options: {}, course: [[0, 0], [1000, 0]], lengthM: 1000, halfWidthAt: () => 20, landSide: undefined, buildings: [],
  ways: [{ kind: 'foot', hard: true, d: packWay([[0, 40], [1000, 40]]) }], waterfronts: undefined, streets: STREET_STYLES.other, crossingsM: [], groups: [], assetScale: 1,
};
const plant = (z: number): SceneryGlbGroup => ({ id: 'f51-garden-hedge', instances: [{ position: [500, 0, z], rotationY: 0, scale: 1 }] });
const layRouteGround = (input: RouteGroundInput) => runSteps(routeGroundSteps(input));
const ids = (input: Partial<RouteGroundInput>) => new Set(layRouteGround({ ...base, ...input })?.props.map((p) => p.id));

describe('routeGroundSteps', () => {
  it('lays nothing with every flag off, without ways to lay or without a course', () => {
    expect(layRouteGround(base)).toBeNull();
    expect(layRouteGround({ ...base, options: { mappedWays: true }, ways: [] })).toBeNull();
    expect(layRouteGround({ ...base, options: { mappedWays: true }, lengthM: 0 })).toBeNull();
  });

  it('clears what stands on a way and leaves the rest', () => {
    const laid = layRouteGround({ ...base, options: { mappedWays: true }, groups: [plant(40), plant(70)] });
    expect(laid?.patches.some((p) => p.kind === 'path')).toBe(true);
    expect(laid?.groups.flatMap((g) => g.instances.map((i) => i.position[2]))).toEqual([70]);
  });

  it('stands furniture only with way-furniture, and lamps where the bank is town', () => {
    const lamps = (set: Set<string>) => [...set].filter((id) => /lamp/.test(id));
    expect(ids({ options: { mappedWays: true }, waterfronts: land('t') }).size).toBe(0);
    expect(lamps(ids({ options: { mappedWays: true, wayFurniture: true }, waterfronts: land('t') })).length).toBeGreaterThan(0);
    expect(lamps(ids({ options: { mappedWays: true, wayFurniture: true }, waterfronts: land('g') }))).toEqual([]);
  });

  it('lays a mapped car park and its cars only with the houses\' grounds: without its building it is a dark strip in the grass', () => {
    const ways: RouteGroundInput['ways'] = [...base.ways, { kind: 'parking', hard: true, d: packWay([[400, 50], [460, 50], [460, 85], [400, 85], [400, 50]]) }];
    const laid = (houseGrounds: boolean) => layRouteGround({ ...base, ways, waterfronts: land('t'), options: { mappedWays: true, wayFurniture: true, houseGrounds } });
    const cars = (l: ReturnType<typeof laid>) => l?.props.filter((p) => p.prop.what === 'car' || p.prop.what === 'sign-parking').length ?? 0;
    expect(laid(true)?.patches.some((p) => p.kind === 'lot')).toBe(true);
    expect(cars(laid(true))).toBeGreaterThan(0);
    expect(laid(false)?.patches.some((p) => p.kind === 'lot')).toBe(false);
    expect(cars(laid(false))).toBe(0);
    expect(laid(false)?.patches.some((p) => p.kind === 'path')).toBe(true);
  });

  it('wears trails on a natural bank, none in town', () => {
    const trails = (code: string) => layRouteGround({ ...base, ways: [], options: { fieldTrails: true }, lengthM: 1000, waterfronts: land(code) })?.patches.filter((p) => p.kind === 'trail').length ?? 0;
    expect(trails('p')).toBeGreaterThan(0);
    expect(trails('t')).toBe(0);
  });
});
