// #1138 — Web Speech adapter.
//
// Wraps `speechSynthesis` with a port a test can swap out. Silent in SSR
// (no `window`) and silent on a browser without Web Speech, as the audio
// service is on a browser without Web Audio — a row in silence, not a row
// that fails.

export interface VoiceOption {
  readonly uri: string;
  readonly name: string;
  readonly lang: string;
  readonly isDefault: boolean;
}

export interface SpeechSynth {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
  onvoiceschanged: ((this: SpeechSynthesis, ev: Event) => unknown) | null;
}

/** Default: the real browser one, or `null` without it. */
const defaultSynth = (): SpeechSynth | null => {
  if (typeof globalThis === 'undefined') return null;
  const s = (globalThis as unknown as { speechSynthesis?: SpeechSynth }).speechSynthesis;
  return s ?? null;
};

const defaultUtterance = (text: string): SpeechSynthesisUtterance => {
  const Ctor = (globalThis as unknown as {
    SpeechSynthesisUtterance?: new (t: string) => SpeechSynthesisUtterance;
  }).SpeechSynthesisUtterance;
  if (!Ctor) throw new Error('No SpeechSynthesisUtterance');
  return new Ctor(text);
};

export class SpokenCuesService {
  private readonly getSynth: () => SpeechSynth | null;
  private readonly makeUtterance: (text: string) => SpeechSynthesisUtterance;
  private voiceUri: string | null = null;

  constructor(
    getSynth: () => SpeechSynth | null = defaultSynth,
    makeUtterance: (text: string) => SpeechSynthesisUtterance = defaultUtterance,
  ) {
    this.getSynth = getSynth;
    this.makeUtterance = makeUtterance;
  }

  isAvailable(): boolean {
    return this.getSynth() !== null;
  }

  setVoice(uri: string | null): void {
    this.voiceUri = uri;
  }

  getVoiceUri(): string | null {
    return this.voiceUri;
  }

  listVoices(): VoiceOption[] {
    const synth = this.getSynth();
    if (!synth) return [];
    try {
      return synth.getVoices().map((v) => ({
        uri: v.voiceURI,
        name: v.name,
        lang: v.lang,
        isDefault: v.default,
      }));
    } catch (err) {
      console.warn('[SpokenCuesService] listVoices failed:', err);
      return [];
    }
  }

  /** Fire and forget: a synthesis that cannot run is a cue we miss, not an error. */
  speak(text: string): void {
    if (!text) return;
    const synth = this.getSynth();
    if (!synth) return;
    try {
      const utterance = this.makeUtterance(text);
      if (this.voiceUri) {
        const match = synth.getVoices().find((v) => v.voiceURI === this.voiceUri);
        if (match) utterance.voice = match;
      }
      synth.speak(utterance);
    } catch (err) {
      console.warn('[SpokenCuesService] speak failed:', err);
    }
  }

  cancel(): void {
    const synth = this.getSynth();
    if (!synth) return;
    try {
      synth.cancel();
    } catch (err) {
      console.warn('[SpokenCuesService] cancel failed:', err);
    }
  }
}

export const spokenCuesService = new SpokenCuesService();
