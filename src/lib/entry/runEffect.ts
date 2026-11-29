import { Effect, type Either } from 'effect';

/**
 * The UI's interop shim for adapters that return an Effect (#892 FR3).
 *
 * Runs the Effect and resolves with its outcome as an Either, so a component
 * branches on a typed failure instead of catching one. A defect, which no
 * adapter may raise, still rejects.
 */
export function runEither<A, E>(effect: Effect.Effect<A, E>): Promise<Either.Either<A, E>> {
  return Effect.runPromise(Effect.either(effect));
}
