/**
 * #1521 (UX-13) — the race pages' plain rules: distance presets (FR3), the
 * Boat column and the rower's own name (FR4), the next step (FR7), Routes in
 * pick mode (FR2) and Share (FR6).
 */
import { describe, expect, it, vi } from 'vitest';
import { crewLabel, distancePresets, raceNextStep, routePickTarget, shareLink, showBoatColumn } from '../lib/ui/racePages';

describe('distancePresets (#1521 FR3)', () => {
  it('offers 500, 1,000, 2,000, 5,000 m and the whole course; longer than the route is disabled', () => {
    expect(distancePresets(1800)).toEqual([
      { label: '500 m', metres: 500, disabled: false },
      { label: '1,000 m', metres: 1000, disabled: false },
      { label: '2,000 m', metres: 2000, disabled: true },
      { label: '5,000 m', metres: 5000, disabled: true },
      { label: 'Whole course', metres: 1800, disabled: false },
    ]);
  });

  it('with no route length, every standard distance and no whole course', () => {
    const presets = distancePresets(null);
    expect(presets.every((p) => !p.disabled || p.label === 'Whole course')).toBe(true);
    expect(presets.find((p) => p.label === 'Whole course')).toEqual({ label: 'Whole course', metres: null, disabled: true });
  });
});

describe('showBoatColumn + crewLabel (#1521 FR4)', () => {
  it('shows Boat only when some crew has a boat class', () => {
    expect(showBoatColumn([{ boat: null }, { boat: null }])).toBe(false);
    expect(showBoatColumn([{ boat: null }, { boat: 'M1x B' }])).toBe(true);
  });

  it('names the rower once', () => {
    expect(crewLabel('You', true)).toBe('You');
    expect(crewLabel('you', true)).toBe('you');
    expect(crewLabel('Dan', true)).toBe('Dan (you)');
    expect(crewLabel('Ana', false)).toBe('Ana');
  });
});

describe('raceNextStep (#1521 FR7)', () => {
  const base = { state: 'open' as const, isHost: true, entered: true, myReady: false, crews: 1, canStart: false };

  it('the host with one crew: share the link', () => {
    expect(raceNextStep({ ...base, myReady: true })).toBe('Share the link');
  });

  it('an entered crew not ready yet: go to the start', () => {
    expect(raceNextStep({ ...base, crews: 3 })).toBe('Go to the start');
    expect(raceNextStep({ ...base, isHost: false, crews: 3 })).toBe('Go to the start');
  });

  it('the host with crews but fewer than two ready: start when two crews are ready', () => {
    expect(raceNextStep({ ...base, myReady: true, crews: 3 })).toBe('Start when two crews are ready');
    expect(raceNextStep({ ...base, entered: false, crews: 3 })).toBe('Start when two crews are ready');
  });

  it('a ready crew that is not the host: waiting for the host', () => {
    expect(raceNextStep({ ...base, isHost: false, myReady: true, crews: 3 })).toBe('Waiting for the host');
  });

  it('the host who can start: start the race', () => {
    expect(raceNextStep({ ...base, myReady: true, crews: 3, canStart: true })).toBe('Start the race');
  });

  it('a rower not in the race yet: join it; nothing once the race is under way', () => {
    expect(raceNextStep({ ...base, isHost: false, entered: false, crews: 3 })).toBe('Join the race');
    expect(raceNextStep({ ...base, state: 'racing' })).toBeNull();
  });
});

describe('routePickTarget (#1521 FR2)', () => {
  it('Routes in pick mode returns to the race form, or the event form', () => {
    expect(routePickTarget('race', '/virtualrow/app')).toBe('/virtualrow/app/race');
    expect(routePickTarget('event', '/virtualrow/app')).toBe('/virtualrow/app/race/event');
    expect(routePickTarget(null, '/virtualrow/app')).toBeNull();
    expect(routePickTarget('elsewhere', '/virtualrow/app')).toBeNull();
  });
});

describe('shareLink (#1521 FR6)', () => {
  it('uses the Web Share API where there is one', async () => {
    const share = vi.fn(() => Promise.resolve());
    const writeText = vi.fn(() => Promise.resolve());
    await expect(shareLink('https://x/race?id=1', { share, clipboard: { writeText } })).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({ url: 'https://x/race?id=1', title: 'Join my VirtualRow race' });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies the link where there is none, or when sharing fails', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    await expect(shareLink('u', { clipboard: { writeText } })).resolves.toBe('copied');
    const share = vi.fn(() => Promise.reject(new Error('no')));
    await expect(shareLink('u', { share, clipboard: { writeText } })).resolves.toBe('copied');
  });

  it('reports a dismissed share sheet as nothing done', async () => {
    const share = vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    const writeText = vi.fn(() => Promise.resolve());
    await expect(shareLink('u', { share, clipboard: { writeText } })).resolves.toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('fails cleanly with neither', async () => {
    await expect(shareLink('u', {})).resolves.toBe('failed');
  });
});
