/**
 * Tests for the BLE connect-error telemetry helper (#1013).
 *
 * Covers:
 *  - every one of the eight documented error categories
 *  - UA parsing
 *  - scrubbing (the shipped payload has no device name or MAC)
 *  - rate limit (10/min per (role, category), 11th and later counted and
 *    summarised by a single ble.connect-error-suppressed event)
 *  - ble.connect-success emission and retryCount reset
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BleDisconnectMidHandshakeError,
  BleTimeoutError,
  BleUnsupportedError,
  classifyBleError,
  parseUserAgent,
  recordBleConnectError,
  recordBleConnectSuccess,
  resetBleTelemetryForTests,
} from '../lib/adapters/bleConnectTelemetry';
import {
  clearTelemetry,
  openTelemetry,
  readTelemetry,
  subscribeTelemetry,
} from '../lib/utils/sceneTelemetryLog';

function captured(kind?: string): Array<Record<string, unknown>> {
  const events = readTelemetry();
  return (kind ? events.filter((e) => e.kind === kind) : events).map(
    (e) => (e.detail ?? {}) as Record<string, unknown>,
  );
}

beforeEach(() => {
  // Each test starts with a clean in-memory log; recordTelemetry emits its own
  // run-start marker, which we strip by clearing after init.
  openTelemetry(null);
  clearTelemetry();
  resetBleTelemetryForTests();
});

afterEach(() => {
  clearTelemetry();
  resetBleTelemetryForTests();
});

describe('classifyBleError', () => {
  it.each([
    ['requestDevice', { name: 'NotFoundError' }, 'user-cancelled'],
    ['requestDevice', { name: 'AbortError' }, 'user-cancelled'],
    ['requestDevice', { name: 'SecurityError' }, 'permission-denied'],
    ['requestDevice', { name: 'NotAllowedError' }, 'permission-denied'],
    ['gatt', { name: 'NetworkError' }, 'gatt-connect-failed'],
    ['getPrimaryService', { name: 'NotFoundError' }, 'service-not-found'],
    ['getCharacteristic', { name: 'NotFoundError' }, 'characteristic-not-found'],
    ['startNotifications', { name: 'NotSupportedError' }, 'characteristic-not-found'],
  ] as const)('step=%s + %o -> %s', (step, err, category) => {
    expect(classifyBleError(err, step)).toBe(category);
  });

  it('detects our own tagged errors regardless of step', () => {
    expect(classifyBleError(new BleUnsupportedError('x'), 'requestDevice')).toBe('unsupported');
    expect(classifyBleError(new BleTimeoutError('x'), 'gatt')).toBe('timeout');
    expect(classifyBleError(new BleDisconnectMidHandshakeError('x'), 'getCharacteristic')).toBe(
      'gatt-disconnect-midhandshake',
    );
  });

  it('unknown shapes fall to "other"', () => {
    expect(classifyBleError(new Error('weird'), 'requestDevice')).toBe('other');
  });
});

describe('parseUserAgent', () => {
  it('Chrome on Windows', () => {
    const r = parseUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    );
    expect(r).toEqual({ browser: 'chrome', browserVersion: 131, platform: 'win' });
  });
  it('Edge on Mac picks Edge, not Chrome', () => {
    const r = parseUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    );
    expect(r).toEqual({ browser: 'edge', browserVersion: 131, platform: 'mac' });
  });
  it('Safari on iOS', () => {
    const r = parseUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    );
    expect(r).toEqual({ browser: 'safari', browserVersion: 17, platform: 'ios' });
  });
  it('Firefox on Linux', () => {
    const r = parseUserAgent(
      'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0',
    );
    expect(r).toEqual({ browser: 'firefox', browserVersion: 120, platform: 'linux' });
  });
  it('unknown UA', () => {
    expect(parseUserAgent('curl/8.0')).toEqual({ browser: 'other', browserVersion: 0, platform: 'other' });
  });
});

describe('recordBleConnectError', () => {
  it('emits ble.connect-error with role, category, step, errorName and no message', () => {
    const err = Object.assign(new Error('Failed to connect to "Dan\'s HRM 41:AA:BB:CC:DD:EE"'), {
      name: 'NetworkError',
    });
    recordBleConnectError({ role: 'hr', step: 'gatt', error: err, elapsedMs: 123.6 });
    const events = captured('ble.connect-error');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      role: 'hr',
      category: 'gatt-connect-failed',
      step: 'gatt',
      errorName: 'NetworkError',
      elapsedMs: 124,
      retryCount: 1,
    });
    // Nothing anywhere in the payload mentions the device name or MAC
    const serialised = JSON.stringify(events[0]);
    expect(serialised).not.toContain('Dan');
    expect(serialised).not.toContain('HRM');
    expect(serialised).not.toContain('41:AA');
  });

  it('retryCount increments across failures and resets after a success', () => {
    const err = { name: 'NetworkError' };
    recordBleConnectError({ role: 'hr', step: 'gatt', error: err, elapsedMs: 10 });
    recordBleConnectError({ role: 'hr', step: 'gatt', error: err, elapsedMs: 10 });
    const retries = captured('ble.connect-error').map((d) => d['retryCount']);
    expect(retries).toEqual([1, 2]);

    recordBleConnectSuccess({ role: 'hr', elapsedMs: 50 });
    const success = captured('ble.connect-success');
    expect(success).toHaveLength(1);
    expect(success[0]).toMatchObject({ role: 'hr', retryCount: 2, elapsedMs: 50 });

    recordBleConnectError({ role: 'hr', step: 'gatt', error: err, elapsedMs: 10 });
    const retriesAfter = captured('ble.connect-error').map((d) => d['retryCount']);
    expect(retriesAfter).toEqual([1, 2, 1]);
  });

  it('caps at 10 per (role, category) per minute and summarises the rest', () => {
    // 15 errors in a row of the same (role, category)
    const err = { name: 'NetworkError' };
    for (let i = 0; i < 15; i++) {
      recordBleConnectError({ role: 'ftms', step: 'gatt', error: err, elapsedMs: 1 });
    }
    expect(captured('ble.connect-error')).toHaveLength(10);
    expect(captured('ble.connect-error-suppressed')).toHaveLength(0);

    // Walk clock past the window; next failure flushes the suppressed summary
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 60_001);
    recordBleConnectError({ role: 'ftms', step: 'gatt', error: err, elapsedMs: 1 });
    vi.restoreAllMocks();

    const suppressed = captured('ble.connect-error-suppressed');
    expect(suppressed).toHaveLength(1);
    expect(suppressed[0]).toMatchObject({ role: 'ftms', category: 'gatt-connect-failed', count: 5 });
    expect(captured('ble.connect-error')).toHaveLength(11);
  });

  it('a different (role, category) keeps its own window', () => {
    const err = { name: 'NetworkError' };
    for (let i = 0; i < 12; i++) {
      recordBleConnectError({ role: 'hr', step: 'gatt', error: err, elapsedMs: 1 });
    }
    // hr+gatt capped at 10
    for (let i = 0; i < 3; i++) {
      recordBleConnectError({ role: 'ftms', step: 'gatt', error: err, elapsedMs: 1 });
    }
    expect(captured('ble.connect-error').filter((d) => d['role'] === 'hr')).toHaveLength(10);
    expect(captured('ble.connect-error').filter((d) => d['role'] === 'ftms')).toHaveLength(3);
  });

  it('receives one event per listener invocation, matching what the shipper would see', () => {
    const seen: Array<{ kind: string; detail: Record<string, unknown> | undefined }> = [];
    const unsub = subscribeTelemetry((e) => {
      if (e.kind.startsWith('ble.')) seen.push({ kind: e.kind, detail: e.detail });
    });
    recordBleConnectError({ role: 'pm5', step: 'getPrimaryService', error: { name: 'NotFoundError' }, elapsedMs: 5 });
    recordBleConnectSuccess({ role: 'pm5', elapsedMs: 42 });
    unsub();
    expect(seen.map((e) => e.kind)).toEqual(['ble.connect-error', 'ble.connect-success']);
    expect(seen[0]?.detail).toMatchObject({ role: 'pm5', category: 'service-not-found' });
  });
});
