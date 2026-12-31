import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { boxDistance, boxIndex, boxPatch, linePatches, patchBox, type GroundPatch, type PatchKind } from '../groundPatches';
import { BAY_M, parkedCars } from '../ground/carParks';
import { wallPoint } from '../ground/geometry';
import { BANK_CLEAR_M } from '../ground/site';
import type { GroundHouse, GroundPlanInput } from '../ground/types';
import { BENCH_REACH_M, FURNITURE_REACH_M } from '../ground/wayFurniture';
import { groundPlanSteps } from '../groundPlan';
import { runSteps } from '../../utils/steps';
import { housesOfModels, housesOfSpecs, isGroundPlant, isTallVerge, keptClear, mownVerge, TRODDEN_REACH_M, propModel, CAR_IDS, useOfModel } from '../routeGround';
import { buildingSpecToKitInstance } from '../buildingKit';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { packWay } from '../../utils/groundWays';
import { STREET_STYLES } from '../streetStyles';
import { WALK_M } from '../groundPatches';

const HALF = 20;
/** A river due east, 40 m wide: its right bank is at z > 20. */
const plan = (over: Partial<GroundPlanInput> = {}) =>
  runSteps(groundPlanSteps({
    course: [[0, 0], [1000, 0], [2000, 0]],
    lengthM: 2000,
    halfWidthAt: () => HALF,
    houses: [],
    ways: [],
    bankAt: () => ({ kind: 'soft', land: 'town' }),
    options: { grounds: true, ways: true, trails: true },
    ...over,
  }));
const home = (x: number, z: number, over: Partial<GroundHouse> = {}): GroundHouse => ({ x, z, yaw: 0, halfAlong: 5, halfAcross: 4, use: 'home', ...over });
const at = (patches: readonly GroundPatch[], x: number, z: number): PatchKind[] =>
  patches.filter((p) => boxDistance(patchBox(p), x, z) < 0).map((p) => p.kind);
const LAID: PatchKind[] = ['gravel', 'paving', 'path', 'asphalt', 'lot', 'road'];
const laid = (kinds: PatchKind[]) => kinds.filter((k) => LAID.includes(k));

describe('ground patches', () => {
  it('measures a box from its edge, negative inside', () => {
    const box = { x: 10, z: 5, yaw: Math.PI / 2, halfAlong: 4, halfAcross: 1 };
    expect(boxDistance(box, 10, 5)).toBeCloseTo(-1);
    expect(boxDistance(box, 10, 9)).toBeCloseTo(0);
    expect(boxDistance(box, 14, 5)).toBeCloseTo(3);
    const back = patchBox(boxPatch('lot', box));
    expect(back.halfAlong).toBeCloseTo(4);
    expect(boxDistance(back, 10, 9)).toBeCloseTo(0);
  });

  it('covers a line without a gap at its bends', () => {
    const patches = linePatches('path', [[0, 0], [20, 0], [32, 12]], 1);
    for (const [x, z] of [[0, 0], [10, 0.9], [20, 0], [20.4, 0.3], [26, 6]] as const) expect(at(patches, x, z)).toContain('path');
  });

  it('finds what a full search finds', () => {
    const coordinate = fc.double({ min: -200, max: 200, noNaN: true });
    const box = fc.record({ x: coordinate, z: coordinate, yaw: fc.double({ min: -3, max: 3, noNaN: true }), halfAlong: fc.double({ min: 0.5, max: 60, noNaN: true }), halfAcross: fc.double({ min: 0.5, max: 10, noNaN: true }) });
    fc.assert(fc.property(fc.array(box, { maxLength: 12 }), coordinate, coordinate, fc.double({ min: 0, max: 120, noNaN: true }), (boxes, x, z, margin) => {
      const index = boxIndex<number>();
      boxes.forEach((b, i) => index.add(b, i));
      expect(index.hit(x, z, margin) !== null).toBe(boxes.some((b) => boxDistance(b, x, z) < margin));
      expect(index.near(x, z, margin)).toEqual(boxes.flatMap((b, i) => (boxDistance(b, x, z) < margin ? [i] : [])));
    }));
  });
});

describe('the plan in stages', () => {
  it('pauses between the ways, the grounds and the trails, so none holds the page for all of them', () => {
    const steps = (options: GroundPlanInput['options']) => {
      const run = groundPlanSteps({ course: [[0, 0], [1000, 0]], lengthM: 1000, halfWidthAt: () => HALF, houses: [], ways: [], bankAt: () => ({ kind: 'soft', land: 'park' }), options });
      let n = 0;
      while (run.next().done !== true) n += 1;
      return n;
    };
    expect(steps({ grounds: false, ways: false, trails: false })).toBe(0);
    expect(steps({ grounds: true, ways: true, trails: true, furniture: true })).toBeGreaterThanOrEqual(4);
  });
});

describe('house-grounds', () => {
  it('stands every home on a terrace inside a bed, and gives it a way out', () => {
    const { patches } = plan({ houses: [home(400, 50)] });
    expect(at(patches, 400, 45.6)).toEqual(expect.arrayContaining(['bed']));
    expect(laid(at(patches, 405.5, 50)).length).toBeGreaterThan(0);
    // Inland, away from the water.
    expect(laid(at(patches, 400, 64)).length).toBeGreaterThan(0);
    // Not all over the meadow.
    expect(at(patches, 430, 50)).toEqual([]);
  });

  it('lays one lane behind a row of homes, away from the water', () => {
    const houses = [0, 1, 2, 3, 4].map((i) => home(400 + i * 35, 50 + (i % 2) * 4));
    const { patches } = plan({ houses });
    for (let x = 400; x <= 540; x += 10) {
      const found = Array.from({ length: 20 }, (_, k) => laid(at(patches, x, 58 + k))).some((k) => k.length > 0);
      expect(found, `lane at ${x}`).toBe(true);
    }
  });

  it('takes a drive to the mapped street, and lays no lane of its own then', () => {
    const street = { kind: 'lane' as const, hard: true, d: packWay([[300, 80], [600, 80]]) };
    const { patches } = plan({ houses: [home(400, 50), home(440, 50)], ways: [street] });
    const across = (z: number) => Array.from({ length: 11 }, (_, k) => laid(at(patches, 395 + k, z))).flat();
    expect(across(66).length).toBeGreaterThan(0);
    // Straight out from the wall, no wider than a car needs.
    expect(across(66).length).toBeLessThan(5);
    expect(across(100)).toEqual([]);
  });

  it('lays nothing but beds and terraces on a house, and never a way through one', () => {
    const position = fc.record({ x: fc.integer({ min: 100, max: 700 }), z: fc.integer({ min: 40, max: 110 }) });
    fc.assert(fc.property(fc.uniqueArray(position, { minLength: 1, maxLength: 10, selector: (p) => `${Math.round(p.x / 24)},${Math.round(p.z / 24)}` }), (at0) => {
      const houses = at0.map((p) => home(p.x, p.z));
      const { patches } = plan({ houses });
      for (const p of patches.filter((q) => q.half === 1.45 || q.half === 1.8 || q.half === 2.4)) {
        for (const t of [0.3, 0.5, 0.7]) {
          const x = p.ax + (p.bx - p.ax) * t;
          const z = p.az + (p.bz - p.az) * t;
          expect(houses.some((h) => boxDistance(h, x, z) < -0.2)).toBe(false);
        }
      }
    }), { numRuns: 40 });
  });

  it('keeps every surface off the water, whatever the house', () => {
    fc.assert(fc.property(fc.integer({ min: 27, max: 90 }), fc.constantFrom('home', 'block', 'works', 'other'), (z, use) => {
      const { patches } = plan({ houses: [home(400, z, { use })] });
      for (const p of patches) {
        const box = patchBox(p);
        const reach = Math.abs(Math.sin(box.yaw)) * box.halfAlong + Math.abs(Math.cos(box.yaw)) * box.halfAcross;
        expect(box.z - reach).toBeGreaterThan(HALF);
      }
    }));
  });

  it('gives big buildings car parks more often than not, clear of the bank, and homes none', () => {
    const blocks = Array.from({ length: 12 }, (_, i) => home(100 + i * 150, 60, { use: 'block', halfAlong: 14, halfAcross: 8 }));
    const lots = plan({ houses: blocks }).patches.filter((p) => p.kind === 'lot');
    expect(lots.length).toBeGreaterThan(4);
    expect(lots.length).toBeLessThan(12);
    for (const lot of lots) expect(Math.min(lot.az, lot.bz)).toBeGreaterThan(HALF + BANK_CLEAR_M);
    expect(plan({ houses: blocks.map((b) => ({ ...b, use: 'home' as const })) }).patches.some((p) => p.kind === 'lot')).toBe(false);
  });

  it('on a hill, lays no drive up a wall, no car park on a slope, and no terrace on stilts', () => {
    const blocks = Array.from({ length: 12 }, (_, i) => home(100 + i * 150, 60, { use: 'block', halfAlong: 14, halfAcross: 8 }));
    const homes = Array.from({ length: 40 }, (_, i) => home(60 + i * 45, 50));
    const hill = (rise: number) => (_x: number, z: number) => Math.max(0, z - HALF) * rise;
    const counts = (rise: number) => {
      const lots = plan({ houses: blocks, groundAt: hill(rise) });
      const { patches, props } = plan({ houses: homes, groundAt: hill(rise) });
      return {
        lots: lots.patches.filter((p) => p.kind === 'lot').length,
        // Drives and lanes, not the strip of gravel round a house.
        drives: patches.filter((p) => (p.kind === 'gravel' || p.kind === 'asphalt') && [1.45, 1.8, 2.4].includes(p.half)).length,
        terraces: props.filter((p) => p.what === 'terrace').length,
      };
    };
    const [flat, gentle, steep] = [counts(0), counts(0.08), counts(0.7)];
    expect(gentle.lots).toBe(flat.lots);
    expect(gentle.drives).toBe(flat.drives);
    expect(gentle.terraces).toBeGreaterThan(flat.terraces / 2);
    expect(steep).toEqual({ lots: 0, drives: 0, terraces: 0 });
  });

  it('parks cars inside their bays, some bays empty', () => {
    const lot = { x: 0, z: 0, yaw: 0.4, halfAlong: 20, halfAcross: 8 };
    const cars = parkedCars(lot, (x, z, salt) => Math.abs(Math.sin(x * 12.9 + z * 78.2 + salt)));
    expect(cars.length).toBeGreaterThan(6);
    expect(cars.length).toBeLessThan((2 * 40) / BAY_M);
    for (const c of cars) expect(boxDistance(lot, c.x, c.z)).toBeLessThan(-1.2);
  });

  it('raises a terrace to the water at some homes, off the bank, with a parasol on its deck at some of those', () => {
    const homes = Array.from({ length: 40 }, (_, i) => home(60 + i * 45, 50));
    const { props } = plan({ houses: homes });
    const decks = props.filter((p) => p.what === 'terrace');
    expect(decks.length).toBeGreaterThan(20);
    expect(decks.length).toBeLessThan(38);
    for (const d of decks) {
      // On the river's side of the house, clear of the bank.
      expect(d.z).toBeLessThan(46);
      expect(d.z).toBeGreaterThan(HALF + BANK_CLEAR_M);
    }
    const parasols = props.filter((p) => p.what === 'parasol');
    expect(parasols.length).toBeGreaterThan(3);
    for (const p of parasols) expect(p.lift === 0 || decks.some((d) => d.x === p.x && d.z === p.z)).toBe(true);
    expect(plan({ houses: homes.map((h) => ({ ...h, z: 28 })) }).props.some((p) => p.what === 'terrace')).toBe(false);
  });

  it('plants shrubs along the walls the river sees, clear of doors and terraces, none behind or at a works', () => {
    const homes = Array.from({ length: 20 }, (_, i) => home(60 + i * 60, 50));
    const shrubs = (use: GroundHouse['use']) => plan({ houses: homes.map((h) => ({ ...h, use })) }).props.filter((p) => p.what === 'shrubs' && p.lift === undefined);
    const at0 = shrubs('home');
    expect(at0.length).toBeGreaterThan(20);
    for (const p of at0) {
      const h = homes.find((q) => Math.abs(q.x - p.x) < 10)!;
      // Against the wall, outside it.
      expect(boxDistance(h, p.x, p.z)).toBeGreaterThan(0.4);
      expect(boxDistance(h, p.x, p.z)).toBeLessThan(0.8);
      expect(p.z).toBeLessThan(h.z + h.halfAcross);
    }
    expect(shrubs('works')).toEqual([]);
  });

  it('plants the river edge of a terrace, on it, with a gap for the steps', () => {
    const homes = Array.from({ length: 20 }, (_, i) => home(60 + i * 60, 50, { halfAlong: 9 }));
    const onDeck = plan({ houses: homes }).props.filter((p) => p.what === 'shrubs' && p.lift !== undefined);
    const planted = homes.filter((h) => onDeck.some((p) => Math.abs(p.x - h.x) < 12));
    expect(planted.length).toBeGreaterThan(10);
    for (const h of planted) {
      const own = onDeck.filter((p) => Math.abs(p.x - h.x) < 12);
      // Out at the edge, not at the wall, on the river's side.
      for (const p of own) {
        expect(boxDistance(h, p.x, p.z)).toBeGreaterThan(1.2);
        expect(p.z).toBeLessThan(h.z - h.halfAcross);
      }
      expect(own.length * 3).toBeLessThanOrEqual(2 * h.halfAlong - 3);
    }
  });

  it('sets tables under parasols of one colour before some of the blocks by the water', () => {
    const blocks = Array.from({ length: 12 }, (_, i) => home(100 + i * 150, 50, { use: 'block', halfAlong: 14, halfAcross: 8 }));
    const parasols = plan({ houses: blocks }).props.filter((p) => p.what === 'parasol');
    const cafes = blocks.map((b) => parasols.filter((p) => Math.abs(p.x - b.x) < 20)).filter((c) => c.length > 0);
    expect(cafes.length).toBeGreaterThan(1);
    expect(cafes.length).toBeLessThan(10);
    for (const c of cafes) expect(new Set(c.map((p) => p.pick)).size).toBe(1);
  });

  it('leaves a box where a line from its centre meets the wall', () => {
    expect(wallPoint({ x: 0, z: 0, yaw: 0, halfAlong: 5, halfAcross: 3 }, [0, 1])).toEqual([0, 3]);
  });
});

describe('mapped-ways', () => {
  it('draws a way where it runs, and moves what the water covers onto the bank', () => {
    const path = { kind: 'foot' as const, hard: true, d: packWay([[100, 40], [200, 40], [300, 19], [400, 19]]) };
    const { patches } = plan({ ways: [path] });
    expect(at(patches, 150, 40)).toContain('path');
    expect(at(patches, 370, HALF + BANK_CLEAR_M + 1)).toContain('path');
    expect(at(patches, 370, 19)).toEqual([]);
  });

  it('ends a way that crosses the river at its banks', () => {
    const path = { kind: 'foot' as const, hard: true, d: packWay([[500, -60], [500, 60]]) };
    const { patches } = plan({ ways: [path] });
    expect(at(patches, 500, 0)).toEqual([]);
    expect(at(patches, 500, 40)).toContain('path');
    expect(at(patches, 500, -40)).toContain('path');
  });

  it('leaves a bridge\'s approach to its ramp, and draws the same road where no bridge is', () => {
    const road = { kind: 'road' as const, hard: true, d: packWay([[500, 25], [500, 120]]) };
    expect(at(plan({ ways: [road] }).patches, 500, 40)).toContain('road');
    const { patches } = plan({ ways: [road], crossings: [500] });
    expect(at(patches, 500, 40)).toEqual([]);
    expect(at(patches, 500, 110)).toContain('road');
    // A riverside street passes under it.
    const along = { kind: 'road' as const, hard: true, d: packWay([[400, 40], [600, 40]]) };
    expect(at(plan({ ways: [along], crossings: [500] }).patches, 500, 40)).toContain('road');
  });

  it('never moves a way, or a trail\'s spur, onto another leg\'s water', () => {
    // Up one leg and back down another 45 m beside it: the bank between them is 5 m wide.
    const course: GroundPlanInput['course'] = [[0, 0], [600, 0], [600, 45], [0, 45]];
    const { patches } = plan({
      course, lengthM: 1245, ways: [{ kind: 'cycle', hard: true, d: packWay([[50, 14], [550, 14]]) }],
      bankAt: () => ({ kind: 'soft', land: 'park' }), options: { grounds: false, ways: true, trails: true },
    });
    expect(patches.some((p) => p.kind === 'trail')).toBe(true);
    const fromLeg = (x: number, z: number) => Math.min(...course.slice(1).map((b, i) => {
      const a = course[i] ?? b;
      return boxDistance(patchBox({ kind: 'path', ax: a[0], az: a[1], bx: b[0], bz: b[1], half: 0 }), x, z);
    }));
    for (const p of patches) expect(fromLeg((p.ax + p.bx) / 2, (p.az + p.bz) / 2), JSON.stringify(p)).toBeGreaterThan(HALF - 0.5);
  });

  it('draws none with the option off', () => {
    const path = { kind: 'foot' as const, hard: true, d: packWay([[100, 40], [200, 40]]) };
    expect(plan({ ways: [path], options: { grounds: true, ways: false, trails: false } }).patches).toEqual([]);
  });
});

describe('field-trails', () => {
  const trails = (over: Partial<GroundPlanInput>) => plan(over).patches.filter((p) => p.kind === 'trail');
  it('wears a trail along a natural park bank, not in a town, on a quay or in a harbour', () => {
    expect(trails({ bankAt: () => ({ kind: 'soft', land: 'park' }) }).length).toBeGreaterThan(50);
    expect(trails({ bankAt: () => ({ kind: 'soft', land: 'town' }) })).toEqual([]);
    expect(trails({ bankAt: () => ({ kind: 'quay', land: 'park' }) })).toEqual([]);
    expect(trails({ bankAt: () => ({ kind: 'soft', land: 'harbour' }) })).toEqual([]);
  });

  it('leaves the bank to a mapped path and to gardens', () => {
    const path = { kind: 'foot' as const, hard: true, d: packWay([[0, 26], [2000, 26]]) };
    const bankAt = () => ({ kind: 'soft' as const, land: 'park' as const });
    expect(trails({ bankAt, ways: [path], landSide: 'right' })).toEqual([]);
    const near = trails({ bankAt, houses: [home(400, 34)], landSide: 'right' });
    expect(near.every((p) => boxDistance(home(400, 34), p.ax, p.az) > 8)).toBe(true);
  });
});

describe('way-furniture', () => {
  const path = { kind: 'foot' as const, hard: true, d: packWay([[0, 28], [600, 28]]) };
  const spur = { kind: 'foot' as const, hard: true, d: packWay([[300, 28], [300, 90]]) };
  const lane = { kind: 'lane' as const, hard: true, d: packWay([[700, 60], [1200, 60]]) };
  const options = { grounds: true, ways: true, trails: false, furniture: true };
  const props = (over: Partial<GroundPlanInput> = {}) => plan({ ways: [path, spur, lane], options, ...over }).props;

  it('sets benches by the riverside path, facing the water, none on a way', () => {
    const benches = props().filter((p) => p.what === 'bench');
    expect(benches.length).toBeGreaterThan(3);
    for (const b of benches) {
      expect(b.z).toBeGreaterThan(29);
      expect(b.z - HALF).toBeLessThan(BENCH_REACH_M + 3);
      // Its front, -Z turned by the yaw, looks at the river (z falling).
      if (b.x < 280 || b.x > 320) expect(-Math.cos(b.yaw)).toBeCloseTo(-1, 1);
    }
  });

  it('lights the town\'s ways and strings poles along a country lane', () => {
    const town = props().map((p) => p.what);
    expect(town).toContain('lamp');
    expect(town).not.toContain('pole');
    const country = props({ bankAt: () => ({ kind: 'soft', land: 'meadow' }) }).map((p) => p.what);
    expect(country).toContain('pole');
    expect(country).not.toContain('lamp');
  });

  it('puts speed limit signs up along the streets, lamps or not, far apart', () => {
    const street = { kind: 'lane' as const, hard: true, d: packWay([[0, 45], [2000, 45]]) };
    for (const land of ['town', 'meadow'] as const) {
      const all = props({ ways: [street], bankAt: () => ({ kind: 'soft', land }) });
      const signs = all.filter((p) => p.what === 'sign-limit').map((p) => p.x).sort((a, b) => a - b);
      expect(signs.length, land).toBeGreaterThan(3);
      expect(signs.length, land).toBeLessThan(20);
      signs.slice(1).forEach((x, i) => expect(x - signs[i]!).toBeGreaterThan(90));
      // Nothing stands in anything else.
      all.forEach((p, i) => all.slice(i + 1).forEach((q) => expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(0.9)));
    }
  });

  it('stands nothing out of the rower\'s sight or in the water, and nothing with the option off', () => {
    for (const p of props()) {
      expect(p.z).toBeGreaterThan(HALF);
      expect(p.z).toBeLessThan(HALF + FURNITURE_REACH_M + 1);
    }
    expect(props({ options: { ...options, furniture: false } })).toEqual([]);
  });

  it('stands nothing on a way, a drive or a car park, whatever meets there', () => {
    const crossing: GroundPlanInput['ways'] = [200, 420, 640, 860, 1080].flatMap((x) => [
      { kind: 'foot' as const, hard: true, d: packWay([[x, 26], [x + 30, 60]]) },
      { kind: 'cycle' as const, hard: true, d: packWay([[x + 30, 60], [x + 90, 62]]) },
      { kind: 'lane' as const, hard: true, d: packWay([[x + 30, 60], [x + 32, 120]]) },
      { kind: 'parking' as const, hard: true, d: packWay([[x + 95, 45], [x + 135, 45], [x + 135, 62], [x + 95, 62], [x + 95, 45]]) },
    ]);
    const { patches, props: all } = plan({ ways: crossing, options });
    const things = all.filter((p) => p.what !== 'car');
    expect(things.map((p) => p.what)).toEqual(expect.arrayContaining(['bench', 'lamp', 'fingerpost', 'sign-parking']));
    const hard = patches.filter((p) => ['path', 'gravel', 'asphalt', 'road', 'lot'].includes(p.kind)).map(patchBox);
    for (const p of things) expect(hard.some((b) => boxDistance(b, p.x, p.z) < 0), `${p.what} at ${p.x}, ${p.z}`).toBe(false);
  });

  it('draws each from the kit', () => {
    expect(propModel({ what: 'car', pick: 1 })).toBe(CAR_IDS[CAR_IDS.length - 1]);
    expect(propModel({ what: 'car', pick: 0 })).toBe(CAR_IDS[0]);
    expect(propModel({ what: 'bench', pick: 0.4 })).toBe('f37-park-bench');
    expect(propModel({ what: 'parasol', pick: 1 })).toBe('s12-parasol-red');
    expect(propModel({ what: 'terrace', pick: 0 })).toBe('s14-terrace-deck');
  });
});

describe('the route\'s own data', () => {
  it('stands a regional model on the box it covers', () => {
    const [house] = housesOfModels([{ id: 'd-us-01-clapboard-house', x: 10, z: 20, rotationY: Math.PI / 2, scale: 1 }]);
    expect(house?.use).toBe('home');
    expect(boxDistance(house!, 10, 20)).toBeLessThan(-4);
    // Turned a quarter, its long side runs along z.
    expect(boxDistance(house!, 10, 25.5)).toBeLessThan(0);
    expect(boxDistance(house!, 15.5, 20)).toBeGreaterThan(0);
    expect(housesOfModels([{ id: 'f37-park-bench', x: 0, z: 0, rotationY: 0, scale: 1 }])).toEqual([]);
  });

  it('turns a tilted house as its ground lies, and as the map has it', () => {
    const spec = { x: 100, z: 60, halfWidth: 10, halfDepth: 4, height: 6, tagKind: 'house', yaw: Math.PI / 6 };
    const ground = housesOfSpecs([spec])[0];
    const { instance } = buildingSpecToKitInstance(spec, BUILT_IN_FOOTPRINT_LOOKUP);
    // The engine turns a model's +X to (cos r, -sin r).
    expect(Math.cos(instance.rotationY)).toBeCloseTo(Math.cos(ground?.yaw ?? NaN), 9);
    expect(-Math.sin(instance.rotationY)).toBeCloseTo(Math.sin(ground?.yaw ?? NaN), 9);
  });

  it('tells a building\'s use from its model or its map tag', () => {
    expect(useOfModel('b06-wharf-warehouse')).toBe('works');
    expect(useOfModel('d-ce-02-panelak-block')).toBe('block');
    expect(useOfModel('d-nl-02-polder-windmill')).toBeNull();
    const spec = { id: 'x', x: 0, z: 0, halfWidth: 5, halfDepth: 4, height: 6, yaw: 0.2 };
    expect(housesOfSpecs([{ ...spec, tagKind: 'house' } as never])[0]).toMatchObject({ use: 'home', yaw: 0.2, halfAlong: 5 });
    expect(housesOfSpecs([{ ...spec, height: 12, tagKind: 'house' } as never])[0]?.use).toBe('block');
    expect(housesOfSpecs([{ ...spec, tagKind: 'industrial' } as never])[0]?.use).toBe('works');
  });

  it('mows the verge along stretches of a path and always before a bench, never far from either', () => {
    const path = linePatches('path', [[0, 0], [2000, 0]], 1);
    const mown = mownVerge(path, [{ what: 'bench', x: 5000, z: 0, yaw: 0, pick: 0 }]);
    const share = Array.from({ length: 400 }, (_, i) => mown(i * 5, 5)).filter(Boolean).length / 400;
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.8);
    expect(Array.from({ length: 400 }, (_, i) => mown(i * 5, 20)).some(Boolean)).toBe(false);
    expect(mown(5005, 5)).toBe(true);
    // A trail is trodden clear beside it too, though not as far.
    const trodden = mownVerge(linePatches('trail', [[0, 0], [2000, 0]], 0.6), []);
    expect(Array.from({ length: 400 }, (_, i) => trodden(i * 5, 4)).some(Boolean)).toBe(true);
    expect(Array.from({ length: 400 }, (_, i) => trodden(i * 5, TRODDEN_REACH_M + 1)).some(Boolean)).toBe(false);
    expect(isTallVerge('f48-grass-margin')).toBe(true);
    expect(isTallVerge('e04-english-oak')).toBe(false);
  });

  it('keeps plants off the ways, not off the beds', () => {
    const kept = keptClear([boxPatch('bed', { x: 0, z: 0, yaw: 0, halfAlong: 3, halfAcross: 3 }), boxPatch('lot', { x: 20, z: 0, yaw: 0, halfAlong: 3, halfAcross: 3 })]);
    expect(kept(0, 0, 0.5)).toBe(false);
    expect(kept(23.3, 0, 0.5)).toBe(true);
    expect(isGroundPlant('e04-english-oak')).toBe(true);
    expect(isGroundPlant('f37-park-bench')).toBe(false);
  });
});

describe('regional-streets', () => {
  const streets = STREET_STYLES['central-europe'];
  const lane = { kind: 'lane' as const, hard: true, d: packWay([[0, 60], [600, 60]]) };
  const house = home(300, 78);
  const walks = (over: Partial<GroundPlanInput>) => plan({ streets, houses: [house], ways: [lane], options: { grounds: false, ways: true, trails: false }, ...over }).patches.filter((p) => p.kind === 'walk');

  it('gives a street a pavement past its houses, in the region\'s stone, and leaves the country road without', () => {
    const near = walks({});
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((p) => p.surface === 'setts' && Math.abs(p.half - 2.6 - WALK_M) < 1e-6)).toBe(true);
    expect(near.some((p) => boxDistance(patchBox(p), 300, 60) < 0)).toBe(true);
    expect(near.some((p) => boxDistance(patchBox(p), 60, 60) < 0)).toBe(false);
    expect(walks({ houses: [] })).toEqual([]);
    expect(walks({ streets: undefined })).toEqual([]);
  });

  it('lays none where the map has the footway itself, along a service way, or into the water', () => {
    expect(walks({ ways: [lane, { kind: 'foot', hard: true, d: packWay([[0, 64], [600, 64]]) }] })).toEqual([]);
    expect(walks({ ways: [{ ...lane, service: true }] })).toEqual([]);
    expect(walks({ ways: [{ ...lane, d: packWay([[0, 25.2], [600, 25.2]]) }], houses: [home(300, 40)] })).toEqual([]);
  });

  it('lays a way in what the map says, else in what the region has', () => {
    const of = (over: Partial<GroundPlanInput>) => new Set(plan({ streets, ways: [lane], options: { grounds: false, ways: true, trails: false }, ...over }).patches.map((p) => p.surface));
    expect(of({})).toEqual(new Set(['asphalt']));
    expect(of({ streets: STREET_STYLES['low-countries'] })).toEqual(new Set(['brick']));
    expect(of({ ways: [{ ...lane, surface: 'setts' }] })).toEqual(new Set(['setts']));
    expect(of({ ways: [{ ...lane, surface: 'setts' }], streets: undefined })).toEqual(new Set([undefined]));
  });

  it('paves the terrace as the region does', () => {
    const paved = plan({ streets: STREET_STYLES['southern-africa'], houses: [home(300, 60), home(400, 60), home(500, 60)], options: { grounds: true, ways: false, trails: false } }).patches.filter((p) => p.kind === 'paving');
    expect(paved.length).toBeGreaterThan(0);
    expect(new Set(paved.map((p) => p.surface))).toEqual(new Set(['brick']));
  });
});

describe('regional-lamps and regional-cars', () => {
  it('draws the region\'s lamp by where it stands, and its cars', () => {
    const boston = STREET_STYLES['north-east-america'];
    expect(propModel({ what: 'lamp', pick: 0 })).toBe('f38-lamp-post');
    expect(propModel({ what: 'lamp', pick: 0 }, { lamps: boston })).toBe(boston.pathLamp);
    expect(propModel({ what: 'lamp', pick: 0, street: true }, { lamps: boston })).toBe(boston.streetLamp);
    expect(propModel({ what: 'lamp', pick: 0, street: true }, { cars: boston.cars })).toBe('f38-lamp-post');
    expect(boston.cars).toContain(propModel({ what: 'car', pick: 0.25 }, { cars: boston.cars }));
  });

  it('turns a street light\'s arm over the street', () => {
    const { props } = plan({ ways: [{ kind: 'lane', hard: true, d: packWay([[0, 50], [600, 50]]) }], options: { grounds: false, ways: true, trails: false, furniture: true } });
    const lamps = props.filter((p) => p.what === 'lamp');
    expect(lamps.length).toBeGreaterThan(3);
    // The arm is the model's -Z, which yaw turns to (-sin, -cos).
    for (const l of lamps) expect(Math.sign(-Math.cos(l.yaw))).toBe(Math.sign(50 - l.z));
    expect(lamps.every((l) => l.street === true)).toBe(true);
  });
});
