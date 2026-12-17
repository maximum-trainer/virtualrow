/**
 * #1420 (RR-22) — the row page's "On this route" state, sampled once a second
 * (FR2) from the roster the scene draws (FR6): the rows, each boat's colour
 * (the scene's own choice, RR-23 FR4) and a join/leave note (FR5).
 */
import { untrack } from 'svelte';
import type { RemoteRower } from '../adapters/presenceService';
import { liveRowerRows, nextJoinLeaveNote, type LiveRowerRow, type LocalRower } from '../domain/liveRowerRows';
import { srgbToLinear } from '../renderer/plan/crewPalette';
import { assignFallbackHulls, linearRgbToHex, type LinearRgb } from '../renderer/plan/remoteHullTints';
import { hexToSrgb01 } from '../scene/raceColours';

/** FR2 — the list's refresh. */
export const LIVE_ROWERS_TICK_MS = 1_000;
/** FR5 — how long a note shows. */
export const LIVE_ROWERS_NOTE_MS = 5_000;

const linear = (rgb: readonly [number, number, number]): LinearRgb => [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];

/** A rower's fixed hull: the one they sent, or a race colour. */
const fixedHullOf = (r: RemoteRower): LinearRgb | undefined =>
  r.appearance?.boat ? linear(r.appearance.boat.hull) : r.raceColour !== undefined ? linear(hexToSrgb01(r.raceColour)) : undefined;

export interface LiveRowersViewOptions {
  readonly rowers: () => readonly RemoteRower[];
  /** FR5 — no notes during a structured interval. */
  readonly inInterval: () => boolean;
  /** My hull (sRGB 0..1), so no fallback colour sits close to it. */
  readonly localHull: () => readonly [number, number, number] | undefined;
  readonly now?: () => number;
  readonly setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval?: (h: ReturnType<typeof setInterval>) => void;
}

export class LiveRowersView {
  rows = $state.raw<readonly LiveRowerRow[]>([]);
  colours = $state.raw<ReadonlyMap<string, string>>(new Map());
  note = $state<string | null>(null);
  #me: LocalRower = { routeM: 0, speedMps: 0, dir: 1 };
  #lastNoteMs: number | null = null;
  /** The first sample only learns who is already here: no "joined" for them. */
  #sampled = false;
  readonly #opts: LiveRowersViewOptions;
  readonly #now: () => number;

  constructor(opts: LiveRowersViewOptions) {
    this.#opts = opts;
    this.#now = opts.now ?? (() => Date.now());
  }

  /** Where I am, from the engine's per-frame presence update (cheap; no redraw). */
  noteLocal(update: { readonly routeM?: number | undefined; readonly distanceM: number; readonly speedMps: number; readonly dir?: 1 | -1 | undefined }): void {
    this.#me = { routeM: update.routeM ?? update.distanceM, speedMps: update.speedMps, dir: update.dir ?? 1 };
  }

  /** One sample: rows, colours and maybe a note. */
  tick(): void {
    const nowMs = this.#now();
    const roster = this.#opts.rowers();
    const next = liveRowerRows(roster, this.#me, nowMs);
    const note = this.#sampled
      ? nextJoinLeaveNote(this.rows, next, { nowMs, lastNoteMs: this.#lastNoteMs, inInterval: this.#opts.inInterval() })
      : null;
    this.#sampled = true;
    if (note !== null) {
      this.note = note;
      this.#lastNoteMs = nowMs;
    } else if (this.#lastNoteMs !== null && nowMs - this.#lastNoteMs >= LIVE_ROWERS_NOTE_MS) {
      this.note = null;
    }
    const byId = new Map(roster.map((r) => [r.playerId, r]));
    const hulls = assignFallbackHulls(
      next.map((row) => {
        const r = byId.get(row.playerId);
        return { playerId: row.playerId, fixedHull: r ? fixedHullOf(r) : undefined };
      }),
      (() => {
        const mine = this.#opts.localHull();
        return mine ? linear(mine) : undefined;
      })(),
      [],
    );
    this.colours = new Map(next.map((row, i) => [row.playerId, linearRgbToHex(hulls[i]!)]));
    this.rows = next;
  }

  /**
   * Sample every second until the returned stop is called. The first sample
   * runs untracked: the row page starts the view from an `$effect`, and a
   * tracked tick would read the roster and this view's own `rows` and write
   * them back, re-running that effect into itself on every roster change
   * (`effect_update_depth_exceeded`, laptop run 15 Dec 2026).
   */
  start(): () => void {
    const set = this.#opts.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    const clear = this.#opts.clearInterval ?? ((h) => clearInterval(h));
    untrack(() => this.tick());
    const handle = set(() => this.tick(), LIVE_ROWERS_TICK_MS);
    return () => clear(handle);
  }
}
