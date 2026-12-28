import { render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import RowHud from '../lib/ui/RowHud.svelte';

/**
 * #1137 FR2 — the live force-curve panel in the row HUD. The maintainer 12-12: on by
 * default on wide screens when a PM5 sends curves, opt-in on phones.
 */

function props(over: Record<string, unknown> = {}) {
  return {
    paceSecondsPer500: 120,
    strokeRate: 28,
    power: 187,
    heartRate: 150,
    distanceMeters: 500,
    elapsedMs: 60_000,
    paused: false,
    onPause: vi.fn(),
    onResume: vi.fn(),
    onReset: vi.fn(),
    onEnd: vi.fn(),
    fullscreen: { active: false, toggle: vi.fn(), supported: true },
    ...over,
  };
}

function setViewport(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

interface MockCtx {
  lineTo: ReturnType<typeof vi.fn>;
  [key: string]: unknown;
}

function mockCanvas(): { ctx: MockCtx; strokesDrawnAt: number[] } {
  const strokesDrawnAt: number[] = [];
  const ctx: MockCtx = {
    clearRect: vi.fn(() => strokesDrawnAt.push(performance.now())),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    setTransform: vi.fn(),
    strokeStyle: '',
    lineWidth: 1,
  };
  // The spy's overloads resolve to the WebGPU one; the panel only asks for '2d'.
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext') as unknown as {
    mockImplementation: (impl: () => unknown) => void;
  };
  getContext.mockImplementation(() => ctx);
  return { ctx, strokesDrawnAt };
}

const CURVE_A = [0, 120, 260, 310, 240, 120, 0];
const CURVE_B = [0, 140, 280, 330, 230, 100, 0];

describe('RowHud force-curve panel (#1137 FR2)', () => {
  beforeEach(() => setViewport(1280));
  afterEach(() => vi.restoreAllMocks());

  it('stays hidden until a PM5 curve arrives (FTMS rows never show it)', () => {
    const { container } = render(RowHud, props());
    expect(container.querySelector('[data-testid="force-curve-panel"]')).toBeNull();
  });

  it('shows on a wide screen by default once a curve arrives', () => {
    mockCanvas();
    const { container } = render(RowHud, props({ forceCurve: CURVE_A }));
    expect(container.querySelector('.row-hud-force-curve [data-testid="force-curve-panel"]')).not.toBeNull();
  });

  it('is hidden on a phone unless the rower opted in', () => {
    mockCanvas();
    setViewport(390);
    const off = render(RowHud, props({ forceCurve: CURVE_A }));
    expect(off.container.querySelector('[data-testid="force-curve-panel"]')).toBeNull();
    off.unmount();
    const on = render(RowHud, props({ forceCurve: CURVE_A, forceCurveOnPhones: true }));
    expect(on.container.querySelector('[data-testid="force-curve-panel"]')).not.toBeNull();
  });

  it('AC: a completed stroke is drawn within 200 ms, and frames without a curve keep it', async () => {
    const { ctx, strokesDrawnAt } = mockCanvas();
    const view = render(RowHud, props({ forceCurve: CURVE_A }));
    flushSync();
    const before = strokesDrawnAt.length;
    const lineCallsBefore = ctx.lineTo.mock.calls.length;

    const strokeFrameAt = performance.now();
    await view.rerender(props({ forceCurve: CURVE_B }));
    flushSync();
    expect(strokesDrawnAt.length).toBeGreaterThan(before);
    const drawnAt = strokesDrawnAt[strokesDrawnAt.length - 1] ?? Number.POSITIVE_INFINITY;
    expect(drawnAt - strokeFrameAt).toBeLessThan(200);
    // New stroke in front plus the previous one as a grey trail.
    expect(ctx.lineTo.mock.calls.length - lineCallsBefore).toBe((CURVE_B.length - 1) + (CURVE_A.length - 1));

    await view.rerender(props({ forceCurve: null }));
    flushSync();
    expect(view.container.querySelector('[data-testid="force-curve-panel"]')).not.toBeNull();
  });
});
