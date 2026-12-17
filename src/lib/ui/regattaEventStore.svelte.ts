/**
 * #1431 (RR-15b) — the regatta event screen's state: the event, its entries
 * and rounds, and the host's draw and advance. The rules live in the Worker
 * and src/lib/domain/regatta.ts; this only calls them and keeps the answer.
 */
import { Effect, Either } from 'effect';
import type { RaceApiError } from '../adapters/raceApiClient';
import type { CreateEventInput, EnterEventInput, MyEvent, OpenEvent, RegattaEvent, RegattaEventClient } from '../adapters/regattaEventClient';
import { raceErrorMessage } from './raceStore.svelte';

export const eventErrorMessage = (e: RaceApiError): string =>
  e._tag === 'RaceRejected'
    ? ({
        'unknown-event': 'That event link is not valid.',
        'event-full': 'This event is full: 24 crews at most.',
        'event-drawn': 'The heats are drawn: entries are closed.',
        'too-few-entries': 'An event needs at least two crews to draw.',
        'not-host': 'Only the event’s host can do that.',
        'round-not-finished': 'Every race of this round must finish first.',
        'invalid-seed': 'Give a 2,000 m time between 4:00 and 20:00, or leave it blank.',
        'event-race': 'This race is part of a regatta event: only its drawn crews row it.',
        'entries-closed': 'Entries for this event have closed.',
        'invalid-entries-close': 'Pick a closing time in the future, within 60 days.',
      }[e.code] ?? raceErrorMessage(e))
    : raceErrorMessage(e);

/** "7:05.0" → 425; blank → undefined; anything else → null (refused). */
export const parseSeedTime = (text: string): number | undefined | null => {
  const t = text.trim();
  if (t === '') return undefined;
  const m = /^(\d{1,2}):([0-5]\d(?:\.\d)?)$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

export class RegattaEventStore {
  event = $state<RegattaEvent | null>(null);
  /** #1526 (UX-18) FR1 — public events open for entries (the Race page). */
  openEvents = $state<readonly OpenEvent[]>([]);
  /** #1526 FR3 — the events I entered (My races). */
  myEvents = $state<readonly MyEvent[]>([]);
  busy = $state(false);
  error = $state<string | null>(null);

  private readonly client: RegattaEventClient | null;

  constructor(client: RegattaEventClient | null) {
    this.client = client;
  }

  get isHost(): boolean {
    return this.event !== null && this.event.hostId === this.event.you;
  }

  get entered(): boolean {
    const e = this.event;
    return e !== null && e.entries.some((x) => x.id === e.you);
  }

  /** The current round's races still to finish; the host advances at zero. */
  get unfinished(): number {
    const last = this.event?.rounds.at(-1);
    return last ? last.races.filter((r) => r.state === 'open' || r.state === 'racing').length : 0;
  }

  private run(effect: (c: RegattaEventClient) => Effect.Effect<RegattaEvent, RaceApiError>): Promise<RegattaEvent | null> {
    const client = this.client;
    if (!client) {
      this.error = 'Racing needs the race server, which this build does not have.';
      return Promise.resolve(null);
    }
    this.busy = true;
    this.error = null;
    return Effect.runPromise(Effect.either(effect(client))).then((out) => {
      this.busy = false;
      if (Either.isLeft(out)) {
        this.error = eventErrorMessage(out.left);
        return null;
      }
      this.event = out.right;
      return out.right;
    });
  }

  /** #1526 FR1 — a list that fails stays empty: the Race page carries on without it. */
  loadOpen(): Promise<void> {
    const client = this.client;
    if (!client) return Promise.resolve();
    return Effect.runPromise(Effect.either(client.listOpen())).then((out) => {
      if (Either.isRight(out)) this.openEvents = out.right;
    });
  }

  /** #1526 FR3 — likewise for My races. */
  loadMine(): Promise<void> {
    const client = this.client;
    if (!client) return Promise.resolve();
    return Effect.runPromise(Effect.either(client.mine())).then((out) => {
      if (Either.isRight(out)) this.myEvents = out.right;
    });
  }

  load(id: string): Promise<RegattaEvent | null> {
    return this.run((c) => c.get(id));
  }
  create(input: CreateEventInput): Promise<RegattaEvent | null> {
    return this.run((c) => c.create(input));
  }
  enter(input: EnterEventInput): Promise<RegattaEvent | null> {
    const id = this.event?.id;
    return id ? this.run((c) => c.enter(id, input)) : Promise.resolve(null);
  }
  draw(): Promise<RegattaEvent | null> {
    const id = this.event?.id;
    return id ? this.run((c) => c.draw(id)) : Promise.resolve(null);
  }
  advance(): Promise<RegattaEvent | null> {
    const id = this.event?.id;
    return id ? this.run((c) => c.advance(id)) : Promise.resolve(null);
  }
}
