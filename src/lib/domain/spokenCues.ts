// #1138 — Pure spoken-cue controller.
//
// The controller is a function of the rower's state: fed the previous state
// and the next one it returns the utterances that should be spoken, and the
// state to keep. No speech API, no timers, no DOM — those live in the
// adapter. A test drives this directly.

export interface SpokenCueState {
  /** The index of the last 500 m marker that was announced (`1 → 500 m`). */
  readonly lastSplitMarker: number;
  /** When the last compliance prompt went out, as `inputs.nowMs`; null if never. */
  readonly lastComplianceMs: number | null;
  /** `true` once the start call has gone out. */
  readonly startedCall: boolean;
  /** Last interval state we saw, so transitions emit cues. */
  readonly intervalIndex: number | null;
  readonly intervalWarned: boolean;
  readonly inRest: boolean;
  /** `true` once "Workout complete" has gone out. */
  readonly completeCalled: boolean;
}

export const initialSpokenCueState = (): SpokenCueState => ({
  lastSplitMarker: 0,
  lastComplianceMs: null,
  startedCall: false,
  intervalIndex: null,
  intervalWarned: false,
  inRest: false,
  completeCalled: false,
});

/** Inputs sampled from the ride's store on each tick. */
export interface SpokenCueInputs {
  /** `Date.now()`-style millisecond clock. Monotonic across one row. */
  readonly nowMs: number;
  /** Cumulative row distance, in metres. */
  readonly distanceMetres: number;
  /** Instantaneous split, seconds per 500 m. `null` before the first stroke. */
  readonly splitSecondsPer500: number | null;
  /** Compliance prompt the workout wants, or `null` if none. */
  readonly compliancePrompt: 'rate up' | 'rate down' | 'ease off' | 'push on' | null;
  /** The start-sequence phase. "countdown" or "go" fire the attention call. */
  readonly startPhase: 'idle' | 'countdown' | 'go' | 'rowing';
  /**
   * Interval state. `index` cycles through workout intervals; when it changes
   * we announce the start or end. `secondsToBoundary` triggers the ten-second
   * warning when it first goes below 11 s.
   */
  readonly interval: {
    readonly index: number;
    readonly inRest: boolean;
    readonly secondsToBoundary: number | null;
    /**
     * What to call the segment when it starts ("Warm up", "Interval 2",
     * "Rest"). Without one the controller falls back to "Interval N" / "Rest"
     * from the raw index.
     */
    readonly name?: string;
    /** `true` once the last segment has ended: "Workout complete", once. */
    readonly complete?: boolean;
  } | null;
}

export interface SpokenCueStep {
  readonly state: SpokenCueState;
  readonly utterances: readonly string[];
}

/** 20 s between compliance prompts, as FR1 says. */
export const COMPLIANCE_COOLDOWN_MS = 20_000;

/** Ten-second interval warning. */
export const INTERVAL_WARNING_SECONDS = 10;

/** 500 m spoken as "five hundred". Supports 0 ≤ marker ≤ 50_000 (≥ 20 km row). */
export const spokenDistance = (metres: number): string => {
  if (!Number.isFinite(metres) || metres < 0) return '';
  const rounded = Math.round(metres);
  if (rounded === 0) return 'zero';
  if (rounded >= 1000) {
    const thousands = Math.floor(rounded / 1000);
    const rest = rounded - thousands * 1000;
    const head = thousands === 1 ? 'one thousand' : `${spokenCardinal(thousands)} thousand`;
    if (rest === 0) return head;
    return `${head} ${spokenCardinal(rest)}`;
  }
  return spokenCardinal(rounded);
};

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
] as const;
const TENS = [
  '', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
] as const;

const spokenCardinal = (n: number): string => {
  if (n < 0 || !Number.isInteger(n)) return '';
  if (n < 20) return ONES[n]!;
  if (n < 100) {
    const t = Math.floor(n / 10);
    const o = n % 10;
    return o === 0 ? TENS[t]! : `${TENS[t]}-${ONES[o]}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const rest = n % 100;
    const head = `${ONES[h]} hundred`;
    return rest === 0 ? head : `${head} ${spokenCardinal(rest)}`;
  }
  return '';
};

/**
 * Split spoken as "one fifty-eight" for 118 s. Below 60 s it reads as the
 * raw seconds ("fifty-two"). Above 10 min we drop back to minutes-colon-seconds.
 */
export const spokenSplit = (splitSeconds: number | null): string => {
  if (splitSeconds == null || !Number.isFinite(splitSeconds) || splitSeconds <= 0) return '';
  const rounded = Math.round(splitSeconds);
  if (rounded < 60) return spokenCardinal(rounded);
  if (rounded >= 600) return `${Math.floor(rounded / 60)} minutes ${rounded % 60}`;
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  const minuteWord = minutes === 1 ? 'one' : ONES[minutes]!;
  if (seconds === 0) return `${minuteWord} flat`;
  return `${minuteWord} ${spokenCardinal(seconds)}`;
};

const COMPLIANCE_WORDS: Record<NonNullable<SpokenCueInputs['compliancePrompt']>, string> = {
  'rate up': 'rate up two',
  'rate down': 'rate down two',
  'ease off': 'ease off',
  'push on': 'push on',
};

/**
 * The next step. Returns the new state and whatever should be spoken this
 * tick, in order. An empty utterances array means silence.
 */
export const stepSpokenCues = (
  prev: SpokenCueState,
  inputs: SpokenCueInputs,
): SpokenCueStep => {
  const utterances: string[] = [];
  // A new row on the same screen: the start sequence went back to idle with
  // the distance back at zero after a start call, or the distance fell back
  // below a marker we announced. Start from scratch so its markers and its
  // start call are spoken again. (Idle with metres on the clock is a pause,
  // not a new row: it must not re-announce every marker already passed.)
  const newRow =
    (prev.startedCall && inputs.startPhase === 'idle' && inputs.distanceMetres < 1) ||
    inputs.distanceMetres < prev.lastSplitMarker * 500;
  let state = newRow ? initialSpokenCueState() : prev;

  // Start call: "Attention… Go" fires when we enter the countdown or go
  // phase for the first time.
  if (!state.startedCall && (inputs.startPhase === 'countdown' || inputs.startPhase === 'go')) {
    utterances.push('Attention… Go');
    state = { ...state, startedCall: true };
  }

  // 500 m markers. We announce whichever markers the rower has newly crossed
  // since the last tick: a tab switch or a long frame can span more than one.
  const nextMarker = Math.floor(inputs.distanceMetres / 500);
  if (nextMarker > state.lastSplitMarker && inputs.distanceMetres >= 500) {
    for (let marker = state.lastSplitMarker + 1; marker <= nextMarker; marker++) {
      const metres = marker * 500;
      const splitWords = spokenSplit(inputs.splitSecondsPer500);
      utterances.push(
        splitWords ? `${spokenDistance(metres)}, ${splitWords}` : spokenDistance(metres),
      );
    }
    state = { ...state, lastSplitMarker: nextMarker };
  }

  // Interval boundaries. index change = start / end announcement; a
  // boundary within INTERVAL_WARNING_SECONDS gets the ten-second warning
  // once.
  if (inputs.interval) {
    const { index, inRest, secondsToBoundary, name, complete } = inputs.interval;
    if (state.intervalIndex === null) {
      state = { ...state, intervalIndex: index, inRest, intervalWarned: false };
    } else if (index !== state.intervalIndex || inRest !== state.inRest) {
      utterances.push(name ?? (inRest ? 'Rest' : `Interval ${index + 1}`));
      state = { ...state, intervalIndex: index, inRest, intervalWarned: false };
    }
    if (
      !state.intervalWarned &&
      secondsToBoundary !== null &&
      Number.isFinite(secondsToBoundary) &&
      secondsToBoundary > 0 &&
      secondsToBoundary <= INTERVAL_WARNING_SECONDS
    ) {
      utterances.push('ten seconds');
      state = { ...state, intervalWarned: true };
    }
    if (complete === true && !state.completeCalled) {
      utterances.push('Workout complete');
      state = { ...state, completeCalled: true };
    }
  }

  // Compliance prompts, at most once per cooldown.
  if (inputs.compliancePrompt) {
    const cooled =
      state.lastComplianceMs === null ||
      inputs.nowMs - state.lastComplianceMs >= COMPLIANCE_COOLDOWN_MS;
    if (cooled) {
      utterances.push(COMPLIANCE_WORDS[inputs.compliancePrompt]);
      state = { ...state, lastComplianceMs: inputs.nowMs };
    }
  }

  return { state, utterances };
};
