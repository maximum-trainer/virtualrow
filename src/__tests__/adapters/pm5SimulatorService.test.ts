import { describe, expect, it } from 'vitest';

import { PM5SimulatorService } from '../../lib/adapters/pm5SimulatorService';

/** #1140 — Concept2 formulas + wall-clock-driven distance in the simulator. */
describe('PM5SimulatorService', () => {
  it('reports 203 W (±1) at 2:00/500m', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ pace: 120, isRowing: true });
    const start = 1_000;
    sim.startAt(start);
    sim.tickAt(start + 250);
    const data = sim.getData();
    sim.stop();
    expect(data.power).toBeGreaterThanOrEqual(202);
    expect(data.power).toBeLessThanOrEqual(204);
  });

  it('cadence follows cadenceForPace by default', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ pace: 105, isRowing: true });
    const start = 1_000;
    sim.startAt(start);
    sim.tickAt(start + 250);
    const data = sim.getData();
    sim.stop();
    expect(data.cadence).toBe(30);
  });

  it('accumulates calories at kcal/h over wall-clock time', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ pace: 120, isRowing: true });
    const start = 1_000_000;
    sim.startAt(start);
    // Push the simulator forward by 60 minutes of wall-clock time.
    sim.tickAt(start + 60 * 60 * 1000);
    const data = sim.getData();
    sim.stop();
    // (4 × 203) / 1.1639 + 300 ≈ 997.83 kcal/h → ~998 kcal after 1 h.
    expect(data.calories).toBeGreaterThanOrEqual(993);
    expect(data.calories).toBeLessThanOrEqual(1003);
  });

  it('distance integrates the real elapsed time between ticks', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ pace: 120, isRowing: true });
    const start = 2_000_000;
    sim.startAt(start);
    // Throttled tab: a single 1 s gap instead of four 250 ms ticks.
    sim.tickAt(start + 1000);
    const afterOne = sim.getData().distance;
    // After 60 s at 2:00 (4.1667 m/s): 250 m ± 1.
    for (let t = 2; t <= 60; t += 1) sim.tickAt(start + t * 1000);
    const data = sim.getData();
    sim.stop();
    expect(afterOne).toBeGreaterThanOrEqual(4);
    expect(afterOne).toBeLessThanOrEqual(5);
    expect(data.distance).toBeGreaterThanOrEqual(249);
    expect(data.distance).toBeLessThanOrEqual(251);
  });

  it('heart rate is an integer in every tick', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ pace: 120, heartRate: 150, isRowing: true });
    const start = 3_000_000;
    sim.startAt(start);
    for (let t = 1; t <= 30; t += 1) {
      sim.tickAt(start + t * 1000);
      const heartRate = sim.getData().heartRate ?? 0;
      expect(heartRate).toBe(Math.round(heartRate));
    }
    sim.stop();
  });

  it('idle HR decays toward 60 bpm as an integer', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ heartRate: 150, isRowing: false });
    const start = 4_000_000;
    sim.startAt(start);
    for (let t = 1; t <= 600; t += 1) sim.tickAt(start + t * 1000);
    const heartRate = sim.getData().heartRate ?? 0;
    sim.stop();
    expect(heartRate).toBe(60);
  });
});
