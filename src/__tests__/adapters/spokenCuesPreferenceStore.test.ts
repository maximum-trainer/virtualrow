import { beforeEach, describe, expect, it } from 'vitest';
import {
  SPOKEN_CUES_ENABLED_KEY,
  SPOKEN_CUES_VOICE_KEY,
  SpokenCuesPreferenceStore,
} from '../../lib/adapters/spokenCuesPreferenceStore';

describe('SpokenCuesPreferenceStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults off (FR4)', () => {
    const store = new SpokenCuesPreferenceStore();
    expect(store.isEnabled()).toBe(false);
  });

  it('round-trips the opt-in flag', () => {
    new SpokenCuesPreferenceStore().setEnabled(true);
    expect(localStorage.getItem(SPOKEN_CUES_ENABLED_KEY)).toBe('true');
    expect(new SpokenCuesPreferenceStore().isEnabled()).toBe(true);
  });

  it('round-trips the voice URI, and clears on null', () => {
    const store = new SpokenCuesPreferenceStore();
    store.setVoiceUri('samantha-en-GB');
    expect(localStorage.getItem(SPOKEN_CUES_VOICE_KEY)).toBe('samantha-en-GB');
    expect(new SpokenCuesPreferenceStore().getVoiceUri()).toBe('samantha-en-GB');
    store.setVoiceUri(null);
    expect(localStorage.getItem(SPOKEN_CUES_VOICE_KEY)).toBeNull();
  });

  it('notifies subscribers on toggle and voice change', () => {
    const store = new SpokenCuesPreferenceStore();
    const seenBool: boolean[] = [];
    const seenVoice: (string | null)[] = [];
    store.subscribe((v) => seenBool.push(v));
    store.subscribeVoice((v) => seenVoice.push(v));
    store.setEnabled(true);
    store.setVoiceUri('fred-en-US');
    expect(seenBool).toEqual([true]);
    expect(seenVoice).toEqual(['fred-en-US']);
  });
});
