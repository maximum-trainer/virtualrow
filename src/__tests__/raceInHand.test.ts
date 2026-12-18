import { describe, it, expect } from 'vitest';
import { raceInHand, type RaceInHandInput } from '../lib/ui/raceInHand';

// #1510 UX-02 — the Row home screen shows a race the rower is entered in.
const base: RaceInHandInput = {
  race: { kind: 'regatta', distanceM: 500, routeName: 'Charles River' },
  state: 'open',
  entered: true,
  myCrewDone: false,
  started: false,
  countdownSeconds: null,
  onWater: false,
};

describe('raceInHand', () => {
  it('names format, distance and course, and waits for the host', () => {
    expect(raceInHand(base)).toEqual({
      title: 'Regatta · 500 m · Charles River',
      status: 'Waiting for the host',
      hint: null,
    });
  });

  it('counts down to the start once the host calls it, and urges the rower on (FR4)', () => {
    const b = raceInHand({ ...base, state: 'racing', started: true, countdownSeconds: 8 });
    expect(b?.status).toBe('Go to the start: 8 s');
    expect(b?.hint).toBe('Start your row now to make the start.');
  });

  it('says Racing once the countdown is over', () => {
    expect(raceInHand({ ...base, state: 'racing', started: true, countdownSeconds: null })?.status).toBe('Racing');
  });

  it('drops the hint while the rower is already on the water', () => {
    expect(raceInHand({ ...base, state: 'racing', started: true, countdownSeconds: 5, onWater: true })?.hint).toBeNull();
  });

  it('formats a head race and a time trial over kilometres', () => {
    expect(raceInHand({ ...base, race: { kind: 'head', distanceM: 2000, routeName: 'Thames' } })?.title).toBe('Head race · 2,000 m · Thames');
    expect(raceInHand({ ...base, race: { kind: 'trial', distanceM: 1000, routeName: 'Lake' } })?.title).toBe('Time trial · 1,000 m · Lake');
  });

  it.each([
    ['no race', { race: null }],
    ['not entered', { entered: false }],
    ['my crew done', { myCrewDone: true }],
    ['finished', { state: 'finished' as const }],
    ['abandoned', { state: 'abandoned' as const }],
  ])('is hidden when %s (FR5)', (_label, over) => {
    expect(raceInHand({ ...base, ...over })).toBeNull();
  });
});
