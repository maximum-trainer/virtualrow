/**
 * Remote-rower appearance resolver (issue #1083, Phase 3 / D2).
 *
 * Maps a remote player's id to the kit colours and crew mesh the engine
 * should draw them in. The plan layer already seeds a deterministic
 * `appearanceKey` fallback (`hashPlayerIdU32(playerId)`) for guests and
 * for signed-in rowers whose profile hasn't resolved yet; this port is
 * the overlay path for the real answer when we have it.
 *
 * The real resolver fetches `/api/profile/appearance` for a peer. That
 * endpoint is per-athlete today — only the owner can read their own —
 * so a server change is needed before this returns anything other than
 * `null`. Shipped as a stub + port so the engine can call it and the
 * follow-up only has to swap the implementation.
 */

import type { CrewPalette } from '../renderer/plan/crewPalette';

export interface ResolvedRemoteAppearance {
  /** `'male' | 'female'`, or `null` to keep the deterministic fallback. */
  readonly crew: 'male' | 'female' | null;
  /** When `null`, the engine keeps the fallback kit from `fleetKitFor`. */
  readonly palette: CrewPalette | null;
}

export interface RemoteAppearanceResolver {
  /**
   * The cached answer for `playerId`, if any. Must be synchronous: the
   * engine's per-frame loop calls this in the hot path.
   */
  get(playerId: string): ResolvedRemoteAppearance | null;
  /**
   * Request a fresh lookup. The implementation is free to queue the
   * request and resolve `get` lazily. Returns a promise that settles
   * when the lookup completes (or rejects); callers typically ignore it.
   */
  request(playerId: string): Promise<void>;
}

/**
 * The null resolver: never returns anything, so every remote rower
 * stays on its `appearanceKey` fallback. Drop-in for environments
 * that don't have the Worker endpoint, and the default in tests.
 */
export const nullAppearanceResolver: RemoteAppearanceResolver = {
  get: () => null,
  request: () => Promise.resolve(),
};
