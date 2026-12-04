/**
 * Svelte-runes store that mirrors the live presence feed for the rendering
 * layer (issue #438, FR10, AC10).
 *
 * The engine's ride scene reads the `rowers` rune; the port's `remoteRowers$`
 * drives it, and nothing here knows the transport. Phase 2 reads this store
 * from the `remoteBoats` pass; Phase 3 swaps the stub adapter for the real
 * WSS without touching this file.
 */
import type { RemoteRower } from '../adapters/presenceService';

export type RemoteRowersFeed = {
  getSnapshot(): readonly RemoteRower[];
  subscribe(listener: (rowers: readonly RemoteRower[]) => void): () => void;
};

export class RemoteRowersStore {
  #rowers = $state<readonly RemoteRower[]>([]);
  #unsubscribe: (() => void) | null = null;

  /** The current roster. The renderer samples this each frame. */
  get rowers(): readonly RemoteRower[] {
    return this.#rowers;
  }

  /**
   * Bind the store to a feed. Returns a teardown so an `$effect` on the ride
   * page releases the subscription when the page leaves. Binding to a second
   * feed replaces the first; the previous subscription is released.
   */
  bind(feed: RemoteRowersFeed): () => void {
    this.#unsubscribe?.();
    this.#rowers = feed.getSnapshot();
    this.#unsubscribe = feed.subscribe((next) => {
      this.#rowers = next;
    });
    return () => this.release();
  }

  /** Drop the current subscription and empty the roster (opt-out, offline, teardown). */
  release(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#rowers = [];
  }
}
