import { describe, it, expect, vi } from 'vitest';
import {
  curveToPolyline,
  drawForceCurvePanel,
  trailStyle,
  yAxisCap,
  type Panel2DContext,
} from '../lib/ui/forceCurvePanelDraw';

function mockCtx(): Panel2DContext & {
  calls: { stroke: Array<{ style: string; width: number; points: Array<{ x: number; y: number }> }> };
} {
  const calls = { stroke: [] as Array<{ style: string; width: number; points: Array<{ x: number; y: number }> }> };
  let style = '';
  let width = 1;
  let currentPoints: Array<{ x: number; y: number }> = [];
  const ctx: Panel2DContext & typeof prototype = {
    get strokeStyle() {
      return style;
    },
    set strokeStyle(v) {
      style = String(v);
    },
    get lineWidth() {
      return width;
    },
    set lineWidth(v) {
      width = v;
    },
    clearRect: vi.fn(),
    beginPath: () => {
      currentPoints = [];
    },
    moveTo: (x: number, y: number) => {
      currentPoints.push({ x, y });
    },
    lineTo: (x: number, y: number) => {
      currentPoints.push({ x, y });
    },
    stroke: () => {
      calls.stroke.push({ style, width, points: currentPoints.slice() });
    },
  } as unknown as Panel2DContext & typeof prototype;
  const prototype = { calls };
  return Object.assign(ctx, prototype);
}

describe('curveToPolyline', () => {
  it('maps the first point to x=0 and the last to x=width', () => {
    const pts = curveToPolyline([0, 10], 100, 100, 10);
    expect(pts[0]?.x).toBe(0);
    expect(pts[1]?.x).toBe(100);
  });

  it('maps peak to y=0 (top) and zero to y=height (bottom)', () => {
    const pts = curveToPolyline([0, 10, 0], 100, 100, 10);
    expect(pts[0]?.y).toBe(100);
    expect(pts[1]?.y).toBe(0);
    expect(pts[2]?.y).toBe(100);
  });

  it('is empty on an empty curve', () => {
    expect(curveToPolyline([], 100, 100, 10)).toEqual([]);
  });

  it('clamps samples above the Y cap', () => {
    const pts = curveToPolyline([0, 20], 100, 100, 10);
    expect(pts[1]?.y).toBe(0);
  });
});

describe('yAxisCap', () => {
  it('uses the explicit cap when given', () => {
    expect(yAxisCap({ current: [], previous: [], width: 10, height: 10, yMaxNewtons: 200 })).toBe(200);
  });

  it('takes the max over current and trail', () => {
    expect(
      yAxisCap({ current: [10, 50], previous: [[90, 80]], width: 10, height: 10 }),
    ).toBe(90);
  });

  it('never drops below 1 N on an empty panel', () => {
    expect(yAxisCap({ current: [], previous: [], width: 10, height: 10 })).toBe(1);
  });
});

describe('trailStyle', () => {
  it('ages alpha from newest to oldest', () => {
    const first = trailStyle(0, 4);
    const last = trailStyle(3, 4);
    const firstAlpha = Number(first.stroke.match(/,([0-9.]+)\)/)?.[1] ?? 0);
    const lastAlpha = Number(last.stroke.match(/,([0-9.]+)\)/)?.[1] ?? 0);
    expect(lastAlpha).toBeGreaterThan(firstAlpha);
  });
});

describe('drawForceCurvePanel', () => {
  it('strokes one path per trail plus the current curve', () => {
    const ctx = mockCtx();
    drawForceCurvePanel(ctx, {
      current: [0, 50, 0],
      previous: [[0, 20, 0], [0, 30, 0]],
      width: 100,
      height: 100,
    });
    expect(ctx.calls.stroke).toHaveLength(3);
    const last = ctx.calls.stroke.at(-1);
    expect(last?.style).toBe('#7fd4ff');
    expect(last?.width).toBe(2);
  });

  it('draws nothing on an empty current curve with no trail', () => {
    const ctx = mockCtx();
    drawForceCurvePanel(ctx, { current: [], previous: [], width: 100, height: 100 });
    expect(ctx.calls.stroke).toHaveLength(0);
  });
});
