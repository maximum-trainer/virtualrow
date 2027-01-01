import { render, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { fake } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(d: unknown) => void>>();
  return {
    fake: {
      listeners,
      on(e: string, fn: (d: unknown) => void) {
        if (!listeners.has(e)) listeners.set(e, new Set());
        listeners.get(e)!.add(fn);
      },
      off(e: string, fn: (d: unknown) => void) {
        listeners.get(e)?.delete(fn);
      },
      emit(e: string, d?: unknown) {
        listeners.get(e)?.forEach((fn) => fn(d));
      },
      connect: vi.fn(async () => true),
      disconnect: vi.fn(async () => {}),
      getDeviceName: vi.fn((): string | null => null),
    },
  };
});

vi.mock('../lib/adapters/ftmsBluetoothService', () => ({ ftmsBluetoothService: fake }));

import FTMSDevice from '../lib/ui/FTMSDevice.svelte';

// #542 P1: FTMSDevice ported to Svelte, same DOM/classes the specs use.
describe('FTMSDevice.svelte', () => {
  beforeEach(() => {
    fake.listeners.clear();
    fake.connect.mockClear();
    fake.disconnect.mockClear();
    fake.connect.mockResolvedValue(true);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the disconnected FTMS panel with its connect button and note', () => {
    const { container } = render(FTMSDevice);
    expect(container.querySelector('.device-name')?.textContent).toBe('Rowing machine (FTMS)');
    expect(container.querySelector('.btn-connect')?.textContent?.trim()).toBe(
      'Connect FTMS Rower',
    );
    expect(container.querySelector('.device-note')?.textContent).toContain(
      'FTMS-compatible rowing machine',
    );
  });

  it('connects and shows the device name from the event', async () => {
    const { container } = render(FTMSDevice);
    await fireEvent.click(container.querySelector('.btn-connect')!);
    expect(fake.connect).toHaveBeenCalledTimes(1);

    fake.emit('connected', { deviceName: 'WaterRower' });
    await tick();
    expect(container.querySelector('.device-name')?.textContent).toBe('WaterRower');
    expect(container.querySelector('.device-status.connected')).not.toBeNull();
  });

  // #1627 D4 — one live value to test the machine; the row HUD has the rest.
  it('shows one live pace readout', async () => {
    const { container } = render(FTMSDevice);
    fake.emit('data', { pace: 118, distance: 1000, elapsedTime: 60, cadence: 24 });
    await tick();
    const labels = Array.from(container.querySelectorAll('.metric-label')).map((n) => n.textContent);
    const values = Array.from(container.querySelectorAll('.metric-value')).map((n) => n.textContent);
    expect(labels).toEqual(['Pace']);
    expect(values).toEqual(['1:58']);
  });

  it('#1627 — starts connected when mounted after the rower connected elsewhere', () => {
    const { container } = render(FTMSDevice, { initiallyConnected: true });
    expect(container.querySelector('.device-status.connected')).not.toBeNull();
  });

  it('#1738 — mounted after the one rower button connected, it names the machine from the adapter', () => {
    fake.getDeviceName.mockReturnValueOnce('WaterRower S4');
    const { container } = render(FTMSDevice, { initiallyConnected: true });
    expect(container.querySelector('.device-name')?.textContent).toBe('WaterRower S4');
  });

  it('falls back to "Rowing machine (FTMS)" (#1738 FR5) when the connected event carries no name', async () => {
    const { container } = render(FTMSDevice);
    fake.emit('connected', {});
    await tick();
    expect(container.querySelector('.device-name')?.textContent).toBe('Rowing machine (FTMS)');
    expect(container.querySelector('.device-status.connected')).not.toBeNull();
  });

  it('re-enables the connect button when connect() resolves false', async () => {
    fake.connect.mockResolvedValue(false);
    const { container } = render(FTMSDevice);
    await fireEvent.click(container.querySelector('.btn-connect')!);
    await tick();
    const btn = container.querySelector('.btn-connect') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.disabled).toBe(false);
  });

  it('disconnects from the disconnect button once connected', async () => {
    const { container } = render(FTMSDevice);
    fake.emit('connected', { deviceName: 'WaterRower' });
    await tick();
    await fireEvent.click(container.querySelector('.btn-disconnect')!);
    expect(fake.disconnect).toHaveBeenCalledTimes(1);
  });

  it('shows a placeholder pace and no other metric', async () => {
    const { container } = render(FTMSDevice);
    fake.emit('data', {
      pace: 0,
      distance: 2000,
      elapsedTime: 3700, // seconds → hours branch of formatTime
      power: 150,
      cadence: 22,
      heartRate: 150,
    });
    await tick();
    const labels = Array.from(container.querySelectorAll('.metric-label')).map((n) => n.textContent);
    const values = Array.from(container.querySelectorAll('.metric-value')).map((n) => n.textContent);
    expect(labels).toEqual(['Pace']);
    expect(values).toEqual(['--:--']);
  });

  it('surfaces a service error', async () => {
    const { container } = render(FTMSDevice);
    fake.emit('error', { message: 'no FTMS device' });
    await tick();
    expect(container.querySelector('.error-message')?.textContent).toContain('no FTMS device');
  });

  it('removes its listeners on unmount', () => {
    const { unmount } = render(FTMSDevice);
    expect(fake.listeners.get('data')?.size).toBe(1);
    unmount();
    expect(fake.listeners.get('data')?.size ?? 0).toBe(0);
  });
});
