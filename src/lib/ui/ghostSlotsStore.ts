/**
 * Ghost slots (#955 D3/D8).
 *
 * The route config dialog lets a rower pick 0..3 ghost rowers, each slot
 * independent. Only slot 0 drives the engine today (it maps to
 * `sessionStore.ghostChoice`); the other slots are held on the ride session
 * so the engine can render them when multi-boat ghosts land.
 */
import type { GhostChoice } from './ghostChoice';

export const GHOST_SLOTS_STORAGE_KEY = 'virtualrow:ghost-slots';
export const MAX_GHOST_SLOTS = 3;

export function clampSlotCount(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_GHOST_SLOTS, Math.floor(n)));
}

function isGhostChoice(v: unknown): v is GhostChoice {
  if (!v || typeof v !== 'object') return false;
  const kind = (v as { kind?: unknown }).kind;
  if (kind === 'none' || kind === 'best') return true;
  if (kind === 'pace') {
    const p = (v as { paceSPer500?: unknown }).paceSPer500;
    return typeof p === 'number' && Number.isFinite(p);
  }
  return false;
}

export interface PersistedGhostSlots {
  slots: GhostChoice[];
}

export function readPersistedGhostSlots(): PersistedGhostSlots | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GHOST_SLOTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { slots?: unknown };
    if (!parsed || !Array.isArray(parsed.slots)) return null;
    const slots = parsed.slots.filter(isGhostChoice).slice(0, MAX_GHOST_SLOTS);
    return { slots };
  } catch {
    return null;
  }
}

export function persistGhostSlots(slots: readonly GhostChoice[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      GHOST_SLOTS_STORAGE_KEY,
      JSON.stringify({ slots: slots.slice(0, MAX_GHOST_SLOTS) }),
    );
  } catch {
    // ignore
  }
}

/**
 * #1517 (UX-09) FR3 — what the setup dialog opens with on a route. The last
 * line-up carries over, except a "race my best" on a route with no best yet;
 * with nothing to carry, ghosts are off on a first visit ("Row alone") and
 * race the rower's best once there is one.
 */
export function initialGhostSetup(
  persisted: readonly GhostChoice[] | null,
  hasBest: boolean,
): { count: number; choice: GhostChoice } {
  const first = persisted?.[0];
  if (first && first.kind !== 'none' && (first.kind !== 'best' || hasBest)) {
    return { count: clampSlotCount(persisted.length), choice: first };
  }
  return hasBest ? { count: 1, choice: { kind: 'best' } } : { count: 0, choice: { kind: 'none' } };
}
