import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import type { RemoteRower } from '../lib/adapters/presenceService';
import { LiveRowersView } from '../lib/ui/liveRowersView.svelte';

// Laptop run 15 Dec 2026: with sharing on, the row page's
// `$effect(() => liveRowersView.start())` read the view's own `rows` inside
// the first tick and wrote them back, so every roster change re-ran the effect
// into itself (`effect_update_depth_exceeded`, ~3 fps, no boats drawn).
// Starting the view must not subscribe the caller's effect to anything.
const rower = (playerId: string, distanceM: number): RemoteRower => ({
  playerId,
  displayName: playerId,
  routeId: 'r1',
  distanceM,
  speedMps: 4,
  tClient: 0,
  tReceived: 0,
});

describe('LiveRowersView inside an $effect (presence update loop)', () => {
  it('a roster change neither re-runs the starting effect nor loops', () => {
    let starts = 0;
    let ticker: (() => void) | null = null;
    const state = $state<{ roster: readonly RemoteRower[]; hull: [number, number, number] }>({ roster: [], hull: [0.9, 0.1, 0.1] });
    const view = new LiveRowersView({
      rowers: () => state.roster,
      inInterval: () => false,
      localHull: () => state.hull,
      now: () => 0,
      setInterval: (fn) => {
        ticker = fn;
        return 0 as unknown as ReturnType<typeof setInterval>;
      },
      clearInterval: () => {},
    });
    const cleanup = $effect.root(() => {
      $effect(() => {
        starts += 1;
        return view.start();
      });
    });
    try {
      flushSync();
      expect(starts).toBe(1);
      // The roster arrives and changes; the hull preference changes.
      state.roster = [rower('a', 100)];
      flushSync();
      state.roster = [rower('a', 120), rower('b', 300)];
      state.hull = [0.1, 0.2, 0.9];
      flushSync();
      expect(starts).toBe(1);
      // The once-a-second sample still picks the roster up.
      ticker!();
      flushSync();
      expect(view.rows.map((r) => r.playerId).sort()).toEqual(['a', 'b']);
    } finally {
      cleanup();
    }
  });
});
