import { describe, it, expect } from 'vitest';
import { eventStatusLine } from '../lib/ui/regattaEventStatus';
import type { RegattaEvent, EventRace } from '../lib/adapters/regattaEventClient';

// #1526 (UX-18) FR4 — the event page's status line for the rower.
const crew = (id: string, lane: number, place: number | null = null) => ({ id, name: id, lane, place, finishSeconds: place === null ? null : 400 + place, status: place === null ? null : 'finished' });
const race = (id: string, index: number, state: EventRace['state'], crews: EventRace['crews']): EventRace => ({ id, index, state, crews });
const ev = (over: Partial<RegattaEvent>): RegattaEvent => ({
  id: 'e', name: 'E', regattaName: 'E', hostId: 'h', routeId: 'r', routeName: 'R', distanceM: 2000, round: 'entries',
  entries: Array.from({ length: 7 }, (_, i) => ({ id: i === 0 ? 'me' : `c${i}`, name: 'x', seedSeconds: null })),
  rounds: [], you: 'me', public: true, entriesCloseAtMs: null, ...over,
});

describe('eventStatusLine', () => {
  it('Entries open: 7 of 24', () => expect(eventStatusLine(ev({}))).toEqual({ text: 'Entries open: 7 of 24', raceId: null }));

  it('Scenario: heats drawn and I am in Heat 2, lane 3 — says so and offers the race', () => {
    const heats = [race('h1', 0, 'open', [crew('a', 3)]), race('h2', 1, 'open', [crew('me', 3), crew('b', 4)])];
    expect(eventStatusLine(ev({ round: 'heat', rounds: [{ kind: 'heat', races: heats }] }))).toEqual({ text: 'You are in Heat 2, lane 3', raceId: 'h2' });
  });

  it('Waiting for the semi-final draw (four heats), or the final draw', () => {
    const four = [0, 1, 2, 3].map((i) => race(`h${i}`, i, 'finished', [crew(i === 0 ? 'me' : `x${i}`, 3, 1)]));
    expect(eventStatusLine(ev({ round: 'heat', rounds: [{ kind: 'heat', races: four }] }))!.text).toBe('Waiting for the semi-final draw');
    const two = four.slice(0, 2);
    expect(eventStatusLine(ev({ round: 'heat', rounds: [{ kind: 'heat', races: two }] }))!.text).toBe('Waiting for the final draw');
  });

  it('Final: you finished 2nd', () => {
    const final = [race('f', 0, 'finished', [crew('a', 3, 1), crew('me', 4, 2)])];
    expect(eventStatusLine(ev({ round: 'done', rounds: [{ kind: 'final', races: final }] }))!.text).toBe('Final: you finished 2nd');
  });

  it('out after the heats, and a spectator', () => {
    const heats = [race('h1', 0, 'finished', [crew('me', 3, 5)])];
    const final = [race('f', 0, 'open', [crew('a', 3)])];
    expect(eventStatusLine(ev({ round: 'final', rounds: [{ kind: 'heat', races: heats }, { kind: 'final', races: final }] }))!.text).toBe('Out after the heats');
    expect(eventStatusLine(ev({ you: 'nobody', round: 'final', rounds: [{ kind: 'final', races: final }] }))!.text).toBe('The final is on');
  });
});
