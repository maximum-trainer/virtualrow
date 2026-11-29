/**
 * #748 FR3 / NFR2 — whether this user has opted into turn-around rows:
 * continued rowing past the finish arcs the boat through a turning basin
 * and down the route in reverse. Mirrors `CameraViewStore`'s localStorage
 * pattern so a preference set once on a device survives reload.
 *
 * Default off — the engine keeps today's one-way flow unless the user
 * toggles it on from the HUD.
 */

export const TURN_AROUND_STORAGE_KEY = 'virtualrow:turn-around';

const readStored = (): boolean => {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(TURN_AROUND_STORAGE_KEY) === 'on';
  } catch {
    // Private windows / blocked site data both throw here; the opt-in is
    // not worth failing a row over.
    return false;
  }
};

const writeStored = (enabled: boolean): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    if (enabled) localStorage.setItem(TURN_AROUND_STORAGE_KEY, 'on');
    else localStorage.removeItem(TURN_AROUND_STORAGE_KEY);
  } catch {
    // Remembering is a convenience; not remembering is not a failure.
  }
};

export class TurnAroundStore {
  #enabled = $state<boolean>(readStored());

  get enabled(): boolean {
    return this.#enabled;
  }

  set(next: boolean): void {
    this.#enabled = !!next;
    writeStored(this.#enabled);
  }

  toggle(): void {
    this.set(!this.#enabled);
  }
}
