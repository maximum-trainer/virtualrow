// #1522 (UX-14) — one word for a device's state, shared by the card's badge
// and its device line (FR1/FR2). #1627 replaced the start checklist (FR3) with
// the Row screen's device status chip, which shows both devices at once.
import { describe, expect, it } from 'vitest';
import { deviceStatus } from '../lib/ui/startButtonState';

describe('device status (#1522 UX-14)', () => {
  it('FR1/FR2: a simulated device says so', () => {
    expect(deviceStatus({ connected: true, simulated: false })).toEqual({ label: 'Connected', tone: 'connected' });
    expect(deviceStatus({ connected: false, simulated: true })).toEqual({ label: 'Simulated', tone: 'connected' });
    expect(deviceStatus({ connected: true, simulated: true })).toEqual({ label: 'Simulated', tone: 'connected' });
    expect(deviceStatus({ connected: false, simulated: false })).toEqual({ label: 'Not connected', tone: 'disconnected' });
  });
});
