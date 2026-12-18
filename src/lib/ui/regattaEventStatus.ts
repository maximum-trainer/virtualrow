/**
 * #1526 (UX-18) FR4 — the event page's one line for the rower: where the
 * event is and what to do next. "Entries open: 7 of 24", "You are in Heat 2,
 * lane 3" (with "Go to this race"), "Waiting for the semi-final draw",
 * "Final: you finished 2nd". Pure.
 */
import { MAX_EVENT_ENTRIES, nextRoundKind, type RoundKind } from '../domain/regatta';
import { ordinal } from '../domain/race';
import { roundLabel, type RegattaEvent } from '../adapters/regattaEventClient';

export interface EventStatus {
  readonly text: string;
  /** The race to go to, when the rower has one to row now. */
  readonly raceId: string | null;
}

const ROUND_WORD: Record<RoundKind, string> = { heat: 'heats', semi: 'semi-final', final: 'final' };
const ROUND_ON: Record<RoundKind, string> = { heat: 'The heats are on', semi: 'The semi-finals are on', final: 'The final is on' };

export const eventStatusLine = (ev: RegattaEvent): EventStatus | null => {
  if (ev.round === 'entries') return { text: `Entries open: ${ev.entries.length} of ${MAX_EVENT_ENTRIES}`, raceId: null };
  const entered = ev.entries.some((e) => e.id === ev.you);
  const current = ev.rounds.at(-1);
  if (ev.round === 'done') {
    const final = ev.rounds.find((r) => r.kind === 'final');
    const me = final?.races.flatMap((r) => r.crews).find((c) => c.id === ev.you);
    if (me) return { text: me.place !== null ? `Final: you finished ${ordinal(me.place)}` : 'Final: you did not finish', raceId: null };
    return entered ? { text: 'The event is over: you did not reach the final.', raceId: null } : { text: 'The event is over.', raceId: null };
  }
  if (!current) return null;
  const myRace = current.races.find((r) => r.crews.some((c) => c.id === ev.you));
  if (myRace && (myRace.state === 'open' || myRace.state === 'racing')) {
    const lane = myRace.crews.find((c) => c.id === ev.you)?.lane ?? null;
    const where = roundLabel(current.kind, myRace.index, current.races.length);
    return { text: `You are in ${where}${lane !== null ? `, lane ${lane}` : ''}`, raceId: myRace.id };
  }
  const roundOver = current.races.every((r) => r.state === 'finished' || r.state === 'abandoned');
  const next = nextRoundKind(current.kind, current.races.length);
  if (roundOver && next) return { text: `Waiting for the ${ROUND_WORD[next]} draw`, raceId: null };
  if (roundOver) return { text: 'Waiting for the host to confirm the results', raceId: null };
  const before = ev.rounds.at(-2);
  if (entered && !myRace && before) return { text: `Out after the ${before.kind === 'semi' ? 'semi-finals' : ROUND_WORD[before.kind]}`, raceId: null };
  return { text: ROUND_ON[current.kind], raceId: null };
};
