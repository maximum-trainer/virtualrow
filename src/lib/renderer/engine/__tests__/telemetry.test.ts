import { afterEach, describe, expect, it } from 'vitest';
import {
  clearPendingPhase,
  createTelemetry,
  publishPendingPhase,
  publishSpeedMps,
  releaseTelemetry,
} from '../telemetry';

type Win = typeof window & {
  __ROWER3D_RENDER_STATS?: { draws: number; drawCalls: number } | unknown;
  __ROWER3D_FRAME_STATS?: unknown;
  __ROWER3D_CAMERA?: unknown;
  __ROWER3D_CONTEXT_STATE?: unknown;
  __ROWER3D_POS?: unknown;
  __ROWER3D_ROUTE?: unknown;
  __ROWER3D_CLEARANCE?: unknown;
  __ROWER3D_FORCE_RENDER?: unknown;
  __ROWER3D_GPU_BACKEND?: unknown;
  __ROWER3D_FOLIAGE?: unknown;
  __ROWER3D_SCENERY?: unknown;
  __ROWER3D_BUILDINGS?: unknown;
  __ROWER3D_SPEED_MPS?: number;
};

afterEach(() => {
  releaseTelemetry();
});

describe('telemetry', () => {
  it('publishes the __ROWER3D_* globals the three scene publishes on main', () => {
    const w = window as Win;
    expect(w.__ROWER3D_RENDER_STATS).toBeUndefined();

    const handles = createTelemetry(() => undefined);
    const keys = [
      '__ROWER3D_RENDER_STATS',
      '__ROWER3D_FRAME_STATS',
      '__ROWER3D_CAMERA',
      '__ROWER3D_CONTEXT_STATE',
      '__ROWER3D_POS',
      '__ROWER3D_ROUTE',
      '__ROWER3D_CLEARANCE',
      '__ROWER3D_FORCE_RENDER',
      '__ROWER3D_GPU_BACKEND',
      '__ROWER3D_FOLIAGE',
      '__ROWER3D_SCENERY',
      '__ROWER3D_BUILDINGS',
    ] as const;
    for (const key of keys) {
      expect(w[key]).toBeDefined();
    }
    // Known main-branch shape (`src/lib/types/index.ts` lines 367+).
    const stats = handles.renderStats as {
      draws: number;
      triangles: number;
      instances: number;
      sceneryDispatch: number;
      sceneryDraws: number;
      sceneryTriangles: number;
    };
    expect(stats).toMatchObject({
      draws: expect.any(Number),
      triangles: expect.any(Number),
      instances: expect.any(Number),
      sceneryDispatch: expect.any(Number),
      sceneryDraws: expect.any(Number),
      sceneryTriangles: expect.any(Number),
    });
    expect(handles.contextState).toMatchObject({ kind: 'pending', backend: 'none' });
    // #555 FR6: foliage shape matches the main scene's publishFoliage writes.
    expect(handles.foliage).toMatchObject({
      trees: expect.any(Number),
      meshes: expect.any(Number),
      drawn: expect.any(Number),
    });
    // #555 FR6: scenery is a {pools, dispatchCount, drawCount} bag.
    expect(handles.scenery).toMatchObject({
      pools: expect.any(Array),
      dispatchCount: expect.any(Number),
      drawCount: expect.any(Number),
    });
    // #566 FR1/AC8: buildings telemetry is published and defaults to zero.
    expect(handles.buildings).toMatchObject({
      routes: 0,
      drawn: 0,
      pool: 0,
      triangles: 0,
      footprintM2: 0,
      resident: false,
      cast: false,
    });
  });

  it('leaves a newer scene\'s globals alone when an older scene is released (#753 FR5)', () => {
    // A mid-row rebuild builds the new scene before the old one is disposed.
    const older = createTelemetry(() => undefined);
    const newer = createTelemetry(() => undefined);
    newer.boat.distanceMeters = 42;
    releaseTelemetry(older);
    publishSpeedMps(older, 9);
    const w = window as Win & { __ROWER3D_BOAT?: { distanceMeters: number } };
    expect(w.__ROWER3D_BOAT?.distanceMeters).toBe(42);
    expect(w.__ROWER3D_RENDER_STATS).toBe(newer.renderStats);
    expect(w.__ROWER3D_SPEED_MPS).toBe(0);
    releaseTelemetry(newer);
    expect(w.__ROWER3D_BOAT).toBeUndefined();
  });

  it('clears every global on release', () => {
    createTelemetry(() => undefined);
    releaseTelemetry();
    const w = window as Win;
    expect(w.__ROWER3D_RENDER_STATS).toBeUndefined();
    expect(w.__ROWER3D_FORCE_RENDER).toBeUndefined();
    expect(w.__ROWER3D_GPU_BACKEND).toBeUndefined();
    expect(w.__ROWER3D_FOLIAGE).toBeUndefined();
    expect(w.__ROWER3D_SCENERY).toBeUndefined();
    expect(w.__ROWER3D_BUILDINGS).toBeUndefined();
    expect(w.__ROWER3D_SPEED_MPS).toBeUndefined();
  });

  it('__ROWER3D_RENDER_STATS publishes drawCalls as its own field, not an alias of the pass count', () => {
    const handles = createTelemetry(() => undefined);
    const stats = handles.renderStats as { draws: number; drawCalls: number };
    expect(stats.drawCalls).toBe(0);
    stats.draws = 10;
    stats.drawCalls = 366;
    const published = (window as Win).__ROWER3D_RENDER_STATS as unknown as { draws: number; drawCalls: number };
    expect(published.draws).toBe(10);
    expect(published.drawCalls).toBe(366);
  });

  it('#1003 publishPendingPhase stamps the pending clock and advances the phase', () => {
    const handles = createTelemetry(() => undefined);
    expect(handles.contextState.phase).toBeUndefined();
    expect(handles.contextState.pendingSinceMs).toBeUndefined();

    let clock = 100;
    const now = (): number => clock;
    publishPendingPhase(handles, 'requesting-device', now);
    expect(handles.contextState.phase).toBe('requesting-device');
    expect(handles.contextState.pendingSinceMs).toBe(100);

    // Phase advances but the clock stays stamped at the first phase.
    clock = 250;
    publishPendingPhase(handles, 'building-scene', now);
    expect(handles.contextState.phase).toBe('building-scene');
    expect(handles.contextState.pendingSinceMs).toBe(100);

    clock = 400;
    publishPendingPhase(handles, 'warming-up', now);
    expect(handles.contextState.phase).toBe('warming-up');
    expect(handles.contextState.pendingSinceMs).toBe(100);

    handles.contextState.kind = 'ready';
    clearPendingPhase(handles);
    expect(handles.contextState.phase).toBeUndefined();
    expect(handles.contextState.pendingSinceMs).toBeUndefined();

    // A reattach from ready restamps the clock.
    clock = 2000;
    publishPendingPhase(handles, 'requesting-device', now);
    expect(handles.contextState.pendingSinceMs).toBe(2000);
  });

  it('publishSpeedMps writes the scalar to window.__ROWER3D_SPEED_MPS', () => {
    const handles = createTelemetry(() => undefined);
    const w = window as Win;
    expect(w.__ROWER3D_SPEED_MPS).toBe(0);
    publishSpeedMps(handles, 4.25);
    expect(w.__ROWER3D_SPEED_MPS).toBe(4.25);
    expect(handles.speed.value).toBe(4.25);
    publishSpeedMps(handles, 0);
    expect(w.__ROWER3D_SPEED_MPS).toBe(0);
  });

  it('#1414 (RR-17) publishes __ROWER3D_REMOTE_FLEET empty, and clears it on release', () => {
    const handles = createTelemetry(() => undefined);
    const w = window as unknown as Record<string, unknown>;
    expect(w['__ROWER3D_REMOTE_FLEET']).toBe(handles.remoteFleet);
    expect(handles.remoteFleet).toEqual({ water: { left: 0, right: 0 }, members: [] });
    releaseTelemetry(handles);
    expect(w['__ROWER3D_REMOTE_FLEET']).toBeUndefined();
  });
});
