import { describe, expect, it, vi } from 'vitest';
import {
  distanceTicks,
  drawRouteMap,
  fitLabels,
  liveRowerDots,
  niceScaleMetres,
  pointAlong,
  polylineLength,
  ROUTE_MAP_COLOURS,
  tickStepMetres,
  waterCorridorPx,
  type MetrePoint,
} from '../lib/ui/routeMapDraw';

/** A context that records every call and every style it was given. */
const recorder = () => {
  const calls: { op: string; args: unknown[]; fillStyle?: unknown; strokeStyle?: unknown; lineWidth?: number; font?: string }[] = [];
  const state: Record<string, unknown> = {};
  const gradient = { addColorStop: vi.fn() };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'createRadialGradient') return () => gradient;
      return (...args: unknown[]) => {
        calls.push({
          op: prop,
          args,
          fillStyle: target['fillStyle'],
          strokeStyle: target['strokeStyle'],
          lineWidth: target['lineWidth'] as number,
          font: target['font'] as string,
        });
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, texts: () => calls.filter((c) => c.op === 'fillText').map((c) => c.args[0]) };
};

const boundsOf = (pts: MetrePoint[]) => {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
};

/** A 3.5 km dog-leg. */
const COURSE: MetrePoint[] = [
  { x: 0, y: 0 },
  { x: 2000, y: 0 },
  { x: 2000, y: 1500 },
];
const draw = (
  points: MetrePoint[],
  extra: { progressPercent?: number; highlightMode?: boolean; landLegs?: { from: MetrePoint; to: MetrePoint }[] } = {},
) => {
  const r = recorder();
  drawRouteMap(r.ctx, { points, bounds: boundsOf(points), width: 400, height: 300, ...extra });
  return r;
};

describe('distance ticks (#738)', () => {
  it('places one tick per whole km along the course, not at the start or finish', () => {
    const ticks = distanceTicks(COURSE, 1000);
    expect(ticks.map((t) => t.km)).toEqual([1, 2, 3]);
    expect(ticks[0]).toMatchObject({ x: 1000, y: 0 });
    expect(ticks[1]).toMatchObject({ x: 2000, y: 0 });
    expect(ticks[2]).toMatchObject({ x: 2000, y: 1000 });
  });

  it('draws nothing for a single point or a non-positive step', () => {
    expect(distanceTicks([{ x: 0, y: 0 }], 1000)).toEqual([]);
    expect(distanceTicks(COURSE, 0)).toEqual([]);
  });

  it('widens the spacing so a long course has at most 40 ticks', () => {
    expect(tickStepMetres(2000)).toBe(1000);
    expect(tickStepMetres(40_000)).toBe(1000);
    expect(tickStepMetres(41_000)).toBe(2000);
    expect(tickStepMetres(150_000)).toBe(5000);
  });

  it('measures the polyline', () => {
    expect(polylineLength(COURSE)).toBe(3500);
  });
});

describe('drawRouteMap (#738)', () => {
  it('draws a blue water corridor wider than the route line', () => {
    const { calls } = draw(COURSE);
    const water = calls.find((c) => c.op === 'stroke' && c.strokeStyle === ROUTE_MAP_COLOURS.water);
    const line = calls.find((c) => c.op === 'stroke' && c.strokeStyle === ROUTE_MAP_COLOURS.route);
    expect(water).toBeDefined();
    expect(line).toBeDefined();
    expect(water!.lineWidth!).toBeGreaterThan(line!.lineWidth!);
  });

  it('keeps the water corridor readable at any scale', () => {
    expect(waterCorridorPx(0.001)).toBe(10);
    expect(waterCorridorPx(0.5)).toBe(20);
    expect(waterCorridorPx(10)).toBe(36);
    // A long river on the big preview: 3% of the short side.
    expect(waterCorridorPx(0.05, 600)).toBe(18);
  });

  it('labels the start, the finish, each km and the scale', () => {
    const texts = draw(COURSE).texts();
    expect(texts).toEqual(expect.arrayContaining(['Start', 'Finish', '1 km', '2 km', '3 km']));
    expect(texts.some((t) => typeof t === 'string' && /^\d+(\.\d)? (m|km)$/.test(t) && !['1 km', '2 km', '3 km'].includes(t))).toBe(true);
  });

  it('returns the labels it drew', () => {
    const r = recorder();
    expect(drawRouteMap(r.ctx, { points: COURSE, bounds: boundsOf(COURSE), width: 400, height: 300 })).toEqual([
      'Start',
      'Finish',
    ]);
  });

  it('gives a loop one shared start/finish label', () => {
    const loop = [...COURSE, { x: 0, y: 1500 }, { x: 0, y: 5 }];
    const texts = draw(loop).texts();
    expect(texts).toContain('Start / Finish');
    expect(texts).not.toContain('Start');
    expect(texts).not.toContain('Finish');
  });

  it('keeps the minimap lean: start/finish labels, no km numbers, no scale bar', () => {
    const { texts, calls } = draw(COURSE, { highlightMode: true });
    expect(texts()).toEqual(['Start', 'Finish']);
    expect(calls.some((c) => c.op === 'fillRect' && c.fillStyle === 'rgba(255, 255, 255, 0.9)')).toBe(false);
  });

  it('splits the line at the rower’s progress', () => {
    const { calls } = draw(COURSE, { progressPercent: 50 });
    const strokes = calls.filter((c) => c.op === 'stroke').map((c) => c.strokeStyle);
    expect(strokes).toContain(ROUTE_MAP_COLOURS.completed);
    expect(strokes).toContain(ROUTE_MAP_COLOURS.remaining);
    expect(strokes).not.toContain(ROUTE_MAP_COLOURS.route);
  });

  // the maintainer 21 Dec 2026: the marker sits at the distance rowed, not at a vertex
  // count — a route with dense points at one end no longer bunches it there.
  it('puts the rower’s marker at the distance rowed along the line', () => {
    const uneven: MetrePoint[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 1000, y: 0 }];
    const r = recorder();
    drawRouteMap(r.ctx, { points: uneven, bounds: boundsOf(uneven), width: 400, height: 300, progressPercent: 50 });
    const arcs = r.calls.filter((c) => c.op === 'arc' && c.args[2] === 10);
    expect(arcs).toHaveLength(1);
    const endArc = r.calls.filter((c) => c.op === 'arc' && c.args[2] === 8);
    const xs = endArc.map((c) => c.args[0] as number);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    expect(arcs[0]!.args[0] as number).toBeCloseTo(mid, 0);
  });

  it('pointAlong reads a fraction of the line by distance', () => {
    const line: MetrePoint[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 110, y: 0 }];
    expect(pointAlong(line, 0)).toEqual({ index: 1, t: 0, point: { x: 0, y: 0 } });
    expect(pointAlong(line, 0.5).point).toEqual({ x: 55, y: 0 });
    expect(pointAlong(line, 0.5).index).toBe(2);
    expect(pointAlong(line, 1).point).toEqual({ x: 110, y: 0 });
  });

  it('draws the same picture every time (no random texture)', () => {
    const a = draw(COURSE).calls.map((c) => JSON.stringify(c));
    const b = draw(COURSE).calls.map((c) => JSON.stringify(c));
    expect(a).toEqual(b);
  });

  it('draws nothing for a route with fewer than two points', () => {
    expect(draw([{ x: 0, y: 0 }]).calls).toEqual([]);
  });
});

// #752 FR2: a leg of a gates-only course that crosses land is drawn dashed.
describe('drawRouteMap land crossings (#752 FR2)', () => {
  it('draws each land-crossing leg dashed in the warning colour, then clears the dash', () => {
    const r = draw(COURSE, { landLegs: [{ from: COURSE[0]!, to: COURSE[1]! }] });
    const dashes = r.calls.filter((c) => c.op === 'setLineDash');
    expect(dashes.map((c) => (c.args[0] as number[]).length > 0)).toEqual([true, false]);
    const dashed = r.calls.filter((c) => c.op === 'stroke' && c.strokeStyle === ROUTE_MAP_COLOURS.landCrossing);
    expect(dashed).toHaveLength(1);
  });

  it('draws no dash on a course without any', () => {
    expect(draw(COURSE).calls.some((c) => c.op === 'setLineDash')).toBe(false);
  });
});

// #1006 item 2 — the scale bar snaps to 1/2/5 × 10^n metres so its label
// reads as a round number (1 km, not 757 m) rather than whatever happened
// to fit under a fixed 100 px bar.
describe('niceScaleMetres (#1006 item 2)', () => {
  it('snaps a bar sized for ~757 m up to a round 1 km', () => {
    expect(niceScaleMetres(757)).toBe(1000);
  });

  it('snaps raw metres to the nearest 1/2/5 step', () => {
    // Below each 1-2-5 midpoint rounds down; at or above rounds up.
    expect(niceScaleMetres(14)).toBe(10);
    expect(niceScaleMetres(15)).toBe(20);
    expect(niceScaleMetres(34)).toBe(20);
    expect(niceScaleMetres(35)).toBe(50);
    expect(niceScaleMetres(74)).toBe(50);
    expect(niceScaleMetres(75)).toBe(100);
    // Round values stay put.
    expect(niceScaleMetres(100)).toBe(100);
    expect(niceScaleMetres(500)).toBe(500);
    expect(niceScaleMetres(1000)).toBe(1000);
    expect(niceScaleMetres(2000)).toBe(2000);
    expect(niceScaleMetres(5000)).toBe(5000);
  });

  it('is safe at the edges', () => {
    expect(niceScaleMetres(0)).toBe(1);
    expect(niceScaleMetres(-1)).toBe(1);
    expect(niceScaleMetres(Number.NaN)).toBe(1);
  });
});

describe('label fitting (#1144: dense journey labels stay readable)', () => {
  const box = (x: number, y: number, width = 40) => ({ x, y, width, height: 10 });

  it('keeps labels in order and drops ones that collide with a kept label', () => {
    expect(fitLabels([box(50, 50), box(60, 52), box(150, 50)], [], { width: 300, height: 200 })).toEqual([true, false, true]);
  });

  it('drops a label that collides with Start/Finish or runs off the canvas', () => {
    expect(fitLabels([box(50, 50), box(295, 100)], [box(55, 50)], { width: 300, height: 200 })).toEqual([false, false]);
  });

  it('draws every dot but only the names that fit on a small map', () => {
    const r = recorder();
    const places = Array.from({ length: 12 }, (_, i) => ({ x: 1000 + i * 20, y: 0, name: `Sight number ${i}` }));
    drawRouteMap(r.ctx, { points: COURSE, bounds: boundsOf(COURSE), width: 200, height: 150, places });
    const named = r.texts().filter((t) => String(t).startsWith('Sight number'));
    expect(named.length).toBeGreaterThan(0);
    expect(named.length).toBeLessThan(12);
    const dots = r.calls.filter((c) => c.op === 'arc').length;
    expect(dots).toBeGreaterThanOrEqual(12);
  });
});

describe('live rowers on the map (#1420 RR-22 FR4)', () => {
  it('turns rows into dots along the course, clamped to it', () => {
    const dots = liveRowerDots(
      [
        { playerId: 'a', routeM: 1750, stale: false },
        { playerId: 'b', routeM: 9000, stale: true },
      ],
      new Map([['a', '#ff0000']]),
      3500,
    );
    expect(dots[0]).toMatchObject({ fraction: 0.5, colour: '#ff0000', stale: false });
    expect(dots[1]!.fraction).toBe(1);
    expect(dots[1]!.stale).toBe(true);
    expect(liveRowerDots([{ playerId: 'a', routeM: 1, stale: false }], new Map(), 0)).toEqual([]);
  });

  it('#1476 FR5 — on a reverse row the dots are placed from the reverse start', () => {
    const dots = liveRowerDots([{ playerId: 'a', routeM: 1000, stale: false }], new Map(), 4000, 'reverse');
    expect(dots[0]!.fraction).toBe(0.75);
  });

  it('draws each other rower in their colour, faded when stale', () => {
    const r = recorder();
    drawRouteMap(r.ctx, {
      points: COURSE,
      bounds: boundsOf(COURSE),
      width: 400,
      height: 300,
      others: [
        { fraction: 0.2, colour: '#123456', stale: false },
        { fraction: 0.8, colour: '#abcdef', stale: true },
      ],
    });
    const fills = r.calls.filter((c) => c.op === 'fill').map((c) => c.fillStyle);
    expect(fills).toContain('#123456');
    expect(fills).toContain('#abcdef');
  });
});
