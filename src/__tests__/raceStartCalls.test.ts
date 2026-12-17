// #1411 (RR-14) FR1, FR4 — the row screen's ready signal and spoken start call.
import { describe, expect, it } from 'vitest';
import { crewReady, demoHeldForRace, startCallStage, startCallWords } from '../lib/ui/raceStartCalls';

describe('#1411 crewReady (FR1)', () => {
  it('needs the monitor and the start area loaded', () => {
    expect(crewReady({ monitorConnected: true, startAreaLoaded: true, rendererUnavailable: false })).toBe(true);
    expect(crewReady({ monitorConnected: false, startAreaLoaded: true, rendererUnavailable: false })).toBe(false);
    expect(crewReady({ monitorConnected: true, startAreaLoaded: false, rendererUnavailable: false })).toBe(false);
  });

  it('a device with no 3D view has nothing to load', () => {
    expect(crewReady({ monitorConnected: true, startAreaLoaded: false, rendererUnavailable: true })).toBe(true);
  });
});

describe('#1411 the spoken start call (FR4)', () => {
  it('says "Go to the start", "Attention", then "Go", once each', () => {
    const stages = [startCallStage(false, 'waiting'), startCallStage(true, 'waiting'), startCallStage(true, 'waiting'), startCallStage(true, 'attention'), startCallStage(true, 'go'), startCallStage(true, 'go')];
    const said = stages.slice(1).map((s, i) => startCallWords(stages[i]!, s));
    expect(said).toEqual(['Go to the start', null, 'Attention', 'Go', null]);
  });

  it('does not shout "Go" at a crew that joins the race already under way', () => {
    expect(startCallWords('none', 'go')).toBeNull();
    expect(startCallWords('to-start', 'none')).toBeNull();
  });
});

describe('#1411 FR5 the demo rower sits still until "Go"', () => {
  it('holds while linked to a race and before my "Go", and after a recall', () => {
    expect(demoHeldForRace({ linked: true, done: false, phase: 'waiting' })).toBe(true);
    expect(demoHeldForRace({ linked: true, done: false, phase: 'attention' })).toBe(true);
    expect(demoHeldForRace({ linked: true, done: false, phase: 'go' })).toBe(false);
  });

  it('never holds a solo row, or a crew that is done', () => {
    expect(demoHeldForRace({ linked: false, done: false, phase: 'waiting' })).toBe(false);
    expect(demoHeldForRace({ linked: true, done: true, phase: 'waiting' })).toBe(false);
  });
});
