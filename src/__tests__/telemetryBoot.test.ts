import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startTelemetry, stopTelemetryForTests } from '../lib/utils/telemetryBoot';
import { clearTelemetry, readTelemetry } from '../lib/utils/sceneTelemetryLog';

/**
 * The scene records its own lifecycle — a context made, lost, restored, a
 * boundary tripped. What it cannot record is the thing that stops it running:
 * an uncaught error, or a promise nobody handled. Those are what a crash
 * usually leaves behind, so they are picked up at the top of the app.
 */

const fakeStorage = (): Storage => {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key: string) => void entries.delete(key),
    setItem: (key: string, value: string) => void entries.set(key, value),
  };
};

const kinds = () => readTelemetry().map((e) => e.kind);

/**
 * The most recent event of a kind, not the first.
 *
 * These listeners append to module state that outlives a single test, so
 * `find` returned whichever event happened to be earliest in the log — which
 * depends on the order the tests ran in, and therefore on the machine. It
 * passed locally and failed on CI, which is the shape of an isolation bug
 * rather than a real one.
 */
const latest = (kind: string) => readTelemetry().filter((e) => e.kind === kind).pop();

describe('starting the telemetry log', () => {
  beforeAll(() => {
    // A clean slate, and no listeners left over from another file.
    stopTelemetryForTests();
    clearTelemetry();
    startTelemetry(fakeStorage());
  });

  afterAll(() => {
    // Taken off again, so this file stops writing into the next one's log.
    stopTelemetryForTests();
    clearTelemetry();
  });

  it('opens the log, so there is something to append to', () => {
    expect(kinds()).toContain('run-start');
  });

  it('records an uncaught error, which the scene cannot record for itself', () => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'boom from nowhere',
        filename: 'app.js',
        lineno: 12,
        colno: 3,
      }),
    );

    const error = latest('error');

    expect(error, 'an uncaught error went unrecorded').toBeTruthy();
    expect(error!.detail).toMatchObject({ message: 'boom from nowhere' });
    expect(error!.detail?.['source']).toBe('app.js:12:3');
  });

  it('records a rejection nobody handled', () => {
    // jsdom does not raise this one on its own, so it is dispatched directly.
    const event = new Event('unhandledrejection') as Event & { reason?: unknown };
    event.reason = new Error('nobody caught me');
    window.dispatchEvent(event);

    const rejection = latest('unhandled-rejection');

    expect(rejection, 'an unhandled rejection went unrecorded').toBeTruthy();
    expect(rejection!.detail).toMatchObject({ message: 'nobody caught me' });
  });

  it('notes the page going away, so a log that just stops means something', () => {
    window.dispatchEvent(new Event('pagehide'));

    expect(kinds()).toContain('page-hide');
  });

  it('installs its listeners once, however often it is called', () => {
    // a strict-mode remount runs it twice, and a hot reload calls it again.
    startTelemetry(fakeStorage());
    startTelemetry(fakeStorage());

    const before = readTelemetry().filter((e) => e.kind === 'error').length;
    window.dispatchEvent(new ErrorEvent('error', { message: 'only once please' }));
    const after = readTelemetry().filter((e) => e.kind === 'error').length;

    expect(after - before, 'the error was recorded more than once').toBe(1);
  });

  it('ignores the benign ResizeObserver loop warning the browser dispatches as an error', () => {
    // Fires when a ResizeObserver callback produces layout that trips another
    // notify cycle. The browser aborts the cycle and raises it as an error
    // event, but nothing is broken: filtering it out keeps the telemetry log
    // (and the D1 triage) focused on real faults. Both wordings seen in the
    // wild — Chromium and Safari word it differently.
    const before = readTelemetry().filter((e) => e.kind === 'error').length;
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'ResizeObserver loop completed with undelivered notifications.',
      }),
    );
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }),
    );
    const after = readTelemetry().filter((e) => e.kind === 'error').length;

    expect(after - before, 'a ResizeObserver loop warning was recorded as an error').toBe(0);
  });

  it('ignores the Android WebView bridge error a host app throws into the page (#1690)', () => {
    // An in-app browser on Android injects a Java object into the page and
    // calls it through postMessage. Once the app tears that object down - the
    // WebView is closing or navigating away - the next call throws "Java object
    // is gone" into our window. Nothing in VirtualRow talks to a Java bridge, so
    // it is the host app's fault and not ours to triage.
    const before = readTelemetry().filter(
      (e) => e.kind === 'error' || e.kind === 'unhandled-rejection',
    ).length;
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'Uncaught Error: Error invoking postMessage: Java object is gone',
      }),
    );
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'Error: Java object is gone' }),
    );
    const rejection = new Event('unhandledrejection');
    Object.defineProperty(rejection, 'reason', {
      value: new Error('Error invoking postMessage: Java object is gone'),
    });
    window.dispatchEvent(rejection);
    const after = readTelemetry().filter(
      (e) => e.kind === 'error' || e.kind === 'unhandled-rejection',
    ).length;

    expect(after - before, 'the Java bridge error was recorded').toBe(0);
  });

  it('still records a postMessage failure of our own', () => {
    // Only the Java bridge wording is filtered: a Worker postMessage that
    // fails (a clone error, say) is a real fault in our code.
    const before = readTelemetry().filter((e) => e.kind === 'error').length;
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: "Failed to execute 'postMessage' on 'Worker': could not be cloned.",
      }),
    );
    const after = readTelemetry().filter((e) => e.kind === 'error').length;

    expect(after - before, 'our own postMessage failure was dropped').toBe(1);
  });

  it('does not open a second log over the first', () => {
    // The repeated calls above must not have wiped what was already recorded.
    expect(readTelemetry().filter((e) => e.kind === 'run-start').length).toBe(1);
  });

  it('works with no storage at all', () => {
    expect(() => startTelemetry(null)).not.toThrow();
  });
});
