// #1141 FR1 — the boats' screen boxes, the ghost marker and the ghost
// labels, split out of `rideScene.ts`.
import { describe, expect, it, vi } from 'vitest';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { NO_INSETS } from '../../math/projectionWithInsets';
import { createPlacement } from '../characterPlacement';
import { createGhostOverlays } from '../ghostOverlays';
import type { RideFrame } from '../rideFrame';
import { createTelemetry, releaseTelemetry } from '../telemetry';

const W = 800;
const H = 600;

/** A camera 10 m behind the origin, looking down the course (−Z). */
const viewProj = () => {
  const view = mat4LookAt(mat4(), vec3(0, 3, 10), vec3(0, 0, -20), vec3(0, 1, 0));
  const proj = mat4Perspective(mat4(), Math.PI / 3, W / H, 0.1, 2000);
  return mat4Multiply(mat4(), proj, view);
};

const scene = () => {
  const telemetry = createTelemetry(() => undefined);
  const boat = createPlacement();
  const ghost = createPlacement();
  ghost.world[2] = -60;
  ghost.distanceMeters = 60;
  const onGhostMarker = vi.fn();
  const onGhostLabels = vi.fn();
  const overlays = createGhostOverlays({
    telemetry,
    opts: { onGhostMarker, onGhostLabels },
    boatPlacement: boat,
    ghostPlacement: ghost,
    extraGhostPlacements: [createPlacement()],
  });
  return { telemetry, overlays, onGhostMarker, onGhostLabels };
};

describe('createGhostOverlays', () => {
  it('boxes the player boat on screen and the HUD’s clear area', () => {
    const { telemetry, overlays } = scene();
    overlays.update(null, null, false, 0, viewProj(), W, H, NO_INSETS);
    const box = telemetry.boat.screenBounds!;
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(W);
    expect(box.right).toBeGreaterThan(box.left);
    expect(telemetry.boat.clearRect).toEqual({ left: 0, top: 0, right: W, bottom: H });
    expect(telemetry.ghostMeters.screenBounds).toBeNull();
    releaseTelemetry();
  });

  it('marks a ghost 60 m ahead, and tells the host only when the marker changes', () => {
    const { telemetry, overlays, onGhostMarker } = scene();
    const ghostInfo = { metres: 60, finished: false };
    overlays.update(null, ghostInfo, false, 0, viewProj(), W, H, NO_INSETS);
    overlays.update(null, ghostInfo, false, 0, viewProj(), W, H, NO_INSETS);
    expect(telemetry.ghostMeters.marker).not.toBeNull();
    expect(telemetry.ghostMeters.marker!.ahead).toBe(true);
    expect(onGhostMarker).toHaveBeenCalledTimes(1);
    // A suppressed ghost has no marker.
    overlays.update(null, ghostInfo, true, 0, viewProj(), W, H, NO_INSETS);
    expect(onGhostMarker).toHaveBeenLastCalledWith(null);
    releaseTelemetry();
  });

  it('labels slot 0 in its hue when the frame names it', () => {
    const { overlays, onGhostLabels } = scene();
    const ride: RideFrame = {
      paceSPer500: 0,
      distanceMeters: 0,
      cadence: 0,
      isPlaying: false,
      holdBoat: false,
      finished: false,
      intensityFactor: 0,
      elapsedSeconds: 0,
      ghost: null,
      ghostLabels: ['PB'],
    };
    overlays.update(ride, { metres: 60, finished: false }, false, 0, viewProj(), W, H, NO_INSETS);
    const labels = onGhostLabels.mock.calls[0]![0] as readonly { slot: number; text: string }[];
    expect(labels.map((l) => [l.slot, l.text])).toEqual([[0, 'PB']]);
    releaseTelemetry();
  });
});

// #438 FR5 (maintainer 12-13: chips like the ghost labels).
describe('remote rower name chips', () => {
  const remoteScene = (sources: { playerId: string; displayName: string; distanceM: number; alpha: number; z: number; colour?: string }[]) => {
    const telemetry = createTelemetry(() => undefined);
    const boat = createPlacement();
    const onRemoteLabels = vi.fn();
    const overlays = createGhostOverlays({
      telemetry,
      opts: { onRemoteLabels },
      boatPlacement: boat,
      ghostPlacement: createPlacement(),
      extraGhostPlacements: [],
      remoteLabels: () =>
        sources.map((s) => ({ ...s, colour: s.colour ?? '', world: new Float32Array([6, 0, s.z]) })),
    });
    return { overlays, onRemoteLabels };
  };

  it('chips each remote boat within 200 m, "Guest" for an anonymous one, and nothing past 200 m', () => {
    const { overlays, onRemoteLabels } = remoteScene([
      { playerId: 'a', displayName: 'Ada', distanceM: 40, alpha: 1, z: -40 },
      { playerId: 'b', displayName: '', distanceM: 80, alpha: 1, z: -80 },
      { playerId: 'c', displayName: 'Far', distanceM: 260, alpha: 1, z: -260 },
    ]);
    overlays.update(null, null, false, 0, viewProj(), W, H, NO_INSETS);
    overlays.update(null, null, false, 0, viewProj(), W, H, NO_INSETS);
    expect(onRemoteLabels).toHaveBeenCalledTimes(1);
    const labels = onRemoteLabels.mock.calls[0]![0] as { id: string; name: string; text: string; opacity: number }[];
    expect(labels.map((l) => [l.id, l.name, l.opacity])).toEqual([['a', 'Ada', 1], ['b', 'Guest', 1]]);
    // #1419 (RR-21) FR3 — name and gap by route position.
    expect(labels.map((l) => l.text)).toEqual(['Ada  +40 m', 'Guest  +80 m']);
    releaseTelemetry();
  });

  it('#1425 (RR-27) FR4 — the rower pinned with "Row with" keeps a chip past 200 m', () => {
    const { overlays, onRemoteLabels } = remoteScene([
      { playerId: 'a', displayName: 'Ada', distanceM: 40, alpha: 1, z: -40 },
      { playerId: 'c', displayName: 'Far', distanceM: 260, alpha: 1, z: -260 },
    ]);
    const frame = { paceSPer500: 0, distanceMeters: 0, cadence: 0, isPlaying: true, holdBoat: false, finished: false, intensityFactor: 1, elapsedSeconds: 0, ghost: null, pinnedPlayerId: 'c' };
    overlays.update(frame, null, false, 0, viewProj(), W, H, NO_INSETS);
    const labels = onRemoteLabels.mock.calls[0]![0] as { id: string; pinned?: true }[];
    expect(labels.map((l) => [l.id, l.pinned])).toEqual([['c', true], ['a', undefined]]);
    releaseTelemetry();
  });

  // Laptop run 15 Dec 2026: pinning a rower whose chip was already on screen
  // and still left the chip unpinned — the change key had no `pinned`.
  it('#1425 (RR-27) FR4 — pinning a chip already shown re-sends it pinned', () => {
    const { overlays, onRemoteLabels } = remoteScene([{ playerId: 'a', displayName: 'Ada', distanceM: 40, alpha: 1, z: -40 }]);
    const frame = { paceSPer500: 0, distanceMeters: 0, cadence: 0, isPlaying: true, holdBoat: false, finished: false, intensityFactor: 1, elapsedSeconds: 0, ghost: null };
    overlays.update(frame, null, false, 0, viewProj(), W, H, NO_INSETS);
    overlays.update({ ...frame, pinnedPlayerId: 'a' }, null, false, 0, viewProj(), W, H, NO_INSETS);
    expect(onRemoteLabels).toHaveBeenCalledTimes(2);
    const labels = onRemoteLabels.mock.calls[1]![0] as { id: string; pinned?: true }[];
    expect(labels.map((l) => [l.id, l.pinned])).toEqual([['a', true]]);
    releaseTelemetry();
  });

  it('#1409 (RR-12) FR4 — a race crew\'s chip carries its race colour for the border', () => {
    const { overlays, onRemoteLabels } = remoteScene([
      { playerId: 'a', displayName: 'Ada', distanceM: 40, alpha: 1, z: -40, colour: '#D55E00' },
      { playerId: 'b', displayName: 'Bo', distanceM: 60, alpha: 1, z: -60 },
    ]);
    overlays.update(null, null, false, 0, viewProj(), W, H, NO_INSETS);
    const labels = onRemoteLabels.mock.calls[0]![0] as { id: string; colour?: string }[];
    expect(labels.map((l) => [l.id, l.colour])).toEqual([['a', '#D55E00'], ['b', undefined]]);
    releaseTelemetry();
  });
});
