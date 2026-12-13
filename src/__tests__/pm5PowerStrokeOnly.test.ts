// #1178 RV2-02. The HUD power tile showed the whole-workout average
// most of the time because both 0x0033 averagePower and 0x0036
// strokePower were coalesced into PM5Data.power. Stroke power is the
// only live-power source now; the monitor's own averages live on
// their own fields.

import { describe, expect, it } from 'vitest';
import { Concept2BluetoothService } from '../lib/adapters/bluetoothService';
import type { PM5Data } from '../lib/types/index';

function dispatch(
  svc: Concept2BluetoothService,
  event: { type: string; data: Record<string, unknown> },
): PM5Data {
  (svc as unknown as { handlePM5Message: (msg: unknown) => void }).handlePM5Message(event);
  return svc.getPM5Data();
}

describe('#1178 FR1 — PM5Data.power is stroke power only', () => {
  it('additional-status2 averagePower does not overwrite a prior strokePower', () => {
    const svc = new Concept2BluetoothService();
    dispatch(svc, { type: 'additional-stroke-data', data: { strokePower: 320 } });
    const after = dispatch(svc, {
      type: 'additional-status2',
      data: {
        averagePower: 185,
        totalCalories: 100,
        splitIntervalAvgPower: 200,
        splitIntervalAvgPace: 125,
      },
    });
    expect(after.power).toBe(320);
    expect(after.averagePower).toBe(185);
    expect(after.splitAvgPower).toBe(200);
    expect(after.splitAvgPace).toBe(125);
  });

  it('additional-status2 alone (no stroke seen yet) does not write power', () => {
    const svc = new Concept2BluetoothService();
    const before = svc.getPM5Data().power;
    const after = dispatch(svc, {
      type: 'additional-status2',
      data: { averagePower: 190, totalCalories: 100 },
    });
    expect(after.power).toBe(before);
    expect(after.averagePower).toBe(190);
  });

  it('a multiplexed frame with both averagePower and strokePower picks stroke power', () => {
    const svc = new Concept2BluetoothService();
    const after = dispatch(svc, {
      type: 'multiplexed-information',
      data: { averagePower: 200, strokePower: 180 },
    });
    expect(after.power).toBe(180);
    expect(after.averagePower).toBe(200);
  });

  it('stroke power of 0 is valid (first paddle stroke) — not a hole', () => {
    const svc = new Concept2BluetoothService();
    const after = dispatch(svc, {
      type: 'additional-stroke-data',
      data: { strokePower: 0 },
    });
    expect(after.power).toBe(0);
  });
});

describe('#1178 FR3 — stroke power goes stale after 6 s without a stroke', () => {
  it('holds the last stroke power between strokes, then flags it stale and reports 0 W', () => {
    let now = 10_000;
    const svc = new Concept2BluetoothService({ now: () => now });
    dispatch(svc, { type: 'additional-stroke-data', data: { strokePower: 300 } });

    now += 5_000;
    const held = dispatch(svc, { type: 'additional-status2', data: { averagePower: 200 } });
    expect(held.power).toBe(300);
    expect(held.powerStale).toBe(false);

    now += 2_000; // 7 s since the last stroke
    const stale = dispatch(svc, { type: 'additional-status2', data: { averagePower: 200 } });
    expect(stale.power).toBe(0);
    expect(stale.powerStale).toBe(true);

    const resumed = dispatch(svc, { type: 'additional-stroke-data', data: { strokePower: 280 } });
    expect(resumed.power).toBe(280);
    expect(resumed.powerStale).toBe(false);
  });

  it('never marks power stale before the first stroke', () => {
    let now = 0;
    const svc = new Concept2BluetoothService({ now: () => now });
    now += 60_000;
    const d = dispatch(svc, { type: 'additional-status2', data: { averagePower: 200 } });
    expect(d.powerStale).toBeUndefined();
  });
});
