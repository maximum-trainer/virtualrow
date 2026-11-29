import { describe, it, expect } from 'vitest';
import { Data, Effect, Either } from 'effect';
import { runEither } from '../lib/entry/runEffect';

class Boom extends Data.TaggedError('Boom')<{ readonly message: string }> {}

describe('runEither: the UI interop shim (#892 Phase 2)', () => {
  it('resolves a success as Right', async () => {
    const outcome = await runEither(Effect.succeed(42));
    expect(outcome).toEqual(Either.right(42));
  });

  it('resolves a typed failure as Left, without throwing', async () => {
    const outcome = await runEither(Effect.fail(new Boom({ message: 'nope' })));
    expect(Either.isLeft(outcome)).toBe(true);
    expect(Either.isLeft(outcome) && outcome.left._tag).toBe('Boom');
  });

  it('still rejects on a defect, which no port is allowed to raise', async () => {
    await expect(runEither(Effect.die(new Error('bug')))).rejects.toThrow('bug');
  });
});
