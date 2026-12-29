import { render } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';

import Canvas3DHost from '../lib/ui/Canvas3DHost.svelte';
import { CROSSFADE_MS, type RideAttach } from '../lib/ui/rideCanvas';

// #542 P1 (F5): the ride-canvas seam host. P1 ships a bare canvas; the engine
// track attaches via the `attach` prop.
describe('Canvas3DHost', () => {
  it('renders the canvas container and markers with no engine attached', () => {
    const { container } = render(Canvas3DHost);

    const host = container.querySelector('.rower3d-canvas-container');
    expect(host).not.toBeNull();
    // The seam DOM the non-3D specs assert around.
    expect(host!.querySelector('canvas.rower3d-canvas')).not.toBeNull();
    expect(host!.querySelector('.rower3d-fallback-marker')).not.toBeNull();
    // No engine → the backend marker reads 'stub'.
    expect(
      host!.querySelector('.rower3d-gpu-backend')?.getAttribute('data-backend'),
    ).toBe('stub');
  });

  it('hands the engine the canvas and the passed-through options', async () => {
    const dispose = vi.fn();
    const attach = vi.fn<RideAttach>(() => ({ dispose }));

    const { container } = render(Canvas3DHost, {
      attach,
      tier: 'high',
      route: { id: 'r1' },
      testMode: true,
    });
    await Promise.resolve();

    expect(attach).toHaveBeenCalledTimes(1);
    const [canvasArg, optsArg] = attach.mock.calls[0]!;
    expect(canvasArg).toBe(container.querySelector('canvas.rower3d-canvas'));
    expect(optsArg).toMatchObject({ tier: 'high', route: { id: 'r1' }, testMode: true });
  });

  // #726 VP-08 FR1 — the engine's load phases reach the ride page's bar.
  it('forwards the engine load phases to onLoadPhase', async () => {
    const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
    const onLoadPhase = vi.fn();
    render(Canvas3DHost, { attach, onLoadPhase });
    await Promise.resolve();
    attach.mock.calls[0]![1]!.onLoadPhase!('crew', 'done');
    expect(onLoadPhase).toHaveBeenCalledWith('crew', 'done');
  });

  // #1187 FR6 — the ride page's tier probe hears each scene's warm-up cost.
  it('forwards the warm-up cost to onWarmupCost', async () => {
    const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
    const onWarmupCost = vi.fn();
    render(Canvas3DHost, { attach, onWarmupCost });
    await Promise.resolve();
    attach.mock.calls[0]![1]!.onWarmupCost!({ p95Ms: 12, budgetMs: 16.7 });
    expect(onWarmupCost).toHaveBeenCalledWith({ p95Ms: 12, budgetMs: 16.7 });
  });

  it('drops a warm-up cost from a scene that has been replaced', async () => {
    const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
    const onWarmupCost = vi.fn();
    const { rerender } = render(Canvas3DHost, { attach, onWarmupCost, route: { id: 'a' }, tier: 'medium', rebuildOnRouteChange: true });
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    await rerender({ attach, onWarmupCost, route: { id: 'b' }, tier: 'low', rebuildOnRouteChange: true });
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(attach).toHaveBeenCalledTimes(2);
    attach.mock.calls[0]![1]!.onWarmupCost!({ p95Ms: 30, budgetMs: 16.7 });
    expect(onWarmupCost).not.toHaveBeenCalled();
    attach.mock.calls[1]![1]!.onWarmupCost!({ p95Ms: 14, budgetMs: 16.7 });
    expect(onWarmupCost).toHaveBeenCalledWith({ p95Ms: 14, budgetMs: 16.7 });
  });

  it('passes the loading-screen check through to the engine (#803)', async () => {
    const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
    const loadingOverlayShown = vi.fn(() => true);
    render(Canvas3DHost, { attach, loadingOverlayShown });
    await Promise.resolve();
    expect(attach.mock.calls[0]![1]!.loadingOverlayShown!()).toBe(true);
    expect(loadingOverlayShown).toHaveBeenCalledOnce();
  });

  it('passes the crew prop through to the engine attach', async () => {
    const dispose = vi.fn();
    const attach = vi.fn<RideAttach>(() => ({ dispose }));

    render(Canvas3DHost, { attach, crew: 'female' });
    await Promise.resolve();

    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls[0]![1]).toMatchObject({ crew: 'female' });
  });

  it('disposes the engine handle when the host unmounts', async () => {
    const dispose = vi.fn();
    const attach = vi.fn<RideAttach>(() => ({ dispose }));

    const { unmount } = render(Canvas3DHost, { attach });
    await Promise.resolve();
    unmount();

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('shows the unavailable placeholder when the engine declines', async () => {
    const attach = vi.fn<RideAttach>(() => null);

    const { container } = render(Canvas3DHost, { attach });
    await Promise.resolve();
    await Promise.resolve();

    expect(
      container.querySelector('.rower3d-gpu-backend')?.getAttribute('data-backend'),
    ).toBe('unavailable');
  });

  // The pre-#542 scene took `enrichment` as a prop, so OSM water shape, shore
  // widths and buildings re-dressed the course whenever they arrived
  // (Rower3D.tsx's `useMemo(..., [enrichment])` chain). The Svelte host
  // attached once in `onMount` and never looked at `route` again, so a rower
  // who started before the ~30 s Overpass answer kept the placeholder canal
  // for the whole row. `rebuildOnRouteChange` restores the old behaviour.
  describe('rebuildOnRouteChange', () => {
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    };

    it('re-attaches with the new route when the engine route object changes', async () => {
      const disposeA = vi.fn();
      const disposeB = vi.fn();
      const attach = vi
        .fn<RideAttach>()
        .mockImplementationOnce(() => ({ dispose: disposeA }))
        .mockImplementationOnce(() => ({ dispose: disposeB }));
      const plain = { id: 'r1', enriched: false };
      const enriched = { id: 'r1', enriched: true };

      const { rerender, container } = render(Canvas3DHost, {
        attach,
        route: plain,
        tier: 'medium',
        rebuildOnRouteChange: true,
      });
      await flush();
      expect(attach).toHaveBeenCalledTimes(1);

      vi.useFakeTimers();
      try {
        await rerender({ attach, route: enriched, tier: 'medium', rebuildOnRouteChange: true });
        await flush();

        // #741 FR5: built on a second canvas over the first; the old scene
        // keeps drawing while the new one fades in.
        expect(attach).toHaveBeenCalledTimes(2);
        expect(attach.mock.calls[1]![1]).toMatchObject({ route: enriched, tier: 'medium' });
        const canvases = container.querySelectorAll('canvas.rower3d-canvas');
        expect(canvases).toHaveLength(2);
        expect(attach.mock.calls[1]![0]).toBe(canvases[1]);
        expect(canvases[1]!.classList.contains('rower3d-canvas-incoming')).toBe(true);
        expect(canvases[1]!.classList.contains('rower3d-canvas-shown')).toBe(true);
        expect(disposeA).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(CROSSFADE_MS);
        await flush();
      } finally {
        vi.useRealTimers();
      }

      expect(disposeA).toHaveBeenCalledTimes(1);
      expect(container.querySelectorAll('canvas.rower3d-canvas')).toHaveLength(1);
      expect(attach.mock.calls[1]![0]).toBe(container.querySelector('canvas.rower3d-canvas'));
      expect(container.querySelector('canvas.rower3d-canvas-incoming')).toBeNull();
      expect(disposeB).not.toHaveBeenCalled();
      expect(
        container.querySelector('.rower3d-gpu-backend')?.getAttribute('data-backend'),
      ).toBe('live');
    });

    it('counts each rebuild on window.__ROWER3D_REBUILDS (#753 FR5)', async () => {
      delete window.__ROWER3D_REBUILDS;
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
      const { rerender } = render(Canvas3DHost, { attach, route: { id: 'a' }, rebuildOnRouteChange: true });
      await flush();
      expect(window.__ROWER3D_REBUILDS).toBeUndefined();
      await rerender({ attach, route: { id: 'b' }, rebuildOnRouteChange: true });
      await flush();
      expect(window.__ROWER3D_REBUILDS).toBe(1);
      delete window.__ROWER3D_REBUILDS;
    });

    it('rebuilds with the look now chosen when who rows changes, on any run', async () => {
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
      const route = { id: 'r1' };
      const { rerender } = render(Canvas3DHost, { attach, route, appearance: { look: 'human' }, rebuildKey: 'neutral:human' });
      await flush();
      await rerender({ attach, route, appearance: { look: 'human', top: 'red' }, rebuildKey: 'neutral:human' });
      await flush();
      expect(attach).toHaveBeenCalledTimes(1);
      await rerender({ attach, route, appearance: { look: 'puppet' }, rebuildKey: 'neutral:puppet' });
      await flush();
      expect(attach).toHaveBeenCalledTimes(2);
      expect(attach.mock.calls[1]![1]).toMatchObject({ route, appearance: { look: 'puppet' } });
    });

    it('does nothing when the same route object is passed again', async () => {
      const dispose = vi.fn();
      const attach = vi.fn<RideAttach>(() => ({ dispose }));
      const route = { id: 'r1' };

      const { rerender } = render(Canvas3DHost, { attach, route, rebuildOnRouteChange: true });
      await flush();
      await rerender({ attach, route, tier: 'high', rebuildOnRouteChange: true });
      await flush();

      expect(attach).toHaveBeenCalledTimes(1);
      expect(dispose).not.toHaveBeenCalled();
    });

    it('stays attached once by default, so the test-mode device budget is unchanged', async () => {
      const dispose = vi.fn();
      const attach = vi.fn<RideAttach>(() => ({ dispose }));

      const { rerender } = render(Canvas3DHost, { attach, route: { id: 'a' } });
      await flush();
      await rerender({ attach, route: { id: 'b' } });
      await flush();

      expect(attach).toHaveBeenCalledTimes(1);
      expect(dispose).not.toHaveBeenCalled();
    });

    it('does not retry an engine that declined', async () => {
      const attach = vi.fn<RideAttach>(() => null);

      const { rerender } = render(Canvas3DHost, {
        attach,
        route: { id: 'a' },
        rebuildOnRouteChange: true,
      });
      await flush();
      await rerender({ attach, route: { id: 'b' }, rebuildOnRouteChange: true });
      await flush();

      expect(attach).toHaveBeenCalledTimes(1);
    });

    it('keeps only the latest scene when routes change faster than attach resolves', async () => {
      const disposes = [vi.fn(), vi.fn(), vi.fn()];
      const resolvers: Array<() => void> = [];
      let call = 0;
      const attach = vi.fn<RideAttach>(() => {
        const mine = disposes[call];
        call += 1;
        return new Promise((resolve) => {
          resolvers.push(() => resolve({ dispose: mine! }));
        });
      });

      const { rerender, unmount } = render(Canvas3DHost, {
        attach,
        route: { id: 'a' },
        rebuildOnRouteChange: true,
      });
      await flush();
      resolvers[0]!();
      await flush();
      await rerender({ attach, route: { id: 'b' }, rebuildOnRouteChange: true });
      await flush();
      await rerender({ attach, route: { id: 'c' }, rebuildOnRouteChange: true });
      await flush();
      // 'c' resolves before 'b': 'b' is stale when it lands and must be dropped.
      resolvers[2]!();
      await flush();
      resolvers[1]!();
      await flush();
      // 'a' goes once 'c' has faded in over it (#741 FR5).
      await new Promise((r) => setTimeout(r, CROSSFADE_MS + 20));

      expect(disposes[0]).toHaveBeenCalledTimes(1);
      expect(disposes[1]).toHaveBeenCalledTimes(1);
      expect(disposes[2]).not.toHaveBeenCalled();

      unmount();
      expect(disposes[2]).toHaveBeenCalledTimes(1);
    });

    // #1658 — a canvas's WebGPU context is configured by the attach that
    // took it. A second attach on the same element reconfigures it with a
    // second GPUDevice while the first scene still draws (its warm-up or its
    // loop), and Chrome rejects every such frame: "TextureView … is
    // associated with [Device], and cannot be used with [Device]",
    // "Invalid CommandBuffer". Each attach gets its own canvas element.
    it('never attaches twice to one canvas while an attach is in flight (#1658)', async () => {
      const resolvers: Array<() => void> = [];
      const attach = vi.fn<RideAttach>(
        () => new Promise((resolve) => {
          resolvers.push(() => resolve({ dispose: vi.fn() }));
        }),
      );

      const { rerender, container } = render(Canvas3DHost, {
        attach,
        route: { id: 'a' },
        rebuildOnRouteChange: true,
      });
      await flush();
      // Nothing on screen yet: the first attach is still building.
      await rerender({ attach, route: { id: 'b' }, rebuildOnRouteChange: true });
      await flush();
      expect(attach).toHaveBeenCalledTimes(2);
      expect(attach.mock.calls[1]![0]).not.toBe(attach.mock.calls[0]![0]);
      // The stale canvas has left the page; the live one is the only one.
      expect(container.querySelectorAll('canvas.rower3d-canvas')).toHaveLength(1);
      expect(container.querySelector('canvas.rower3d-canvas')).toBe(attach.mock.calls[1]![0]);

      resolvers[1]!();
      await flush();
      // A crossfade starts; a newer route lands before it resolves.
      await rerender({ attach, route: { id: 'c' }, rebuildOnRouteChange: true });
      await flush();
      await rerender({ attach, route: { id: 'd' }, rebuildOnRouteChange: true });
      await flush();
      expect(attach).toHaveBeenCalledTimes(4);
      const targets = attach.mock.calls.map((c) => c[0]);
      expect(new Set(targets).size).toBe(targets.length);
    });

    it('keeps the old scene when the rebuilt one is declined (#741 FR5)', async () => {
      const disposeA = vi.fn();
      const attach = vi
        .fn<RideAttach>()
        .mockImplementationOnce(() => ({ dispose: disposeA }))
        .mockImplementationOnce(() => null);
      const { rerender, container } = render(Canvas3DHost, { attach, route: { id: 'a' }, rebuildOnRouteChange: true });
      await flush();
      await rerender({ attach, route: { id: 'b' }, rebuildOnRouteChange: true });
      await flush();
      await flush();

      expect(attach).toHaveBeenCalledTimes(2);
      expect(disposeA).not.toHaveBeenCalled();
      expect(container.querySelectorAll('canvas.rower3d-canvas')).toHaveLength(1);
      expect(container.querySelector('.rower3d-gpu-backend')?.getAttribute('data-backend')).toBe('live');
    });

    it('disposes both scenes if the host unmounts mid-fade (#741 FR5)', async () => {
      const disposeA = vi.fn();
      const disposeB = vi.fn();
      const attach = vi
        .fn<RideAttach>()
        .mockImplementationOnce(() => ({ dispose: disposeA }))
        .mockImplementationOnce(() => ({ dispose: disposeB }));
      const { rerender, unmount } = render(Canvas3DHost, { attach, route: { id: 'a' }, rebuildOnRouteChange: true });
      await flush();
      await rerender({ attach, route: { id: 'b' }, rebuildOnRouteChange: true });
      await flush();
      unmount();

      expect(disposeA).toHaveBeenCalledTimes(1);
      expect(disposeB).toHaveBeenCalledTimes(1);
    });
  });

  // #730 VP-12 FR1 — the rower's conditions reach the engine at attach and
  // as a live update, the way `appearancePatch` does.
  describe('conditions', () => {
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    };

    it('passes the resolved conditions to attach', async () => {
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
      render(Canvas3DHost, { attach, conditions: 'dusk' });
      await flush();
      expect(attach.mock.calls[0]![1]).toMatchObject({ conditions: 'dusk' });
    });

    it('relights the running scene on change without reattaching', async () => {
      const setConditions = vi.fn();
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn(), setConditions }));
      const { rerender } = render(Canvas3DHost, { attach, conditions: 'midday' });
      await flush();
      await rerender({ attach, conditions: 'dusk' });
      await flush();
      expect(attach).toHaveBeenCalledTimes(1);
      expect(setConditions).toHaveBeenLastCalledWith('dusk');
    });
  });

  // #1146 FR1/FR5 — the water state reaches the engine at attach and live.
  describe('waterState', () => {
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    };

    it('passes the water state to attach', async () => {
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
      render(Canvas3DHost, { attach, waterState: 'light-chop' });
      await flush();
      expect(attach.mock.calls[0]![1]).toMatchObject({ waterState: 'light-chop' });
    });

    it('switches the running scene on change without reattaching', async () => {
      const setWaterState = vi.fn();
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn(), setWaterState }));
      const { rerender } = render(Canvas3DHost, { attach, waterState: 'flat' });
      await flush();
      await rerender({ attach, waterState: 'headwind-chop' });
      await flush();
      expect(attach).toHaveBeenCalledTimes(1);
      expect(setWaterState).toHaveBeenLastCalledWith('headwind-chop');
    });
  });

  // #733 VP-15 FR1 — the HUD's covered area reaches the engine at attach
  // and as a live update.
  describe('viewportInsets', () => {
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    };
    const insets = { top: 0, right: 0, bottom: 300, left: 0 };

    it('passes the insets to attach', async () => {
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn() }));
      render(Canvas3DHost, { attach, viewportInsets: insets });
      await flush();
      expect(attach.mock.calls[0]![1]).toMatchObject({ viewportInsets: insets });
    });

    it('forwards a change to the running scene without reattaching', async () => {
      const setViewportInsets = vi.fn();
      const attach = vi.fn<RideAttach>(() => ({ dispose: vi.fn(), setViewportInsets }));
      const { rerender } = render(Canvas3DHost, { attach, viewportInsets: insets });
      await flush();
      const next = { ...insets, bottom: 120 };
      await rerender({ attach, viewportInsets: next });
      await flush();
      expect(attach).toHaveBeenCalledTimes(1);
      expect(setViewportInsets).toHaveBeenLastCalledWith(next);
    });
  });

  // #728 VP-10 FR2 — a marker over the race ghost once it is more than 30 m
  // away. The engine says where; the host draws it.
  describe('ghost marker', () => {
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    };
    type Marker = { x: number; y: number; meters: number; ahead: boolean } | null;

    it('draws the marker the engine reports, with the gap, and hides it on null', async () => {
      let report: ((m: Marker) => void) | undefined;
      const attach = vi.fn<RideAttach>((_c, o) => {
        report = (o as { onGhostMarker?: (m: Marker) => void } | undefined)?.onGhostMarker;
        return { dispose: vi.fn() };
      });
      const { container } = render(Canvas3DHost, { attach });
      await flush();
      expect(report).toBeTypeOf('function');
      expect(container.querySelector('.ghost-marker')).toBeNull();

      report!({ x: 320, y: 140, meters: 52, ahead: true });
      await flush();
      const el = container.querySelector('.ghost-marker') as HTMLElement;
      expect(el).not.toBeNull();
      expect(el.style.left).toBe('320px');
      expect(el.style.top).toBe('140px');
      expect(el.textContent).toContain('52 m');
      expect(el.dataset['ahead']).toBe('true');

      report!(null);
      await flush();
      expect(container.querySelector('.ghost-marker')).toBeNull();
    });
  });
});
