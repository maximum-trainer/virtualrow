// #1422 (RR-24) FR1 — the small presence mark on the row HUD: whether other
// rowers on the route can see this one. Nothing while the setting is off, and
// no Live mark on a real row (only a demo row keeps it).
import type { PresenceStatus } from '../adapters/presencePublisher';
import { MAX_ROUTE_ROOM_SIZE } from '../domain/presenceRoom';

export interface PresenceMark {
  readonly tone: 'live' | 'pending' | 'blocked';
  readonly text: string;
  /** #438 AC7 — the offline mark: the rower may put it away while it lasts. */
  readonly dismissible?: boolean;
}

export interface PresenceMarkOptions {
  /** The Live mark shows on a demo row only; a real row goes without it (owner's pick, 2 Jan 2027). */
  readonly demo?: boolean;
}

/** `others`: the live rowers this rower can see on the route. */
export const presenceMark = (
  status: PresenceStatus,
  others: number,
  { demo = false }: PresenceMarkOptions = {},
): PresenceMark | null => {
  switch (status) {
    case 'off':
      return null;
    case 'live':
      if (!demo) return null;
      return { tone: 'live', text: others > 0 ? `Live · ${others + 1} on route` : 'Live' };
    case 'connecting':
      return { tone: 'pending', text: 'Connecting...' };
    case 'reconnecting':
      // #438 AC7 — the Worker is out of reach: the row goes on, and this is
      // the one sign of it.
      return { tone: 'pending', text: 'Reconnecting...', dismissible: true };
    case 'full':
      return { tone: 'blocked', text: `Route full (${MAX_ROUTE_ROOM_SIZE} rowing)` };
    case 'replaced':
      return { tone: 'blocked', text: 'Rowing on another device' };
    case 'signed-out':
      return { tone: 'blocked', text: 'Sign in to row with others' };
  }
};
