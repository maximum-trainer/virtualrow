/**
 * Pins the local race simulator end to end: eight seeded scenarios (a
 * regatta with every bot script, a head race, a handicapped pursuit, a
 * scheduled public race, a one-at-a-time trial, a recall, an abandon, a
 * full and a closed join), each run on fake timers with a seeded random.
 * Every API answer, snapshot and event the tab hears is recorded, numbers
 * rounded to six figures; a scenario is pinned by its counts and a digest.
 * Recorded before `createLocalRaceWorld` was split into small functions.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Effect } from 'effect';
import { createLocalRaceWorld, type BotConfig, type LocalRaceWorld } from '../lib/adapters/localRaceRoom';
import type { CreateRaceInput } from '../lib/adapters/raceApiClient';

/** mulberry32: a small seeded generator, so the races are the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOTS: BotConfig[] = [
  { name: 'Steady', paceMps: 4.6, spm: 28, variability: 0.05 },
  { name: 'Jumper', paceMps: 4.4, spm: 30, variability: 0.1, script: { falseStart: true } },
  { name: 'Quitter', paceMps: 4.8, spm: 32, variability: 0.02, script: { stopAtM: 220 } },
  { name: 'Dropout', paceMps: 4.5, spm: 29, variability: 0.08, script: { disconnectAtM: 150, disconnectForS: 7 } },
  { name: 'Kicker', paceMps: 4.2, spm: 27, variability: 0.04, script: { sprintFromM: 300 } },
  { name: 'Spare', paceMps: 4.0, spm: 26, variability: 0.0 },
];

const round = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v));

interface Scenario {
  readonly name: string;
  readonly race: Omit<CreateRaceInput, 'routeId' | 'routeName'>;
  readonly bots?: number;
  readonly act: (ctx: { world: LocalRaceWorld; raceId: string; log: (line: string) => void; start: () => void; row: (seconds: number) => void }) => void;
}

const SCENARIOS: Scenario[] = [
  { name: 'regatta-scripts', race: { kind: 'regatta', distanceM: 500, handicaps: false }, act: ({ start, row }) => { start(); row(150); } },
  { name: 'head', race: { kind: 'head', distanceM: 400, handicaps: false }, act: ({ start, row }) => { start(); row(160); } },
  { name: 'pursuit', race: { kind: 'regatta', distanceM: 300, handicaps: true, pursuit: true }, act: ({ start, row }) => { start(); row(120); } },
  { name: 'scheduled-public', race: { kind: 'regatta', distanceM: 300, handicaps: false, public: true, scheduledAtMs: 1_030_000 }, act: ({ world, log, row }) => { log(round(Effect.runSync(world.api.listOpen()))); row(130); log(round(Effect.runSync(world.api.listOpen()))); } },
  { name: 'trial', race: { kind: 'head', distanceM: 250, handicaps: false, closesAtMs: 1_200_000 }, act: ({ world, raceId, start, row }) => { start(); row(30); world.deliver(raceId, 'bot:1', { kind: 'ready', intervalMs: 9000 }); row(90); } },
  { name: 'recall', race: { kind: 'regatta', distanceM: 300, handicaps: false }, bots: 3, act: ({ world, raceId, start, row }) => { start(); row(8); world.deliver(raceId, 'local:you', { kind: 'recall' }); row(4); start(); row(100); } },
  { name: 'abandon', race: { kind: 'regatta', distanceM: 300, handicaps: false }, bots: 2, act: ({ world, raceId, start, row }) => { start(); row(20); world.deliver(raceId, 'local:you', { kind: 'abandon' }); row(5); } },
  { name: 'full-and-closed', race: { kind: 'regatta', distanceM: 200, handicaps: false, maxCrews: 3 }, act: ({ world, raceId, log, start, row }) => { log(round(Effect.runSync(Effect.either(world.api.join(raceId, { displayName: 'Again' }))))); start(); row(40); log(round(Effect.runSync(Effect.either(world.api.join(raceId, { displayName: 'Late' }))))); } },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('localRaceRoom — characterisation', () => {
  it.each(SCENARIOS.map((s) => [s.name, s] as const))('gives the recorded race for %s', (_name, scenario) => {
    const random = seeded(1414);
    const world = createLocalRaceWorld({ bots: BOTS.slice(0, scenario.bots ?? BOTS.length), jitterMs: 300, random, youName: 'Me' });
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    const created = Effect.runSync(world.api.create({ routeId: 'r1', routeName: 'River', routeLengthM: 2000, ...scenario.race }));
    log(round(created));
    const joined = Effect.runSync(Effect.either(world.api.join(created.id, { displayName: 'Me', scullClass: 'W1x', category: 'B' })));
    log(round(joined));
    const conn = world.connect(created.id)!;
    let states = 0;
    let events = 0;
    conn.onState((s) => { states++; log(`state ${round(s)}`); });
    conn.onEvent((e) => { events++; log(`event ${round(e)}`); });
    let mine = 0;
    const row = (seconds: number) => {
      for (let i = 0; i < seconds * 2; i++) {
        vi.advanceTimersByTime(500);
        const goAt = world.session(created.id)?.goAtMs ?? null;
        if (goAt !== null && Date.now() > goAt) mine += 2.1;
        conn.sendReading(mine, 119, { spm: 24, strokePhase: (i % 5) / 5, driveRatio: 0.4 });
      }
    };
    scenario.act({ world, raceId: created.id, log, start: () => conn.start(), row });
    log(round(Effect.runSync(world.api.get(created.id))));
    conn.close();
    world.stop();
    const text = lines.join('\n');
    expect(`${lines.length} lines ${states} states ${events} events ${createHash('sha256').update(text).digest('hex').slice(0, 16)}\n${lines.at(-1) ?? ''}`).toMatchSnapshot();
  });
});
