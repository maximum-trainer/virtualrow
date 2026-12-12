import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  COMPLIANCE_COOLDOWN_MS,
  INTERVAL_WARNING_SECONDS,
  initialSpokenCueState,
  spokenDistance,
  spokenSplit,
  stepSpokenCues,
  type SpokenCueInputs,
  type SpokenCueState,
} from '../../lib/domain/spokenCues';

const idle = (overrides: Partial<SpokenCueInputs> = {}): SpokenCueInputs => ({
  nowMs: 0,
  distanceMetres: 0,
  splitSecondsPer500: null,
  compliancePrompt: null,
  startPhase: 'idle',
  interval: null,
  ...overrides,
});

describe('spokenDistance', () => {
  it('names round hundreds up to 2 km', () => {
    expect(spokenDistance(500)).toBe('five hundred');
    expect(spokenDistance(1000)).toBe('one thousand');
    expect(spokenDistance(1500)).toBe('one thousand five hundred');
    expect(spokenDistance(2000)).toBe('two thousand');
  });
});

describe('spokenSplit', () => {
  it('speaks 118 s as "one fifty-eight" (the issue example)', () => {
    // The gherkin wants "one fifty-eight"; spoken synthesis will read
    // "one fifty eight" or "one fifty-eight" the same, so match the words.
    expect(spokenSplit(118.4)).toContain('one');
    expect(spokenSplit(118.4)).toContain('fifty');
    expect(spokenSplit(118.4)).toContain('eight');
  });
  it('speaks 60 s as "one flat"', () => {
    expect(spokenSplit(60)).toBe('one flat');
  });
  it('returns "" for null or non-positive', () => {
    expect(spokenSplit(null)).toBe('');
    expect(spokenSplit(0)).toBe('');
    expect(spokenSplit(-1)).toBe('');
  });
});

describe('stepSpokenCues', () => {
  it('fires the start call on entering countdown, and only once', () => {
    let state = initialSpokenCueState();
    const r1 = stepSpokenCues(state, idle({ startPhase: 'countdown' }));
    expect(r1.utterances).toEqual(['Attention… Go']);
    state = r1.state;
    const r2 = stepSpokenCues(state, idle({ startPhase: 'go' }));
    expect(r2.utterances).toEqual([]);
  });

  it('announces 500 m with the current split', () => {
    const step = stepSpokenCues(initialSpokenCueState(), idle({
      distanceMetres: 503,
      splitSecondsPer500: 118.4,
    }));
    expect(step.utterances).toHaveLength(1);
    expect(step.utterances[0]).toContain('five hundred');
    // The issue's acceptance text, verbatim.
    expect(step.utterances[0]).toContain('one fifty-eight');
  });

  it('hyphenates compound numbers, as written English does', () => {
    expect(spokenSplit(141)).toBe('two twenty-one');
    expect(spokenDistance(1750)).toBe('one thousand seven hundred fifty');
    expect(spokenSplit(93)).toBe('one thirty-three');
  });

  it('coalesces missed markers if a frame spans several', () => {
    const step = stepSpokenCues(initialSpokenCueState(), idle({
      distanceMetres: 1600,
      splitSecondsPer500: 120,
    }));
    expect(step.utterances).toHaveLength(3);
    expect(step.utterances[0]).toContain('five hundred');
    expect(step.utterances[1]).toContain('one thousand');
    expect(step.utterances[2]).toContain('one thousand five hundred');
  });

  it('never re-announces a marker already spoken', () => {
    let state: SpokenCueState = initialSpokenCueState();
    const r1 = stepSpokenCues(state, idle({ distanceMetres: 520, splitSecondsPer500: 118 }));
    state = r1.state;
    const r2 = stepSpokenCues(state, idle({ distanceMetres: 530, splitSecondsPer500: 118 }));
    expect(r2.utterances).toEqual([]);
  });

  it('warns ten seconds before an interval boundary, and only once per interval', () => {
    let state: SpokenCueState = { ...initialSpokenCueState(), intervalIndex: 0, inRest: false };
    const r1 = stepSpokenCues(state, idle({
      interval: { index: 0, inRest: false, secondsToBoundary: INTERVAL_WARNING_SECONDS - 1 },
    }));
    expect(r1.utterances).toEqual(['ten seconds']);
    state = r1.state;
    const r2 = stepSpokenCues(state, idle({
      interval: { index: 0, inRest: false, secondsToBoundary: 3 },
    }));
    expect(r2.utterances).toEqual([]);
  });

  it('announces the next interval and resets the warning flag', () => {
    const state: SpokenCueState = {
      ...initialSpokenCueState(),
      intervalIndex: 0,
      intervalWarned: true,
      inRest: false,
    };
    const step = stepSpokenCues(state, idle({
      interval: { index: 1, inRest: false, secondsToBoundary: 120 },
    }));
    expect(step.utterances).toEqual(['Interval 2']);
    expect(step.state.intervalWarned).toBe(false);
  });

  it('starts over for a second row on the same screen', () => {
    let state = stepSpokenCues(initialSpokenCueState(), idle({ startPhase: 'countdown' })).state;
    state = stepSpokenCues(state, idle({ startPhase: 'rowing', distanceMetres: 1010, splitSecondsPer500: 120 })).state;
    expect(state.lastSplitMarker).toBe(2);
    // The session resets: the start sequence is idle and the distance is 0.
    state = stepSpokenCues(state, idle({ startPhase: 'idle' })).state;
    expect(state).toEqual(initialSpokenCueState());
    const again = stepSpokenCues(state, idle({ startPhase: 'countdown' }));
    expect(again.utterances).toEqual(['Attention… Go']);
    const marker = stepSpokenCues(again.state, idle({ startPhase: 'rowing', distanceMetres: 501, splitSecondsPer500: 120 }));
    expect(marker.utterances).toEqual(['five hundred, two flat']);
  });

  it('does not start over on an idle phase with metres still on the clock', () => {
    let state = stepSpokenCues(initialSpokenCueState(), idle({ startPhase: 'countdown' })).state;
    state = stepSpokenCues(state, idle({ startPhase: 'rowing', distanceMetres: 1010, splitSecondsPer500: 120 })).state;
    const paused = stepSpokenCues(state, idle({ startPhase: 'idle', distanceMetres: 1010 }));
    expect(paused.utterances).toEqual([]);
    expect(paused.state.lastSplitMarker).toBe(2);
  });

  it('starts over when the distance falls back without a start sequence', () => {
    const rowed = stepSpokenCues(initialSpokenCueState(), idle({ distanceMetres: 1200, splitSecondsPer500: 120 }));
    const reset = stepSpokenCues(rowed.state, idle({ distanceMetres: 3 }));
    expect(reset.state.lastSplitMarker).toBe(0);
  });

  it('respects the compliance cooldown', () => {
    let state = initialSpokenCueState();
    const r1 = stepSpokenCues(state, idle({ nowMs: 1_000, compliancePrompt: 'rate up' }));
    expect(r1.utterances).toContain('rate up two');
    state = r1.state;
    // One second later — still cooling.
    const r2 = stepSpokenCues(state, idle({ nowMs: 2_000, compliancePrompt: 'rate up' }));
    expect(r2.utterances).toEqual([]);
    // After the cooldown, speak again.
    const r3 = stepSpokenCues(state, idle({
      nowMs: 1_000 + COMPLIANCE_COOLDOWN_MS,
      compliancePrompt: 'rate up',
    }));
    expect(r3.utterances).toContain('rate up two');
  });

  it('is monotone in the marker count (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 40 }),
        (a, b) => {
          const d1 = Math.min(a, b) * 100; // metres, 0..4000
          const d2 = Math.max(a, b) * 100;
          const first = stepSpokenCues(initialSpokenCueState(), idle({
            distanceMetres: d1,
            splitSecondsPer500: 120,
          }));
          const second = stepSpokenCues(first.state, idle({
            distanceMetres: d2,
            splitSecondsPer500: 120,
          }));
          expect(second.state.lastSplitMarker).toBeGreaterThanOrEqual(first.state.lastSplitMarker);
        },
      ),
      { numRuns: 80 },
    );
  });
});
