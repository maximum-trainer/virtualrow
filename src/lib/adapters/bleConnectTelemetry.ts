/**
 * BLE connection telemetry (#1013).
 *
 * The three Bluetooth adapters — heart rate, PM5 CSAFE and FTMS — surface
 * connection failures to the UI as `emit('error', …)`, and that is where the
 * story used to end. This module records the same failures as structured
 * events (`ble.connect-error`) on the scene telemetry log, so the existing
 * shipper (#421 / #796 / #800) carries them to D1 and #1012 can triage them.
 *
 * Deliberately careful about what leaves the browser:
 *   - we record the DOMException `name`, never the `.message`, because vendor
 *     strings carry device names and MAC addresses.
 *   - the `detail` block has no free-form fields — only the enumerated role,
 *     category, step, errorName, elapsedMs, retryCount, and a coarse UA /
 *     platform family + major. The Worker already strips emails, tokens,
 *     JWTs and long hex runs, but that is the second line.
 *   - rate-limited per `(role, category)` to 10/min; the 11th and later
 *     failures accumulate into a single `ble.connect-error-suppressed`
 *     event with the count. (#1013 D2.)
 *
 * `ble.connect-success` events (#1013 D3) ride through the same module so the
 * D1 query is `errors / (errors + successes)`.
 */

import { recordTelemetry } from '../utils/sceneTelemetryLog';

export type BleRole = 'hr' | 'pm5' | 'ftms';

export type BleStep =
  | 'requestDevice'
  | 'gatt'
  | 'getPrimaryService'
  | 'getCharacteristic'
  | 'startNotifications';

export type BleErrorCategory =
  | 'unsupported'
  | 'user-cancelled'
  | 'permission-denied'
  | 'gatt-connect-failed'
  | 'service-not-found'
  | 'characteristic-not-found'
  | 'gatt-disconnect-midhandshake'
  | 'timeout'
  | 'other';

/** Chrome / Edge / Safari / Firefox / Other + a major version. */
export type BrowserFamily = 'chrome' | 'edge' | 'safari' | 'firefox' | 'other';
export type Platform = 'win' | 'mac' | 'linux' | 'android' | 'ios' | 'other';

export interface BrowserInfo {
  browser: BrowserFamily;
  browserVersion: number;
  platform: Platform;
}

/**
 * Parse a User-Agent string into (family, major, platform). About forty
 * lines of regex rather than another runtime dependency (`ua-parser-js`).
 */
export function parseUserAgent(ua: string): BrowserInfo {
  const lower = ua.toLowerCase();

  // Order matters: Edge includes "Chrome", "OPR" includes "Chrome", etc.
  const matchers: Array<{ family: BrowserFamily; token: RegExp }> = [
    { family: 'edge', token: /edg(?:e|a|ios)?\/(\d+)/ },
    { family: 'firefox', token: /firefox\/(\d+)/ },
    { family: 'chrome', token: /chrome\/(\d+)/ },
    { family: 'safari', token: /version\/(\d+).*safari/ },
  ];
  let browser: BrowserFamily = 'other';
  let browserVersion = 0;
  for (const { family, token } of matchers) {
    const m = token.exec(lower);
    if (m && m[1]) {
      browser = family;
      browserVersion = Math.min(9999, Math.max(0, parseInt(m[1], 10) || 0));
      break;
    }
  }

  let platform: Platform = 'other';
  if (/android/.test(lower)) platform = 'android';
  else if (/(iphone|ipad|ipod)/.test(lower)) platform = 'ios';
  else if (/windows/.test(lower)) platform = 'win';
  else if (/mac os x/.test(lower)) platform = 'mac';
  else if (/(linux|x11)/.test(lower)) platform = 'linux';

  return { browser, browserVersion, platform };
}

function readBrowserInfo(): BrowserInfo {
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    return parseUserAgent(ua);
  } catch {
    return { browser: 'other', browserVersion: 0, platform: 'other' };
  }
}

/**
 * Pick the category from the error and the step. The step narrows the
 * mapping (a `NotFoundError` from `requestDevice` is the user closing the
 * chooser; from `getPrimaryService` it is a missing service).
 */
export function classifyBleError(error: unknown, step: BleStep): BleErrorCategory {
  const name = errorName(error);

  if (name === 'VirtualRowUnsupported') return 'unsupported';
  if (name === 'VirtualRowTimeout') return 'timeout';
  if (name === 'VirtualRowDisconnectMidHandshake') return 'gatt-disconnect-midhandshake';

  if (step === 'requestDevice') {
    if (name === 'NotFoundError' || name === 'AbortError') return 'user-cancelled';
    if (name === 'SecurityError' || name === 'NotAllowedError') return 'permission-denied';
    return 'other';
  }
  if (step === 'gatt') {
    if (name === 'NetworkError') return 'gatt-connect-failed';
    return 'gatt-connect-failed';
  }
  if (step === 'getPrimaryService') return 'service-not-found';
  if (step === 'getCharacteristic') return 'characteristic-not-found';
  if (step === 'startNotifications') return 'characteristic-not-found';
  return 'other';
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && typeof (error as { name?: unknown }).name === 'string') {
    const n = (error as { name: string }).name;
    // Scrub: name should be short and alphanumeric. If it is not, drop it.
    if (/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(n)) return n;
  }
  return 'Error';
}

/** Marker errors our own code throws from the adapter paths. */
export class BleUnsupportedError extends Error {
  override name = 'VirtualRowUnsupported';
}
export class BleTimeoutError extends Error {
  override name = 'VirtualRowTimeout';
}
export class BleDisconnectMidHandshakeError extends Error {
  override name = 'VirtualRowDisconnectMidHandshake';
}

// ── Rate limiting ───────────────────────────────────────────────────────────
//
// Per `(role, category)`: up to 10 ble.connect-error events per rolling minute.
// Further failures in that window are counted and summarised in a single
// ble.connect-error-suppressed event emitted at the end of the window (or on
// the first failure after the window). (#1013 AC 7 / D2.)

const WINDOW_MS = 60_000;
const CAP_PER_WINDOW = 10;

interface Window {
  start: number;
  emitted: number;
  suppressed: number;
}
const windows = new Map<string, Window>();

function windowKey(role: BleRole, category: BleErrorCategory): string {
  return `${role}:${category}`;
}

/** Visible for tests. */
export function resetBleTelemetryForTests(): void {
  windows.clear();
  retryCounts.clear();
}

const retryCounts = new Map<BleRole, number>();

function nextRetryCount(role: BleRole): number {
  const n = (retryCounts.get(role) ?? 0) + 1;
  retryCounts.set(role, n);
  return n;
}

function clearRetryCount(role: BleRole): void {
  retryCounts.delete(role);
}

const now = (): number => {
  try {
    return performance.now();
  } catch {
    return Date.now();
  }
};

export interface BleConnectErrorInput {
  role: BleRole;
  step: BleStep;
  error: unknown;
  /** ms from `connect()` entry to the failure. */
  elapsedMs: number;
}

/**
 * Record one failed connection attempt. Returns the event the shipper will
 * see (or `null` when the event was suppressed by the rate limiter, in which
 * case a `ble.connect-error-suppressed` will be emitted when the window
 * rolls over).
 */
export function recordBleConnectError(input: BleConnectErrorInput): void {
  const category = classifyBleError(input.error, input.step);
  const key = windowKey(input.role, category);
  const t = now();
  let w = windows.get(key);
  if (!w || t - w.start >= WINDOW_MS) {
    if (w && w.suppressed > 0) {
      // Window rolled over with unreported suppressed events — flush the summary.
      recordTelemetry('ble.connect-error-suppressed', {
        role: input.role,
        category,
        count: w.suppressed,
        windowMs: WINDOW_MS,
      });
    }
    w = { start: t, emitted: 0, suppressed: 0 };
    windows.set(key, w);
  }
  if (w.emitted >= CAP_PER_WINDOW) {
    w.suppressed += 1;
    return;
  }
  w.emitted += 1;

  const browser = readBrowserInfo();
  const retryCount = nextRetryCount(input.role);
  recordTelemetry('ble.connect-error', {
    role: input.role,
    category,
    step: input.step,
    errorName: errorName(input.error),
    elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
    retryCount,
    browser: browser.browser,
    browserVersion: browser.browserVersion,
    platform: browser.platform,
  });
}

/**
 * Record a successful connection. Resets the retry counter for this role so a
 * later failure starts from 1 again. (#1013 D3.)
 */
export function recordBleConnectSuccess(input: {
  role: BleRole;
  elapsedMs: number;
}): void {
  const retryCount = retryCounts.get(input.role) ?? 0;
  clearRetryCount(input.role);
  const browser = readBrowserInfo();
  recordTelemetry('ble.connect-success', {
    role: input.role,
    elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
    retryCount,
    browser: browser.browser,
    browserVersion: browser.browserVersion,
    platform: browser.platform,
  });
}
