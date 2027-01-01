/**
 * #741 VP-21 FR5 — Start and the demo row wait for the selected route's map
 * data by default. A route's OSM enrichment can take tens of seconds, and a
 * row started before it lands opens on the generic canal. A held start runs
 * the moment the data is in; `startNow` is the visible "start now with
 * simple scenery" escape. The late data is still applied mid-row when it
 * arrives (#746).
 */
export type StartKind = 'workout' | 'demo';

export class StartGate {
  /** The start being held, if any. */
  pending = $state<StartKind | null>(null);
  #run: (() => void) | null = null;
  #onDropped: (() => void) | null = null;

  /**
   * Start now if the route data is in, otherwise hold the start. `onDropped`
   * runs if a held start is cancelled, so what the press opened can be closed.
   */
  request(kind: StartKind, loading: boolean, run: () => void, onDropped?: () => void): void {
    if (!loading) {
      this.#clear();
      run();
      return;
    }
    this.pending = kind;
    this.#run = run;
    this.#onDropped = onDropped ?? null;
  }

  /** Feed the loading flag; a held start runs once it clears. */
  update(loading: boolean): void {
    if (!loading && this.#run) this.startNow();
  }

  /** Run the held start without waiting. */
  startNow(): void {
    const run = this.#run;
    this.#clear();
    run?.();
  }

  cancel(): void {
    const onDropped = this.#onDropped;
    this.#clear();
    onDropped?.();
  }

  #clear(): void {
    this.pending = null;
    this.#run = null;
    this.#onDropped = null;
  }
}
