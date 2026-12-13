/**
 * The contract every `WorkoutStreamsPort` adapter must meet (#1131 FR2).
 *
 * Run it against each adapter — the production IndexedDB adapter (through
 * `fake-indexeddb`) and any in-memory fake test harnesses add. A stream
 * record is an opaque bag of arrays plus an id; the contract only asserts
 * persistence semantics (put, get, delete), not what's inside the arrays.
 */
import { describe, expect, it } from 'vitest';
import { Effect, Either } from 'effect';
import type { WorkoutStreams } from '../../lib/types/index';
import type { WorkoutStreamsPort } from '../../lib/ports/workoutStreamsPort';

function makeStreams(overrides: Partial<WorkoutStreams> = {}): WorkoutStreams {
  return {
    id: 's-1',
    samples: [
      { t: 0, distance: 0 },
      { t: 1, distance: 3 },
    ],
    splits: [],
    ...overrides,
  };
}

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  const out = await Effect.runPromise(Effect.either(effect));
  if (Either.isLeft(out)) {
    throw new Error(`contract call failed: ${JSON.stringify(out.left)}`);
  }
  return out.right;
}

export function describeWorkoutStreamsPortContract(
  name: string,
  makePort: () => WorkoutStreamsPort,
): void {
  describe(`WorkoutStreamsPort contract: ${name}`, () => {
    it('round-trips a put through get', async () => {
      const port = makePort();
      const streams = makeStreams({ id: 'row-a', samples: [{ t: 0, distance: 0 }] });
      await run(port.put(streams));
      const back = await run(port.get('row-a'));
      expect(back?.id).toBe('row-a');
      expect(back?.samples).toHaveLength(1);
    });

    it('get for an unknown id returns null, not an error', async () => {
      const port = makePort();
      const back = await run(port.get('nope'));
      expect(back).toBeNull();
    });

    it('a second put with the same id replaces the first', async () => {
      const port = makePort();
      await run(port.put(makeStreams({ id: 'row-b', samples: [{ t: 0, distance: 0 }] })));
      await run(
        port.put(
          makeStreams({
            id: 'row-b',
            samples: [
              { t: 0, distance: 0 },
              { t: 1, distance: 3 },
            ],
          }),
        ),
      );
      const back = await run(port.get('row-b'));
      expect(back?.samples).toHaveLength(2);
    });

    it('delete removes a stored record', async () => {
      const port = makePort();
      await run(port.put(makeStreams({ id: 'row-c' })));
      await run(port.delete('row-c'));
      const back = await run(port.get('row-c'));
      expect(back).toBeNull();
    });

    it('delete for an unknown id is a no-op (not an error)', async () => {
      const port = makePort();
      await run(port.delete('ghost'));
    });

    it('deleteAll wipes every record', async () => {
      const port = makePort();
      await run(port.put(makeStreams({ id: 'row-d' })));
      await run(port.put(makeStreams({ id: 'row-e' })));
      await run(port.deleteAll());
      expect(await run(port.get('row-d'))).toBeNull();
      expect(await run(port.get('row-e'))).toBeNull();
    });
  });
}
