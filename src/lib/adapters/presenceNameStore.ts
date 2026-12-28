/**
 * #1419 (RR-21) FR1 — the name a rower shows to others on a free row:
 * a typed handle (the default, the maintainer 12-15), their profile's first name and
 * initial, or Guest. Kept in localStorage beside the opt-in; a storage
 * failure falls back to the default rather than breaking the page.
 */
import {
  DEFAULT_PRESENCE_NAME_CHOICE,
  PRESENCE_NAME_MODES,
  type PresenceNameChoice,
} from '../domain/presenceName';

export const PRESENCE_NAME_KEY = 'virtualrow:presence-name';

type Listener = (next: PresenceNameChoice) => void;

/** Read a stored choice; anything malformed is the default. */
export const parsePresenceNameChoice = (raw: string | null): PresenceNameChoice => {
  if (raw === null) return DEFAULT_PRESENCE_NAME_CHOICE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_PRESENCE_NAME_CHOICE;
  }
  if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PRESENCE_NAME_CHOICE;
  const v: Readonly<Record<string, unknown>> = { ...parsed };
  const mode = PRESENCE_NAME_MODES.find((m) => m === v['mode']);
  const handle = typeof v['handle'] === 'string' ? v['handle'].slice(0, 40) : '';
  return mode === undefined ? DEFAULT_PRESENCE_NAME_CHOICE : { mode, handle };
};

export class PresenceNameStore {
  readonly #listeners = new Set<Listener>();
  readonly #storage: Pick<Storage, 'getItem' | 'setItem'> | null;

  constructor(storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage) {
    this.#storage = storage;
  }

  get(): PresenceNameChoice {
    try {
      return parsePresenceNameChoice(this.#storage?.getItem(PRESENCE_NAME_KEY) ?? null);
    } catch {
      return DEFAULT_PRESENCE_NAME_CHOICE;
    }
  }

  set(choice: PresenceNameChoice): void {
    try {
      this.#storage?.setItem(PRESENCE_NAME_KEY, JSON.stringify(choice));
    } catch (err) {
      console.warn('[PresenceNameStore] Failed to save the name:', err);
    }
    for (const l of this.#listeners) l(choice);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

export const presenceNameStore = new PresenceNameStore();
