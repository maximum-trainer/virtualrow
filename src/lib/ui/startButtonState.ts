/**
 * What the Row screen's start button says. #1627 FR2: it is always pressable;
 * when a device the athlete uses is missing, pressing it opens the devices
 * pop-up (see `startDecision` in `domain/devicePreferences`) rather than the
 * button greying out. Heart rate stays optional (#1509): the pop-up says so
 * with {@link NO_HR_NOTE} and offers "Row without HR".
 */
export const NO_HR_NOTE = 'No heart-rate monitor: this row is recorded without heart rate.';

export interface StartButtonInput {
  /** #1510 UX-02 — entered in an open or racing race. */
  readonly inRace?: boolean | undefined;
}

export interface StartButtonState {
  readonly label: string;
}

export function startButtonState({ inRace = false }: StartButtonInput = {}): StartButtonState {
  return { label: inRace ? '▶ Go to the start line' : '▶ Start Workout' };
}

/** #1522 (UX-14) FR1/FR2 — one word for a device, so a badge and its line agree. */
export interface DeviceStatus {
  readonly label: 'Connected' | 'Simulated' | 'Not connected';
  readonly tone: 'connected' | 'disconnected';
}

export function deviceStatus({ connected, simulated }: { connected: boolean; simulated: boolean }): DeviceStatus {
  if (simulated) return { label: 'Simulated', tone: 'connected' };
  return connected ? { label: 'Connected', tone: 'connected' } : { label: 'Not connected', tone: 'disconnected' };
}

/** #1574 FR5 — what a guest is told before Start: the row is kept only as a download. */
export const GUEST_START_NOTE = "This row won't be saved. Download the FIT file before you leave.";

export function guestStartNote(isGuest: boolean): string | null {
  return isGuest ? GUEST_START_NOTE : null;
}
