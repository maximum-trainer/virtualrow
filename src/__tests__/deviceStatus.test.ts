// #1522 (UX-14) — one word for a device's state, shared by the card's badge
// and its device line (FR1/FR2), and the start checklist (FR3).
import { describe, expect, it } from 'vitest';
import { deviceStatus, startChecklist } from '../lib/ui/startButtonState';

describe('device status (#1522 UX-14)', () => {
  it('FR1/FR2: a simulated device says so', () => {
    expect(deviceStatus({ connected: true, simulated: false })).toEqual({ label: 'Connected', tone: 'connected' });
    expect(deviceStatus({ connected: false, simulated: true })).toEqual({ label: 'Simulated', tone: 'connected' });
    expect(deviceStatus({ connected: true, simulated: true })).toEqual({ label: 'Simulated', tone: 'connected' });
    expect(deviceStatus({ connected: false, simulated: false })).toEqual({ label: 'Not connected', tone: 'disconnected' });
  });

  it('FR3: both steps, every time', () => {
    expect(startChecklist({ rowerConnected: false, hrConnected: false })).toEqual([
      { step: 1, text: 'Rowing machine: not connected', done: false },
      { step: 2, text: 'Heart rate (optional): not connected', done: false },
    ]);
    expect(startChecklist({ rowerConnected: true, hrConnected: false }).map((l) => l.text)).toEqual([
      'Rowing machine: connected',
      'Heart rate (optional): not connected',
    ]);
    expect(startChecklist({ rowerConnected: true, hrConnected: true }).every((l) => l.done)).toBe(true);
  });
});
