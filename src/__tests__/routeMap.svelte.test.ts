import { render } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// jsdom has no real 2D canvas, so `getContext` logs "Not implemented" when
// called for real. Every test here either stubs it to null (the component
// bails gracefully, as it does in a non-canvas browser) or to a recording
// stub, so the real jsdom path is never hit.

import RouteMap from '../lib/ui/RouteMap.svelte';
import type { WaterRoute } from '../lib/types/index';

/** A minimal WaterRoute; only the fields the map reads need real values. */
function route(coordinates: { lat: number; lng: number }[]): WaterRoute {
  return {
    id: 'r1',
    name: 'Test',
    description: '',
    distance: 1,
    difficulty: 'easy',
    location: '',
    coordinates,
    elevationGain: 0,
    estimatedTime: 5,
    tags: [],
    createdAt: new Date(0),
  };
}

const LINE = [
  { lat: 51.5, lng: -0.1 },
  { lat: 51.51, lng: -0.09 },
  { lat: 51.52, lng: -0.08 },
];

/**
 * jsdom gives no real 2D context. A recording stub lets the draw path run end
 * to end so it is exercised rather than short-circuited at `getContext`.
 */
function stubContext() {
  const gradient = { addColorStop: vi.fn() };
  return {
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    createRadialGradient: vi.fn(() => gradient),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineCap: '',
    lineJoin: '',
    globalAlpha: 1,
    font: '',
    textAlign: '',
  } as unknown as CanvasRenderingContext2D;
}

describe('RouteMap.svelte', () => {
  beforeEach(() => {
    // Default: no drawable context (as in a headless/jsdom environment). The
    // "with a drawable 2D context" block overrides this.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the canvas container without a 2D context (jsdom default)', () => {
    const { container } = render(RouteMap, { route: route(LINE) });
    expect(container.querySelector('.route-map-container')).not.toBeNull();
    expect(container.querySelector('.route-map canvas')).not.toBeNull();
  });

  it('adds the highlight-mode modifier only when highlightMode is set', () => {
    const { container } = render(RouteMap, { route: route(LINE), highlightMode: true });
    expect(container.querySelector('.route-map-container.highlight-mode')).not.toBeNull();
  });

  it('does not throw for an empty or single-point route', () => {
    expect(() => render(RouteMap, { route: route([]) })).not.toThrow();
    expect(() => render(RouteMap, { route: route([{ lat: 1, lng: 2 }]) })).not.toThrow();
  });

  describe('with a drawable 2D context', () => {
    let ctx: CanvasRenderingContext2D;
    beforeEach(() => {
      ctx = stubContext();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        ctx as unknown as ReturnType<HTMLCanvasElement['getContext']>,
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 200,
        height: 120,
        top: 0,
        left: 0,
        right: 200,
        bottom: 120,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    });

    it('labels the named bridges and rowing clubs (#1146 FR6)', () => {
      render(RouteMap, {
        route: route(LINE),
        places: [{ name: 'Weeks Footbridge', kind: 'bridge', fraction: 0.5, lat: 51.51, lng: -0.09 }],
      });
      expect(document.querySelector('.route-map')?.getAttribute('data-labels')).toBe('Start|Finish|Weeks Footbridge');
    });

    // #1476 FR2 — a reverse start puts Start where the rower sets off.
    const labelAt = (text: string) => {
      const call = (ctx.fillText as unknown as { mock: { calls: unknown[][] } }).mock.calls.find((c) => c[0] === text);
      return { x: Number(call?.[1]), y: Number(call?.[2]) };
    };
    it('#1476 FR2 — reverse swaps Start and Finish ends', () => {
      const fwd = render(RouteMap, { route: route(LINE) });
      const fStart = labelAt('Start');
      const fFinish = labelAt('Finish');
      fwd.unmount();
      (ctx.fillText as unknown as { mockClear: () => void }).mockClear();
      render(RouteMap, { route: route(LINE), direction: 'reverse' });
      // Within a pixel: the projection's origin moves to the other end.
      expect(Math.abs(labelAt('Start').x - fFinish.x)).toBeLessThan(1);
      expect(Math.abs(labelAt('Start').y - fFinish.y)).toBeLessThan(1);
      expect(Math.abs(labelAt('Finish').x - fStart.x)).toBeLessThan(1);
      expect(document.querySelector('.route-map')?.getAttribute('data-direction')).toBe('reverse');
    });

    it('#1476 FR6 — exposes the rowed start and the marker, from the reverse start in reverse', () => {
      render(RouteMap, { route: route(LINE), direction: 'reverse', progressPercent: 40 });
      const el = document.querySelector('.route-map');
      expect(el?.getAttribute('data-start')).toBe('51.52000,-0.08000');
      // 40 % of the length, by distance, counted from the reverse start:
      // 80 % of the way down the first of two equal legs.
      expect(el?.getAttribute('data-marker')).toBe('51.51200,-0.08800');
    });

    it('#1476 FR6 — no marker before the row starts', () => {
      render(RouteMap, { route: route(LINE) });
      const el = document.querySelector('.route-map');
      expect(el?.getAttribute('data-start')).toBe('51.50000,-0.10000');
      expect(el?.hasAttribute('data-marker')).toBe(false);
    });

    // #1476 D1 (maintainer: heading-up) — LINE runs north-east; turned heading-up,
    // Finish sits straight above Start.
    it('#1476 D1 — heading-up turns the way of travel to point up', () => {
      render(RouteMap, { route: route(LINE), highlightMode: true, progressPercent: 50, headingUp: true });
      expect(labelAt('Finish').x).toBeCloseTo(labelAt('Start').x, 3);
      expect(labelAt('Finish').y).toBeLessThan(labelAt('Start').y);
    });

    // the maintainer 21 Dec 2026: the row screen's map points to geographic north, so
    // mid-row the north-east LINE still reads Finish up and to the right.
    it('north-up by default: mid-row the route keeps its compass bearing', () => {
      render(RouteMap, { route: route(LINE), highlightMode: true, progressPercent: 50 });
      expect(labelAt('Finish').x).toBeGreaterThan(labelAt('Start').x);
      expect(labelAt('Finish').y).toBeLessThan(labelAt('Start').y);
      expect(document.querySelector('.route-map')?.hasAttribute('data-heading-up')).toBe(false);
    });

    it('the app takes a chosen route’s saved direction, so the map and boat agree', () => {
      const layout = readFileSync(resolve(__dirname, '../routes/(app)/+layout.svelte'), 'utf8');
      expect(layout).toMatch(/ride\.adoptSavedDirection\(id\)/);
    });

    it('the row screen map is north-up, not heading-up', () => {
      const page = readFileSync(resolve(__dirname, '../routes/(app)/row/+page.svelte'), 'utf8');
      const map = page.slice(page.indexOf('<RouteMap'), page.indexOf('/>', page.indexOf('<RouteMap')));
      // Measured from the rower's own start, laps and part-way starts included.
      expect(map).toContain('progressPercent={ride.mapProgressPercent}');
      expect(map).not.toMatch(/headingUp/);
    });

    it('draws the route line and start/end markers', () => {
      render(RouteMap, { route: route(LINE) });
      expect(ctx.clearRect).toHaveBeenCalled();
      expect(ctx.stroke).toHaveBeenCalled();
      // start + end markers are filled arcs.
      expect(ctx.arc).toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalled(); // distance scale (no highlight mode)
    });

    it('omits the distance scale label in highlight mode', () => {
      render(RouteMap, { route: route(LINE), highlightMode: true });
      // #738: only the start/finish labels; no scale label.
      const texts = (ctx.fillText as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0]);
      expect(texts).toEqual(['Start', 'Finish']);
      expect(document.querySelector('.route-map')?.getAttribute('data-labels')).toBe('Start|Finish');
    });

    it('draws the completed/remaining split when progressPercent is set', () => {
      render(RouteMap, { route: route(LINE), progressPercent: 50 });
      expect(ctx.stroke).toHaveBeenCalled();
      expect(ctx.arc).toHaveBeenCalled();
    });
  });
});
