// #1414 (RR-17) — contract: the browser's local race simulator produces the
// snapshots in the shared transcript (@virtualrow/domain
// roomContractTranscripts), recorded while it and the Worker's RaceRoom
// agreed. Since #1764 Phase 2 the Worker's own repository
// (maximum-trainer/virtualrow-api) holds its RaceRoom to the same transcript,
// so a race played offline obeys the server's rules.
import { beforeEach, describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { createLocalRaceWorld } from '../../lib/adapters/localRaceRoom';
import type { RaceRoomState } from '../../lib/adapters/raceRoomClient';
import { START_LEAD_MS } from '../../lib/domain/raceSession';
import { RACE_ROOM_TRANSCRIPTS } from '../../lib/domain/roomContractTranscripts';
import { RACE_ROOM_SCRIPT, RACE_ROOM_START_NOW } from '../../lib/domain/roomContract';

let now = RACE_ROOM_START_NOW;

beforeEach(() => {
  now = RACE_ROOM_START_NOW;
});

const SCRIPT = RACE_ROOM_SCRIPT;

const runLocal = (kind: 'regatta' | 'head'): Record<string, unknown>[] => {
  const world = createLocalRaceWorld({
    bots: [
      { name: 'Ada', paceMps: 0, spm: 0, variability: 0 },
      { name: 'Bo', paceMps: 0, spm: 0, variability: 0 },
    ],
    youId: 'h',
    now: () => now,
    random: () => 0.5,
    // No bot ticks: the script is the only source of readings.
    setInterval: () => setTimeout(() => undefined, 0),
    clearInterval: () => undefined,
    setTimeout: () => setTimeout(() => undefined, 0),
  });
  const race = Effect.runSync(world.api.create({ kind, routeId: 'r', routeName: 'River', distanceM: 100, handicaps: false }));
  Effect.runSync(world.api.join(race.id, { displayName: 'Host' }));
  const conn = world.connect(race.id)!;
  const seen: RaceRoomState[] = [];
  conn.onState((s) => seen.push(s));
  conn.start();
  const go = now + START_LEAD_MS;
  for (const [dt, id, metres, pace] of SCRIPT) {
    now = go + dt;
    world.deliver(race.id, id, { kind: 'reading', metres, paceSPer500: pace });
  }
  return JSON.parse(JSON.stringify(seen)) as Record<string, unknown>[];
};

describe('#1414 local race simulator ≡ shared RaceRoom transcript', () => {
  for (const kind of ['regatta', 'head'] as const) {
    it(`gives the transcript snapshots for the scripted readings (${kind})`, () => {
      const local = runLocal(kind);
      expect(local.length).toBeGreaterThan(5);
      expect(local).toEqual(RACE_ROOM_TRANSCRIPTS[kind]);
      expect(local.at(-1)!['finished']).toBe(kind === 'regatta');
    });
  }
});
