/** #1109 D5 (capture on by default) and D3 (accordion remembers its state). */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  BooleanPreferenceStore,
  FORCE_ANALYSIS_OPEN_DEFAULT,
  FORCE_CURVE_CAPTURE_DEFAULT,
  forceAnalysisOpenStore,
  forceCurveCapturePreferenceStore,
} from '../lib/adapters/forceCurveCapturePreferenceStore';

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('force-curve preferences (#1109)', () => {
  it('records curves by default (D5) and keeps the summary section collapsed (D3)', () => {
    expect(FORCE_CURVE_CAPTURE_DEFAULT).toBe(true);
    expect(forceCurveCapturePreferenceStore.get()).toBe(true);
    expect(FORCE_ANALYSIS_OPEN_DEFAULT).toBe(false);
    expect(forceAnalysisOpenStore.get()).toBe(false);
  });

  it('persists a change and tells subscribers', () => {
    const seen: boolean[] = [];
    const off = forceCurveCapturePreferenceStore.subscribe((v) => seen.push(v));
    forceCurveCapturePreferenceStore.set(false);
    expect(forceCurveCapturePreferenceStore.get()).toBe(false);
    off();
    forceCurveCapturePreferenceStore.set(true);
    expect(seen).toEqual([false]);
    forceAnalysisOpenStore.set(true);
    expect(localStorage.getItem('virtualrow:forceAnalysisOpen')).toBe('true');
  });

  it('falls back to the default when storage throws', () => {
    const store = new BooleanPreferenceStore('k', true, 'T');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(store.get()).toBe(true);
    expect(warn).toHaveBeenCalled();
  });
});
