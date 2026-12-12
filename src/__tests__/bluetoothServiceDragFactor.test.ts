/**
 * #1147 FR2 — the PM5 adapter reads the drag factor over CSAFE at connect
 * and emits `drag-factor`, before any row (it used to arrive only with the
 * end-of-workout summary, 0x0039).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const pm5 = vi.hoisted(() => ({ dragFactor: 128 as number, writes: [] as number[][] }));

vi.mock('../lib/vendor/pm5-base.js', async () => {
  const { buildCsafeFrame } = await import('../lib/adapters/pm5Csafe');
  const rxListeners = new Set<(e: { target: { value: DataView } }) => void>();
  const rx = {
    addEventListener: (_t: string, l: (e: { target: { value: DataView } }) => void) => rxListeners.add(l),
    removeEventListener: (_t: string, l: (e: { target: { value: DataView } }) => void) => rxListeners.delete(l),
    startNotifications: async () => rx,
  };
  const tx = {
    writeValue: async (bytes: Uint8Array) => {
      pm5.writes.push([...bytes]);
      const reply = buildCsafeFrame([0x01, 0x1a, 0x03, 0xc1, 0x01, pm5.dragFactor]);
      queueMicrotask(() => rxListeners.forEach((l) => l({ target: { value: new DataView(reply.buffer) } })));
    },
  };
  return {
    default: class MockPM5 {
      device: { name: string } | undefined;
      async doConnect() {
        this.device = { name: 'PM5-TEST' };
        return true;
      }
      async addEventListener() {}
      async _getCharacteristic(c: { id: string }) {
        return c.id.startsWith('ce060022') ? rx : tx;
      }
    },
  };
});

import { Concept2BluetoothService } from '../lib/adapters/bluetoothService';
import { planPm5Workout } from '../lib/adapters/pm5WorkoutProgram';
import type { StructuredWorkout } from '../lib/types/index';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('PM5 drag factor at connect (#1147 FR2)', () => {
  beforeEach(() => {
    pm5.writes = [];
    pm5.dragFactor = 128;
    (globalThis as unknown as { navigator: typeof navigator }).navigator = {
      bluetooth: { requestDevice: vi.fn() },
    } as unknown as typeof navigator;
  });

  it('emits drag-factor from a CSAFE read right after connecting', async () => {
    const svc = new Concept2BluetoothService();
    const seen: unknown[] = [];
    svc.on('drag-factor', (d) => seen.push(d));
    expect(await svc.connect()).toBe(true);
    await flush();
    expect(pm5.writes).toContainEqual([0xf1, 0x1a, 0x01, 0xc1, 0xda, 0xf2]);
    expect(seen).toEqual([{ dragFactor: 128, source: 'csafe' }]);
  });

  it('readDragFactor answers the current value and stays quiet on 0', async () => {
    const svc = new Concept2BluetoothService();
    await svc.connect();
    await flush();
    const seen: unknown[] = [];
    svc.on('drag-factor', (d) => seen.push(d));
    pm5.dragFactor = 0;
    expect(await svc.readDragFactor()).toBeNull();
    pm5.dragFactor = 117;
    expect(await svc.readDragFactor()).toBe(117);
    expect(seen).toEqual([{ dragFactor: 117, source: 'csafe' }]);
  });

  it('returns null before a PM5 is connected', async () => {
    expect(await new Concept2BluetoothService().readDragFactor()).toBeNull();
  });

  // #1315 FR1 — the same control channel programs a structured workout.
  const workout = {
    id: 'w', name: 'w', description: '', type: 'custom', totalDuration: 0, targetMetric: 'time',
    createdAt: new Date(0), segments: [{ id: 'a', order: 0, type: 'work', distance: 500, repeat: 4 }],
  } satisfies StructuredWorkout;

  it('#1315 programWorkout writes the plan to the PM5 and reads its Ok', async () => {
    const svc = new Concept2BluetoothService();
    await svc.connect();
    await flush();
    pm5.writes = [];
    expect(await svc.programWorkout(workout)).toEqual({ ok: true, intervals: 4 });
    const plan = planPm5Workout(workout);
    expect(pm5.writes).toEqual(plan.ok ? plan.frames.map((f) => [...f]) : []);
  });

  it('#1315 programWorkout declines before a PM5 is connected, never throwing', async () => {
    expect(await new Concept2BluetoothService().programWorkout(workout)).toEqual({
      ok: false,
      reason: 'the PM5 has no control channel',
    });
  });
});
