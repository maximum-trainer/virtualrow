import { describe, expect, it, vi } from 'vitest';
import { SpokenCuesService, type SpeechSynth } from '../../lib/adapters/spokenCuesService';

const stubUtterance = (text: string) => ({ text, voice: null }) as unknown as SpeechSynthesisUtterance;

const makeSynth = () => {
  const spoken: SpeechSynthesisUtterance[] = [];
  const synth: SpeechSynth = {
    speak: (u) => {
      spoken.push(u);
    },
    cancel: vi.fn(),
    getVoices: () => [],
    onvoiceschanged: null,
  };
  return { synth, spoken };
};

describe('SpokenCuesService', () => {
  it('reports unavailable when no speechSynthesis', () => {
    const svc = new SpokenCuesService(() => null, stubUtterance);
    expect(svc.isAvailable()).toBe(false);
    svc.speak('hello'); // no throw
  });

  it('speaks utterances matching the issue example', () => {
    const { synth, spoken } = makeSynth();
    const svc = new SpokenCuesService(() => synth, stubUtterance);
    svc.speak('five hundred, one fifty-eight');
    expect(spoken).toHaveLength(1);
    expect((spoken[0] as unknown as { text: string }).text).toContain('one fifty-eight');
  });

  it('ignores empty text', () => {
    const { synth, spoken } = makeSynth();
    const svc = new SpokenCuesService(() => synth, stubUtterance);
    svc.speak('');
    expect(spoken).toHaveLength(0);
  });

  it('survives a throwing synth', () => {
    const synth: SpeechSynth = {
      speak: () => {
        throw new Error('nope');
      },
      cancel: vi.fn(),
      getVoices: () => [],
      onvoiceschanged: null,
    };
    const svc = new SpokenCuesService(() => synth, stubUtterance);
    expect(() => svc.speak('hi')).not.toThrow();
  });
});
