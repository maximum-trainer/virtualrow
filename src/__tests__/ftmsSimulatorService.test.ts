import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { FTMSSimulatorService } from '../lib/adapters/ftmsSimulatorService';

describe('FTMSSimulatorService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeHarness() {
    const service = {
      simulateConnect: vi.fn(),
      simulateData: vi.fn(),
      simulateDisconnect: vi.fn(),
    };
    const sim = new FTMSSimulatorService(service);
    return { service, sim };
  }

  it('fires `connected` on start and `disconnected` on stop', () => {
    const { service, sim } = makeHarness();
    sim.start();
    expect(service.simulateConnect).toHaveBeenCalledWith('FTMS Simulator');
    sim.stop();
    expect(service.simulateDisconnect).toHaveBeenCalled();
  });

  it('is idempotent on repeated start/stop', () => {
    const { service, sim } = makeHarness();
    sim.start();
    sim.start();
    expect(service.simulateConnect).toHaveBeenCalledTimes(1);
    sim.stop();
    sim.stop();
    expect(service.simulateDisconnect).toHaveBeenCalledTimes(1);
  });

  it('ticks a frame every 250ms through `simulateData`', () => {
    const { service, sim } = makeHarness();
    sim.updateSettings({ pace: 120, cadence: 24, heartRate: 140, power: 180, isRowing: true });
    sim.start();
    vi.advanceTimersByTime(260);
    expect(service.simulateData).toHaveBeenCalled();
    const frame = service.simulateData.mock.calls.at(-1)?.[0];
    expect(frame.pace).toBeGreaterThan(100);
    expect(frame.pace).toBeLessThan(140);
    expect(frame.cadence).toBeGreaterThan(20);
    expect(frame.heartRate).toBeGreaterThan(130);
    expect(frame.power).toBeGreaterThan(150);
    sim.stop();
  });

  it('accumulates distance across ticks while rowing', () => {
    const { service, sim } = makeHarness();
    sim.updateSettings({ pace: 120, isRowing: true });
    sim.start();
    vi.advanceTimersByTime(1100); // ~4 ticks
    const frames = service.simulateData.mock.calls.map((c) => c[0]);
    const distances = frames.map((f) => f.distance);
    expect(distances[0]).toBeLessThan(distances.at(-1));
    sim.stop();
  });

  it('holds pace/power at zero while not rowing', () => {
    const { service, sim } = makeHarness();
    sim.updateSettings({ isRowing: false });
    sim.start();
    vi.advanceTimersByTime(260);
    const frame = service.simulateData.mock.calls.at(-1)?.[0];
    expect(frame.pace).toBe(0);
    expect(frame.power).toBe(0);
    expect(frame.cadence).toBe(0);
    sim.stop();
  });

  it('reflects live setting changes on the next tick while rowing', () => {
    const { service, sim } = makeHarness();
    sim.updateSettings({ pace: 120, isRowing: true });
    sim.start();
    vi.advanceTimersByTime(260);
    sim.updateSettings({ power: 300 });
    vi.advanceTimersByTime(260);
    const frame = service.simulateData.mock.calls.at(-1)?.[0];
    expect(frame.power).toBeGreaterThan(280);
    sim.stop();
  });
});
