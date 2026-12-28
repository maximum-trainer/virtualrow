/**
 * #1109 FR1 / D1 — which force channel a stroke's curve comes from.
 *
 * The maintainer 12-12: the distance channel (`0x0043`, force against handle travel)
 * first, then the time channel (`0x003D`, force against time), then asking
 * the PM5 for the curve over CSAFE. 2026 firmware sends `0x0043` just after
 * `0x003D` for the same stroke, so a time curve is held for
 * {@link TIME_CURVE_HOLD_MS}: a distance curve inside that window replaces
 * it, and once any distance curve has arrived, time curves are dropped for
 * the rest of the connection. Older firmware never sends `0x0043`, so each
 * time curve is released when its hold runs out.
 *
 * Curves read by command (`command`) are force against time too; the
 * command reader only runs while neither notification channel is sending.
 */

export type ForceCurveAxis = 'distance' | 'time';
export type ForceCurveSource = 'distance' | 'time' | 'command';

export interface ChosenForceCurve {
  readonly curve: readonly number[];
  readonly axis: ForceCurveAxis;
  readonly source: ForceCurveSource;
}

/** How long a time curve waits for the same stroke's distance curve, ms. */
export const TIME_CURVE_HOLD_MS = 400;

type Timer = ReturnType<typeof setTimeout>;

export interface ForceCurveChannelClock {
  schedule(fn: () => void, ms: number): Timer;
  cancel(timer: Timer): void;
}

const realClock: ForceCurveChannelClock = {
  schedule: (fn, ms) => setTimeout(fn, ms),
  cancel: (timer) => clearTimeout(timer),
};

export class ForceCurveChannels {
  private distanceSeen = false;
  private notificationSeen = false;
  private pending: readonly number[] | null = null;
  private timer: Timer | null = null;

  private readonly emit: (curve: ChosenForceCurve) => void;
  private readonly clock: ForceCurveChannelClock;

  constructor(emit: (curve: ChosenForceCurve) => void, clock: ForceCurveChannelClock = realClock) {
    this.emit = emit;
    this.clock = clock;
  }

  /** True once either notification channel has delivered a curve. */
  get receivingNotifications(): boolean {
    return this.notificationSeen;
  }

  /** The axis curves arrive on now: distance once `0x0043` has been seen. */
  get axis(): ForceCurveAxis {
    return this.distanceSeen ? 'distance' : 'time';
  }

  time(curve: readonly number[]): void {
    this.notificationSeen = true;
    if (this.distanceSeen) return;
    this.releasePending();
    this.pending = curve;
    this.timer = this.clock.schedule(() => this.releasePending(), TIME_CURVE_HOLD_MS);
  }

  distance(curve: readonly number[]): void {
    this.notificationSeen = true;
    this.distanceSeen = true;
    this.dropPending();
    this.emit({ curve, axis: 'distance', source: 'distance' });
  }

  command(curve: readonly number[]): void {
    if (this.notificationSeen) return;
    this.emit({ curve, axis: 'time', source: 'command' });
  }

  /** A new connection: forget which channels this PM5 sends. */
  reset(): void {
    this.dropPending();
    this.distanceSeen = false;
    this.notificationSeen = false;
  }

  private releasePending(): void {
    const curve = this.pending;
    this.dropPending();
    if (curve) this.emit({ curve, axis: 'time', source: 'time' });
  }

  private dropPending(): void {
    if (this.timer !== null) this.clock.cancel(this.timer);
    this.timer = null;
    this.pending = null;
  }
}
