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
}

export interface StartButtonState {
  readonly label: string;
  readonly disabled: boolean;
  /** One line under the heart-rate card, or null when nothing needs saying. */
  readonly hrNote: string | null;
}

export function startButtonState({ rowerConnected, hrConnected, rowerLabel }: StartButtonInput): StartButtonState {
  return {
    label: rowerConnected ? '▶ Start Workout' : `⚠ Connect ${rowerLabel} First`,
    disabled: !rowerConnected,
    hrNote: hrConnected ? null : NO_HR_NOTE,
  };
}
