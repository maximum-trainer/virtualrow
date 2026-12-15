// #1422 (RR-24) FR1 — the small presence mark on the row HUD: whether other
// rowers on the route can see this one. Nothing while the setting is off.
import type { PresenceStatus } from '../adapters/presencePublisher';
import { MAX_ROUTE_ROOM_SIZE } from '../domain/presenceRoom';

export interface PresenceMark {
  readonly tone: 'live' | 'pending' | 'blocked';
  readonly text: string;
}

/** `others`: the live rowers this rower can see on the route. */
export const presenceMark = (status: PresenceStatus, others: number): PresenceMark | null => {
  switch (status) {
    case 'off':
      return null;
    case 'live':
      return { tone: 'live', text: others > 0 ? `Live · ${others + 1} on route` : 'Live' };
    case 'connecting':
      return { tone: 'pending', text: 'Connecting...' };
    case 'reconnecting':
      return { tone: 'pending', text: 'Reconnecting...' };
    case 'full':
      return { tone: 'blocked', text: `Route full (${MAX_ROUTE_ROOM_SIZE} rowing)` };
    case 'replaced':
      return { tone: 'blocked', text: 'Rowing on another device' };
    case 'signed-out':
      return { tone: 'blocked', text: 'Sign in to row with others' };
  }
};
