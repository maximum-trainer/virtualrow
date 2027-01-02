import { describe, expect, it, vi } from 'vitest';
import { createTelemetry } from '../telemetry';
import { localPresenceUpdate, publishCameraTelemetry, publishRowerTelemetry } from '../rowerTelemetry';

const boat = (over: Partial<Parameters<typeof localPresenceUpdate>[0]> = {}) => ({
  world: [12, 0, -34],
  progress: 0.25,
  distanceMeters: 1432,
  direction: 1,
  ...over,
});

describe('localPresenceUpdate', () => {
  it('maps the boat state and speed into the presence payload', () => {
    const update = localPresenceUpdate(boat(), 2.4, 6000, 0.5, 24);
    expect(update).toMatchObject({
      distanceM: 1432,
      speedMps: 2.4,
      routeM: 1500,
      dir: 1,
      strokePhase: 0.5,
      driveRatio: 0.4,
    });
    expect(update.strokeRate).toBe(24);
  });

  it('omits strokeRate while the stroke clock has no cadence', () => {
    const update = localPresenceUpdate(boat(), 2.4, 6000, 0.5, 0);
    expect('strokeRate' in update).toBe(false);
  });

  it('keeps the signed direction of a reverse row', () => {
    const update = localPresenceUpdate(boat({ direction: -1 }), 2, 6000, 0, 20);
    expect(update.dir).toBe(-1);
  });

  it('normalises any other direction value to forward', () => {
    const update = localPresenceUpdate(boat({ direction: 7 }), 2, 6000, 0, 20);
    expect(update.dir).toBe(1);
  });
});

describe('publishRowerTelemetry', () => {
  it('writes position, progress, cadence and stroke phase onto the handles', () => {
    const telemetry = createTelemetry(vi.fn());
    publishRowerTelemetry(telemetry, boat(), 24, 0.75);
    expect(telemetry.pos.x).toBe(12);
    expect(telemetry.pos.y).toBe(0);
    expect(telemetry.pos.z).toBe(-34);
    expect(telemetry.pos.progress).toBe(0.25);
    expect(telemetry.crew.cadenceSpm).toBe(24);
    expect(telemetry.crew.strokePhase).toBe(0.75);
  });

  it('clamps a negative cadence and treats a missing one as zero', () => {
    const telemetry = createTelemetry(vi.fn());
    publishRowerTelemetry(telemetry, boat(), -5, 0);
    expect(telemetry.crew.cadenceSpm).toBe(0);
    publishRowerTelemetry(telemetry, boat(), undefined, 0);
    expect(telemetry.crew.cadenceSpm).toBe(0);
  });
});

describe('publishCameraTelemetry', () => {
  it('writes the camera pose and normalises a non-finite ceiling to null', () => {
    const telemetry = createTelemetry(vi.fn());
    publishCameraTelemetry(telemetry, { position: [1, 2, 3], lookAt: [4, 5, 6], fov: 55, fovV: 50, fovH: 70 }, 42);
    expect(telemetry.camera).toMatchObject({ x: 1, y: 2, z: 3, lookX: 4, lookY: 5, lookZ: 6, fov: 55, fovV: 50, fovH: 70, ceiling: 42 });
    publishCameraTelemetry(telemetry, { position: [0, 0, 0], lookAt: [0, 0, -1], fov: 55, fovV: 50, fovH: 70 }, Number.NaN);
    expect(telemetry.camera.ceiling).toBeNull();
  });
});
