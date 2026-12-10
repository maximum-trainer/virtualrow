/**
 * BLE auto-reconnect controller (#1126, RV-07).
 *
 * The two rower adapters (PM5 CSAFE, FTMS) used to treat a
 * `gattserverdisconnected` event as the end of the row — `device = null`,
 * emit `disconnected`, done. Any transient radio dropout (common on Windows
 * and Android Chrome) therefore killed a row that would have recovered on
 * its own. This controller keeps the `BluetoothDevice` reference and
 * attempts `device.gatt.connect()` + characteristic subscription with
 * backoff (0.5, 1, 2, 4, 8 s, then every 8 s) for up to two minutes. A
 * user-initiated disconnect bypasses it.
 *
 * Framework-free and DOM-free: the controller owns only the schedule and
 * the state, and defers all device work to a caller-supplied
 * `attemptReconnect` so the PM5 and FTMS adapters can reuse it.
 */

import type { BleRole } from './bleConnectTelemetry';

export type ReconnectState = 'idle' | 'reconnecting' | 'giveup';

/**
 * Backoff schedule (ms): 0.5, 1, 2, 4, 8, then 8 s. Public so tests can
 * reference the same shape the controller runs against.
 */
export const RECONNECT_BACKOFF_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];
export const RECONNECT_STEADY_INTERVAL_MS = 8000;
export const RECONNECT_GIVEUP_MS = 120_000;

export interface ReconnectEnvironment {
  /**
   * Try to re-attach to the device, resubscribe to notifications and emit
   * the adapter's own `connected`/`reconnected` event. Resolves `true` on
   * success, `false` on failure (or throws — thrown errors are treated as
   * failures too). The controller supplies the attempt number so the
   * adapter can tag telemetry with it.
   */
  attemptReconnect: (attempt: number) => Promise<boolean>;
  /** Wall-clock time in ms since epoch. Injected so tests fake it. */
  now: () => number;
  /**
   * Schedule a callback. Tests pass a synchronous driver; production uses
   * `window.setTimeout`.
   */
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  onStateChange: (state: ReconnectState, info: ReconnectInfo) => void;
}

export interface ReconnectInfo {
  readonly role: BleRole;
  readonly attempt: number;
  readonly startedAt: number;
  readonly nextAttemptAt: number | null;
  readonly elapsedMs: number;
}

export class BleReconnectController {
  private state: ReconnectState = 'idle';
  private attempt = 0;
  private startedAt = 0;
  private nextAttemptAt: number | null = null;
  private timer: unknown = null;
  private readonly role: BleRole;
  private readonly env: ReconnectEnvironment;

  constructor(role: BleRole, env: ReconnectEnvironment) {
    this.role = role;
    this.env = env;
  }

  getState(): ReconnectState {
    return this.state;
  }

  /**
   * Begin the backoff schedule. A noop if already reconnecting. The first
   * attempt lands after `RECONNECT_BACKOFF_MS[0]` so the radio has a
   * breath to come back before we talk to it again.
   */
  start(): void {
    if (this.state === 'reconnecting') return;
    this.state = 'reconnecting';
    this.attempt = 0;
    this.startedAt = this.env.now();
    this.scheduleNext();
    this.emitState();
  }

  /** Try to connect now, out of schedule (user tapped Reconnect). */
  tryNow(): void {
    if (this.state !== 'reconnecting') {
      // A manual retry after give-up also reopens the schedule.
      this.state = 'reconnecting';
      this.attempt = 0;
      this.startedAt = this.env.now();
    }
    this.cancelTimer();
    this.nextAttemptAt = this.env.now();
    this.emitState();
    void this.runAttempt();
  }

  /** The adapter's user-initiated disconnect, or a successful reconnect. */
  stop(): void {
    this.cancelTimer();
    this.state = 'idle';
    this.attempt = 0;
    this.nextAttemptAt = null;
    this.emitState();
  }

  /** Dispose: drops every timer and goes silent. */
  dispose(): void {
    this.cancelTimer();
    this.state = 'idle';
  }

  private scheduleNext(): void {
    this.cancelTimer();
    if (this.state !== 'reconnecting') return;
    const elapsed = this.env.now() - this.startedAt;
    const idx = this.attempt;
    const nextDelay =
      idx < RECONNECT_BACKOFF_MS.length
        ? (RECONNECT_BACKOFF_MS[idx] ?? RECONNECT_STEADY_INTERVAL_MS)
        : RECONNECT_STEADY_INTERVAL_MS;
    // Give up when either we are already past the budget, or the next
    // attempt would land past it — so a long steady-state interval doesn't
    // park us in `reconnecting` indefinitely waiting for one last doomed try.
    if (elapsed >= RECONNECT_GIVEUP_MS || elapsed + nextDelay > RECONNECT_GIVEUP_MS) {
      this.state = 'giveup';
      this.nextAttemptAt = null;
      this.emitState();
      return;
    }
    this.nextAttemptAt = this.env.now() + nextDelay;
    this.timer = this.env.setTimeout(() => {
      this.timer = null;
      void this.runAttempt();
    }, nextDelay);
  }

  private async runAttempt(): Promise<void> {
    if (this.state !== 'reconnecting') return;
    this.attempt += 1;
    const attemptNumber = this.attempt;
    let success = false;
    try {
      success = await this.env.attemptReconnect(attemptNumber);
    } catch {
      success = false;
    }
    if (this.state !== 'reconnecting') return; // stopped mid-flight
    if (success) {
      this.stop();
      return;
    }
    this.scheduleNext();
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.env.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emitState(): void {
    const info: ReconnectInfo = {
      role: this.role,
      attempt: this.attempt,
      startedAt: this.startedAt,
      nextAttemptAt: this.nextAttemptAt,
      elapsedMs: Math.max(0, this.env.now() - this.startedAt),
    };
    this.env.onStateChange(this.state, info);
  }
}
