/**
 * Which of the four camera views the rower is looking through, and remembering
 * it (#328). Svelte-runes port of the retired pre-#542 `useCameraView` hook.
 *
 * The key and the storage live together because they are one decision: a view
 * that cycles but is forgotten on reload is worse than no cycling at all, and
 * the cycle is the only way to reach the other views.
 */
import {
  CAMERA_VIEWS,
  DEFAULT_CAMERA_NUDGE,
  NUDGE_DISTANCE_STEP,
  NUDGE_ORBIT_STEP_DEG,
  clampNudge,
  isCameraView,
  isDefaultNudge,
  nextView,
  takesNudge,
  takesOrbit,
  type CameraNudge,
  type CameraView,
} from '../renderer/engine/camera';
export type { CameraView, CameraNudge };

export const CAMERA_VIEW_STORAGE_KEY = 'virtualrow:camera-view';
/** The key that cycles the view. Lower-cased, so shift does not matter. */
export const CAMERA_VIEW_KEY = 'v';
/** #1609 FR3 — the per-view nudges, next to the view. */
export const CAMERA_NUDGE_STORAGE_KEY = 'virtualrow:camera-nudge';
/** #1609 FR2 — orbit and distance keys. */
export const CAMERA_NUDGE_KEYS = { orbitLeft: '[', orbitRight: ']', further: '-', closer: '=' } as const;

type Nudges = Partial<Record<CameraView, CameraNudge>>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Parse the stored nudges; a view with junk falls back to its default. */
export const parseNudges = (raw: string | null): Nudges => {
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) return {};
  const out: Nudges = {};
  for (const view of CAMERA_VIEWS) {
    const entry = parsed[view];
    if (!isRecord(entry)) continue;
    const { distance, orbitDeg } = entry;
    if (typeof distance !== 'number' || typeof orbitDeg !== 'number') continue;
    const nudge = clampNudge(view, { distance, orbitDeg });
    if (!isDefaultNudge(nudge)) out[view] = nudge;
  }
  return out;
};

const readNudges = (): Nudges => {
  if (typeof localStorage === 'undefined') return {};
  try {
    return parseNudges(localStorage.getItem(CAMERA_NUDGE_STORAGE_KEY));
  } catch {
    return {};
  }
};

const writeNudges = (nudges: Nudges): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CAMERA_NUDGE_STORAGE_KEY, JSON.stringify(nudges));
  } catch {
    // As with the view: remembering is a convenience.
  }
};

const readStored = (): CameraView => {
  if (typeof localStorage === 'undefined') return 'chase';
  try {
    const stored = localStorage.getItem(CAMERA_VIEW_STORAGE_KEY);
    return isCameraView(stored) ? stored : 'chase';
  } catch {
    // Private windows and blocked site data both throw here rather than
    // returning null, and a camera is not worth failing a row over.
    return 'chase';
  }
};

const writeStored = (view: CameraView): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CAMERA_VIEW_STORAGE_KEY, view);
  } catch {
    // Remembering is a convenience; not remembering is not a failure.
  }
};

const isTypingTarget = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

export class CameraViewStore {
  #view = $state<CameraView>(readStored());
  #nudges = $state<Nudges>(readNudges());

  get view(): CameraView {
    return this.#view;
  }

  /** #1609 — the current view's nudge (the default when it has none). */
  get nudge(): CameraNudge {
    return this.#nudges[this.#view] ?? DEFAULT_CAMERA_NUDGE;
  }

  /** #1609 FR5 — what the current view can be nudged by. */
  get canNudge(): boolean {
    return takesNudge(this.#view);
  }
  get canOrbit(): boolean {
    return takesOrbit(this.#view);
  }

  /** #1609 — step the current view's nudge; `distance` and `orbit` count steps. */
  nudgeBy = (steps: { distance?: number; orbit?: number }): void => {
    const view = this.#view;
    const current = this.nudge;
    const next = clampNudge(view, {
      distance: current.distance + (steps.distance ?? 0) * NUDGE_DISTANCE_STEP,
      orbitDeg: current.orbitDeg + (steps.orbit ?? 0) * NUDGE_ORBIT_STEP_DEG,
    });
    this.#store(view, next);
  };

  closer = (): void => this.nudgeBy({ distance: -1 });
  further = (): void => this.nudgeBy({ distance: 1 });
  orbitLeft = (): void => this.nudgeBy({ orbit: 1 });
  orbitRight = (): void => this.nudgeBy({ orbit: -1 });

  /** #1609 FR2 — back to the view's default framing. */
  resetNudge = (): void => this.#store(this.#view, DEFAULT_CAMERA_NUDGE);

  #store(view: CameraView, nudge: CameraNudge): void {
    const next: Nudges = { ...this.#nudges };
    if (isDefaultNudge(nudge)) delete next[view];
    else next[view] = nudge;
    this.#nudges = next;
    writeNudges(next);
  }

  /** Move to the next view and remember it. */
  cycle = (): void => {
    const next = nextView(this.#view);
    this.#view = next;
    writeStored(next);
  };

  /** Set the view directly (test seam; the HUD button cycles, #815). Unknown values no-op. */
  set(next: CameraView): void {
    if (!isCameraView(next)) return;
    this.#view = next;
    writeStored(next);
  }

  /**
   * Listen for the `V` key on `window` and cycle. Returns a teardown; call
   * from an `$effect` on the ride page so the listener leaves with the page.
   */
  bindKeyboard(): () => void {
    if (typeof window === 'undefined') return () => {};
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== CAMERA_VIEW_KEY) return;
      // Not while someone is typing: the view key is a single letter, and a
      // route name with a V in it should not move the camera.
      if (isTypingTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      this.cycle();
    };
    // #1609 FR2 — [ and ] orbit, - and = move further and closer.
    const onNudgeKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === CAMERA_NUDGE_KEYS.orbitLeft) this.orbitLeft();
      else if (event.key === CAMERA_NUDGE_KEYS.orbitRight) this.orbitRight();
      else if (event.key === CAMERA_NUDGE_KEYS.further) this.further();
      else if (event.key === CAMERA_NUDGE_KEYS.closer || event.key === '+') this.closer();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onNudgeKey);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onNudgeKey);
    };
  }

  /**
   * #1609 FR2 — the mouse wheel over the 3D view moves the camera closer
   * (wheel up) or further (wheel down). Returns a teardown.
   */
  bindWheel(stage: HTMLElement): () => void {
    const onWheel = (event: WheelEvent): void => {
      if (!(event.target instanceof Element) || !event.target.closest('canvas, .rower3d-canvas-container')) return;
      if (event.deltaY === 0) return;
      event.preventDefault();
      if (event.deltaY > 0) this.further();
      else this.closer();
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }
}
