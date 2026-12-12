import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ForceCurveChannels,
  TIME_CURVE_HOLD_MS,
  type ChosenForceCurve,
} from '../../lib/adapters/forceCurveChannels';

afterEach(() => {
  vi.useRealTimers();
});

const setup = () => {
  vi.useFakeTimers();
  const out: ChosenForceCurve[] = [];
  const channels = new ForceCurveChannels((c) => out.push(c));
  return { channels, out };
};

describe('force channel choice (#1109 D1: distance, then time, then command)', () => {
  it('older firmware: a time curve is released when its hold runs out', () => {
    const { channels, out } = setup();
    channels.time([1, 2, 3]);
    expect(out).toHaveLength(0);
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(out).toEqual([{ curve: [1, 2, 3], axis: 'time', source: 'time' }]);
    expect(channels.axis).toBe('time');
  });

  it('a distance curve inside the hold replaces the same stroke time curve', () => {
    const { channels, out } = setup();
    channels.time([1, 1, 2, 2]);
    vi.advanceTimersByTime(50);
    channels.distance([1, 2]);
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS * 2);
    expect(out).toEqual([{ curve: [1, 2], axis: 'distance', source: 'distance' }]);
    expect(channels.axis).toBe('distance');
  });

  it('once distance curves arrive, time curves are dropped', () => {
    const { channels, out } = setup();
    channels.distance([5]);
    channels.time([9, 9]);
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(out.map((c) => c.source)).toEqual(['distance']);
  });

  it('a second time curve releases the first rather than losing it', () => {
    const { channels, out } = setup();
    channels.time([1]);
    channels.time([2]);
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(out.map((c) => c.curve)).toEqual([[1], [2]]);
  });

  it('command curves count only while no notification channel sends', () => {
    const { channels, out } = setup();
    channels.command([4, 5]);
    expect(out).toEqual([{ curve: [4, 5], axis: 'time', source: 'command' }]);
    channels.time([1]);
    channels.command([6]);
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(out.map((c) => c.source)).toEqual(['command', 'time']);
    expect(channels.receivingNotifications).toBe(true);
  });

  it('reset forgets the channels and drops a held curve', () => {
    const { channels, out } = setup();
    channels.distance([1]);
    channels.time([2]);
    channels.reset();
    expect(channels.receivingNotifications).toBe(false);
    channels.time([3]);
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(out.map((c) => c.curve)).toEqual([[1], [3]]);
  });
});
