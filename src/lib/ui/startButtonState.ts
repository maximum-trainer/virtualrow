/**
 * #1509 UX-01 — what the Row screen's start button says and whether it can be
 * pressed. Only the rowing machine is required: a heart-rate monitor is
 * optional, and a row without one is recorded with its heart-rate fields empty.
 */
export const NO_HR_NOTE = 'No heart-rate monitor: this row is recorded without heart rate.';

export interface StartButtonInput {
  readonly rowerConnected: boolean;
  readonly hrConnected: boolean;
  readonly rowerLabel: string;
  /** #1510 UX-02 — entered in an open or racing race. */
  readonly inRace?: boolean | undefined;
}

export interface StartButtonState {
  readonly label: string;
  readonly disabled: boolean;
  /** One line under the heart-rate card, or null when nothing needs saying. */
  readonly hrNote: string | null;
}

export function startButtonState({ rowerConnected, hrConnected, rowerLabel, inRace = false }: StartButtonInput): StartButtonState {
  const ready = inRace ? '▶ Go to the start line' : '▶ Start Workout';
  return {
    label: rowerConnected ? ready : `⚠ Connect ${rowerLabel} First`,
    disabled: !rowerConnected,
    hrNote: hrConnected ? null : NO_HR_NOTE,
  };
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

/** #1522 (UX-14) FR3 — every step to a row at once, not one failed press at a time. */
export interface ChecklistLine {
  readonly step: number;
  readonly text: string;
  readonly done: boolean;
}

export function startChecklist({ rowerConnected, hrConnected }: { rowerConnected: boolean; hrConnected: boolean }): ChecklistLine[] {
  const state = (on: boolean) => (on ? 'connected' : 'not connected');
  return [
    { step: 1, text: `Rowing machine: ${state(rowerConnected)}`, done: rowerConnected },
    { step: 2, text: `Heart rate (optional): ${state(hrConnected)}`, done: hrConnected },
  ];
}

/** #1574 FR5 — what a guest is told before Start: the row is kept only as a download. */
export const GUEST_START_NOTE = "This row won't be saved. Download the FIT file before you leave.";

export function guestStartNote(isGuest: boolean): string | null {
  return isGuest ? GUEST_START_NOTE : null;
}
