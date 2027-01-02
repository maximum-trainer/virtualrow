// #1674 / #1764 — the training-plan catalogue published by the
// maximum-trainer/virtualrow-training-plans repository on GitHub Pages:
//
//   { "schema": 1, "branch": "main", "commit": "<sha>",
//     "plans": [{ "id": "2k-beginner", "file": "2k-beginner.plan", "text": "<.plan source>" }] }
//
// The repository checks every plan before publishing, but the app parses
// each text again with its own parser: a plan it cannot read is left out
// (and reported), never shown half-parsed. A catalogue with a schema this
// code doesn't know is refused as a whole.

import { parsePlan, PLAN_DISTANCES, PLAN_LEVELS, type TrainingPlan } from './trainingPlanFormat';

/** The catalogue schema this app reads. */
export const CATALOGUE_SCHEMA = 1;

export interface CatalogueParse {
  readonly plans: TrainingPlan[];
  /** Problems keyed by file name, for plans left out. */
  readonly failures: Record<string, string[]>;
}

const order = (p: TrainingPlan): number => PLAN_DISTANCES.indexOf(p.distance) * 10 + PLAN_LEVELS.indexOf(p.level);

/** Parse plan sources keyed by file name, sorted by distance, then level, then id. */
export const parseCatalogue = (sources: Readonly<Record<string, string>>): CatalogueParse => {
  const plans: TrainingPlan[] = [];
  const failures: Record<string, string[]> = {};
  for (const [file, text] of Object.entries(sources)) {
    const result = parsePlan(text);
    if (result.ok) plans.push(result.plan);
    else failures[file] = result.problems.map((p) => `line ${p.line}: ${p.message}`);
  }
  plans.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id));
  return { plans, failures };
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The file → text map of a catalogue document, or why it can't be read. */
export const catalogueSources = (doc: unknown): { ok: true; sources: Record<string, string> } | { ok: false; reason: string } => {
  if (!isRecord(doc)) return { ok: false, reason: 'not a JSON object' };
  if (doc['schema'] !== CATALOGUE_SCHEMA) return { ok: false, reason: `unknown schema ${JSON.stringify(doc['schema'])}` };
  const plans = doc['plans'];
  if (!Array.isArray(plans)) return { ok: false, reason: 'no plans list' };
  const sources: Record<string, string> = {};
  for (const entry of plans) {
    if (isRecord(entry) && typeof entry['file'] === 'string' && typeof entry['text'] === 'string') sources[entry['file']] = entry['text'];
  }
  return { ok: true, sources };
};

/** Where each build reads its catalogue: production from main, everything else from dev. */
export const TRAINING_PLANS_SITE = 'https://maximum-trainer.github.io/virtualrow-training-plans';
export const catalogueUrl = (deployEnv: string | undefined, override?: string): string =>
  override && override.length > 0 ? override : `${TRAINING_PLANS_SITE}${deployEnv === 'production' ? '' : '/dev'}/catalogue.json`;
