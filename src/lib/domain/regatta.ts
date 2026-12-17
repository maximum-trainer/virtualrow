/**
 * #1431 (RR-15b) — an event of more than six crews, raced through heats (and
 * semi-finals) to a six-lane final, as a regatta runs it. Pure and
 * framework-free: the Worker plans each round from here and the event page
 * shows the same plan.
 *
 * Progression (FR1), the usual one for a six-lane course:
 * - up to 6 entries: a final only;
 * - 7–12: two heats, the first three of each to the final;
 * - 13–18: three heats, the first two of each to the final;
 * - 19–24: four heats, the first three of each to two semi-finals, the
 *   first three of each semi-final to the final.
 *
 * Lanes (FR2): the fastest crew of a round's field gets lane 3, then 4, 2,
 * 5, 1, 6. A heat's field is ranked by the submitted 2,000 m time; a later
 * round's by place in the previous round, then time.
 */
import { MAX_LANES, hashSeed } from './race';

export const MAX_EVENT_ENTRIES = 24;

/** FR2 — the lanes, fastest crew first. */
export const LANE_ORDER: readonly number[] = [3, 4, 2, 5, 1, 6];

export type RoundKind = 'heat' | 'semi' | 'final';

export interface EventEntrant {
  readonly id: string;
  /** A submitted 2,000 m time, seconds; null when not given. */
  readonly seedSeconds: number | null;
}

/** One crew's result in a race of a round. `place` is null for DNS, DNF or excluded. */
export interface RoundResult {
  readonly id: string;
  readonly place: number | null;
  readonly timeSeconds: number | null;
}

/** One race of a round: its crews and the lane each rows in. */
export interface PlannedRace {
  readonly lanes: ReadonlyMap<string, number>;
}

export interface PlannedRound {
  readonly kind: RoundKind;
  readonly races: readonly PlannedRace[];
}

/** FR1 — how many heats an event of `entries` crews needs (0: a final only); null when it takes none. */
export const heatsFor = (entries: number): number | null => {
  if (!Number.isInteger(entries) || entries < 1 || entries > MAX_EVENT_ENTRIES) return null;
  return entries <= MAX_LANES ? 0 : Math.ceil(entries / MAX_LANES);
};

/** FR1 — how many crews of each race go on from a round of `races` races (heats or semi-finals). */
export const qualifiersPerRace = (kind: RoundKind, races: number): number => {
  if (kind === 'final') return 0;
  if (kind === 'semi') return 3;
  return races === 3 ? 2 : 3;
};

/** The round after a round of `races` `kind` races, or null after the final. */
export const nextRoundKind = (kind: RoundKind, races: number): RoundKind | null => {
  if (kind === 'final') return null;
  if (kind === 'heat' && races === 4) return 'semi';
  return 'final';
};

/** A deterministic shuffle by `seed` (the same event always draws the same). */
const shuffled = <T>(items: readonly T[], seed: string): T[] => {
  let state = hashSeed(seed) >>> 0;
  const rand = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

/**
 * FR1 — the entrants fastest first: by submitted time, then those without a
 * time in an order drawn from the event id.
 */
export const seedOrder = (entrants: readonly EventEntrant[], eventId: string): string[] => {
  const unique = [...new Map(entrants.map((e) => [e.id, e])).values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const timed = unique
    .filter((e) => e.seedSeconds !== null && Number.isFinite(e.seedSeconds) && e.seedSeconds > 0)
    .sort((a, b) => (a.seedSeconds ?? 0) - (b.seedSeconds ?? 0) || (a.id < b.id ? -1 : 1));
  const untimed = shuffled(unique.filter((e) => !timed.includes(e)), eventId);
  return [...timed, ...untimed].map((e) => e.id);
};

/** FR2 — the lanes of one race's field, fastest first in lane 3, then 4, 2, 5, 1, 6. */
export const lanesFor = (rankedIds: readonly string[]): ReadonlyMap<string, number> | null =>
  rankedIds.length > MAX_LANES ? null : new Map(rankedIds.map((id, i) => [id, LANE_ORDER[i] ?? i + 1]));

/** Deal a ranked field into `races` races, snake-wise, so each gets a fair share of the fast crews. */
const deal = (ranked: readonly string[], races: number): string[][] => {
  const out: string[][] = Array.from({ length: races }, () => []);
  ranked.forEach((id, i) => {
    const lap = Math.floor(i / races);
    const pos = i % races;
    out[lap % 2 === 0 ? pos : races - 1 - pos]!.push(id);
  });
  return out;
};

/** A race's field in rank order: its lanes, fastest in the middle. */
const planned = (field: readonly string[]): PlannedRace => ({ lanes: lanesFor(field) ?? new Map() });

/**
 * FR1 — the first round of an event: heats dealt from the seeding, or a
 * final when six or fewer have entered. Null when the event takes no round.
 */
export const firstRound = (entrants: readonly EventEntrant[], eventId: string): PlannedRound | null => {
  const ranked = seedOrder(entrants, eventId);
  const heats = heatsFor(ranked.length);
  if (heats === null) return null;
  if (heats === 0) return { kind: 'final', races: [planned(ranked)] };
  return { kind: 'heat', races: deal(ranked, heats).map(planned) };
};

/** A crew that goes on, with what it earned. */
export interface Qualifier {
  readonly id: string;
  readonly place: number;
  readonly timeSeconds: number | null;
}

/**
 * FR1 — the crews that go on from a round: the first `perRace` finishers of
 * each race, ranked by place, then by time (FR2's "qualifiers by place then
 * time"). A crew without a place (DNS, DNF, excluded) never goes on.
 */
export const qualifiers = (results: readonly (readonly RoundResult[])[], perRace: number): Qualifier[] => {
  const out: Qualifier[] = [];
  for (const race of results) {
    const finishers = race
      .filter((r): r is RoundResult & { place: number } => r.place !== null && r.place >= 1)
      .sort((a, b) => a.place - b.place)
      .slice(0, perRace);
    for (const r of finishers) out.push({ id: r.id, place: r.place, timeSeconds: r.timeSeconds });
  }
  return out.sort(
    (a, b) => a.place - b.place || (a.timeSeconds ?? Infinity) - (b.timeSeconds ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
};

/**
 * FR1, FR2 — the round after one whose races have all been rowed: the
 * qualifiers, dealt into semi-finals or put in the final, each race's lanes
 * by rank. Null after the final.
 */
export const nextRound = (kind: RoundKind, results: readonly (readonly RoundResult[])[]): PlannedRound | null => {
  const next = nextRoundKind(kind, results.length);
  if (next === null) return null;
  const ranked = qualifiers(results, qualifiersPerRace(kind, results.length)).map((q) => q.id);
  if (next === 'semi') return { kind: 'semi', races: deal(ranked, 2).map(planned) };
  return { kind: 'final', races: [planned(ranked.slice(0, MAX_LANES))] };
};
