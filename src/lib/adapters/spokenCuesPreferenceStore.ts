// #1138 — Opt-in spoken-cue preference, mirroring c2PushPreferenceStore.
//
// Default off: a rower who has not opted in must not have the browser speak
// over them. A failed read or write falls back to the in-memory default and
// warns, as the other preference stores do.

export const SPOKEN_CUES_ENABLED_KEY = 'virtualrow:spokenCuesEnabled';
export const SPOKEN_CUES_VOICE_KEY = 'virtualrow:spokenCuesVoiceUri';

export const SPOKEN_CUES_ENABLED_DEFAULT = false;

type Listener = (next: boolean) => void;
type VoiceListener = (next: string | null) => void;

function readRaw(): boolean | null {
  try {
    const raw = localStorage.getItem(SPOKEN_CUES_ENABLED_KEY);
    if (raw === null) return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch (err) {
    console.warn('[SpokenCuesPreferenceStore] Failed to read preference:', err);
    return null;
  }
}

function writeRaw(value: boolean): void {
  try {
    localStorage.setItem(SPOKEN_CUES_ENABLED_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[SpokenCuesPreferenceStore] Failed to save preference:', err);
  }
}

function readVoiceRaw(): string | null {
  try {
    return localStorage.getItem(SPOKEN_CUES_VOICE_KEY);
  } catch (err) {
    console.warn('[SpokenCuesPreferenceStore] Failed to read voice:', err);
    return null;
  }
}

function writeVoiceRaw(value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(SPOKEN_CUES_VOICE_KEY);
    else localStorage.setItem(SPOKEN_CUES_VOICE_KEY, value);
  } catch (err) {
    console.warn('[SpokenCuesPreferenceStore] Failed to save voice:', err);
  }
}

export class SpokenCuesPreferenceStore {
  private listeners = new Set<Listener>();
  private voiceListeners = new Set<VoiceListener>();

  isEnabled(): boolean {
    const stored = readRaw();
    return stored ?? SPOKEN_CUES_ENABLED_DEFAULT;
  }

  setEnabled(value: boolean): void {
    writeRaw(value);
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[SpokenCuesPreferenceStore] Listener threw:', err);
      }
    }
  }

  getVoiceUri(): string | null {
    return readVoiceRaw();
  }

  setVoiceUri(value: string | null): void {
    writeVoiceRaw(value);
    for (const listener of this.voiceListeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[SpokenCuesPreferenceStore] Voice listener threw:', err);
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeVoice(listener: VoiceListener): () => void {
    this.voiceListeners.add(listener);
    return () => {
      this.voiceListeners.delete(listener);
    };
  }
}

export const spokenCuesPreferenceStore = new SpokenCuesPreferenceStore();
