/// <reference types="vite/client" />
// #1674 / #1764 — loads the training-plan catalogue from the
// virtualrow-training-plans repository's GitHub Pages site when the Training
// tab opens: main's catalogue for the production build, dev's for every
// other build (catalogueUrl). VITE_TRAINING_PLANS_URL points a local build at
// another catalogue, e.g. a fork's.

import { Data, Effect } from 'effect';
import { catalogueSources, catalogueUrl, parseCatalogue } from '../domain/trainingPlanCatalogue';
import type { TrainingPlan } from '../domain/trainingPlanFormat';

declare global {
  interface ImportMetaEnv {
    readonly VITE_TRAINING_PLANS_URL?: string;
  }
}

export class CatalogueUnreachable extends Data.TaggedError('CatalogueUnreachable')<{ readonly message: string }> {}
export class CatalogueInvalid extends Data.TaggedError('CatalogueInvalid')<{ readonly message: string }> {}

export type CatalogueLoadError = CatalogueUnreachable | CatalogueInvalid;

export const TRAINING_PLANS_URL = catalogueUrl(import.meta.env.VITE_DEPLOY_ENV, import.meta.env.VITE_TRAINING_PLANS_URL);

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

type Answer = { readonly status: number; readonly body: unknown };

export const makeTrainingPlanCatalogueService = (fetchImpl: typeof fetch = (...args) => fetch(...args), url: string = TRAINING_PLANS_URL) => ({
  url,
  load(): Effect.Effect<TrainingPlan[], CatalogueLoadError> {
    const get = Effect.tryPromise({
      try: (): Promise<Answer> =>
        fetchImpl(url, { cache: 'no-cache' }).then((res) =>
          res.ok ? res.json().then((body: unknown) => ({ status: res.status, body })) : { status: res.status, body: null },
        ),
      catch: (cause) => new CatalogueUnreachable({ message: describe(cause) }),
    });
    return Effect.gen(function* () {
      const answer = yield* get;
      if (answer.status < 200 || answer.status >= 300) {
        return yield* Effect.fail(new CatalogueUnreachable({ message: `the plans site answered ${answer.status}` }));
      }
      const read = catalogueSources(answer.body);
      if (!read.ok) return yield* Effect.fail(new CatalogueInvalid({ message: read.reason }));
      const { plans, failures } = parseCatalogue(read.sources);
      for (const [file, problems] of Object.entries(failures)) console.warn(`[training-plans] ${file} left out: ${problems.join('; ')}`);
      return plans;
    });
  },
});

export const trainingPlanCatalogueService = makeTrainingPlanCatalogueService();
