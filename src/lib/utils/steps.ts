/**
 * Work in stages: a generator that yields between them, so a caller can run
 * each in a task of its own and the page stays responsive between two.
 */
export type Steps<T> = Generator<void, T, void>;

/** Runs every stage at once. */
export const runSteps = <T>(steps: Steps<T>): T => {
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
};
