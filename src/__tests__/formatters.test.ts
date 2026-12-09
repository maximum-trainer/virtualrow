import { describe, it, expect } from 'vitest';
import {
  formatPace,
  formatPaceTenths,
  formatSplit,
  formatSplitTenths,
} from '../lib/utils/formatters';

/**
 * #1122 FR4 — the summary and history screens show tenths of a second on
 * pace, so what they report matches what the rower just finished reading on
 * the PM5 monitor. The HUD keeps {@link formatSplit}'s whole seconds.
 */

describe('formatSplit', () => {
  it('renders a pace as m:ss', () => {
    expect(formatSplit(120)).toBe('2:00');
    expect(formatSplit(125.4)).toBe('2:05');
  });

  it('is --:-- for no pace', () => {
    expect(formatSplit(null)).toBe('--:--');
    expect(formatSplit(0)).toBe('--:--');
  });
});

describe('formatSplitTenths (#1122)', () => {
  it('renders a pace as m:ss.d', () => {
    expect(formatSplitTenths(120)).toBe('2:00.0');
    expect(formatSplitTenths(125.4)).toBe('2:05.4');
    expect(formatSplitTenths(119.8)).toBe('1:59.8');
    // Rolls tenths across the second.
    expect(formatSplitTenths(59.95)).toBe('1:00.0');
  });

  it('is --:--.-' , () => {
    expect(formatSplitTenths(null)).toBe('--:--.-');
    expect(formatSplitTenths(0)).toBe('--:--.-');
  });
});

describe('formatPace + formatPaceTenths', () => {
  it('append the unit except on empty values', () => {
    expect(formatPace(120)).toBe('2:00/500m');
    expect(formatPaceTenths(120)).toBe('2:00.0/500m');
    expect(formatPace(null)).toBe('--:--');
    expect(formatPaceTenths(null)).toBe('--:--.-');
  });
});
