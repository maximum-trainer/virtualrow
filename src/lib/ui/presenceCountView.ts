/**
 * #438 FR6 / AC5 / AC6 — what a Routes-screen card shows for its live count.
 *
 * - A fresh row: "N rowing". Zero is shown too, de-emphasised (`zero`).
 * - A route the roster does not list, on a good answer: a legitimate zero.
 * - A row older than 60 s, or the endpoint unreachable: "no data", never 0.
 * - Before the first answer: nothing.
 */
import type { PresenceCountsStatus } from './presenceCountsStore.svelte';

export type PresenceCountView =
  | { readonly kind: 'count'; readonly count: number; readonly text: string }
  | { readonly kind: 'zero'; readonly count: 0; readonly text: string }
  | { readonly kind: 'no-data'; readonly count: null; readonly text: string }
  | { readonly kind: 'hidden'; readonly count: null; readonly text: '' };

const NO_DATA: PresenceCountView = { kind: 'no-data', count: null, text: 'no data' };
const ZERO: PresenceCountView = { kind: 'zero', count: 0, text: '0 rowing' };

export const presenceCountView = (status: PresenceCountsStatus, routeId: string): PresenceCountView => {
  if (status.kind === 'idle' || status.kind === 'loading') return { kind: 'hidden', count: null, text: '' };
  if (status.kind === 'error') return NO_DATA;
  const entry = status.rows.get(routeId);
  if (!entry) return ZERO;
  if (entry.status !== 'fresh') return NO_DATA;
  if (entry.count <= 0) return ZERO;
  return { kind: 'count', count: entry.count, text: `${entry.count} rowing` };
};
