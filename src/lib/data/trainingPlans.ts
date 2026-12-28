// #1674 FR1 — the predefined training-plan catalogue: every `.plan` file in
// `training-plans/` at the repo root, read as text at build time and parsed
// by `parsePlan`. A file that does not parse is left out here and fails
// `npm run plans:check` (and the catalogue test), so a broken plan can never
// reach the menu silently.

import { parsePlan, PLAN_DISTANCES, PLAN_LEVELS, type TrainingPlan } from '../domain/trainingPlanFormat';

const files = import.meta.glob<string>('/training-plans/*.plan', { query: '?raw', import: 'default', eager: true });

/** Parse every file; problems keyed by file name. */
export const parseCatalogue = (sources: Readonly<Record<string, string>>): { plans: TrainingPlan[]; failures: Record<string, string[]> } => {
  const plans: TrainingPlan[] = [];
  const failures: Record<string, string[]> = {};
  for (const [path, text] of Object.entries(sources)) {
    const result = parsePlan(text);
    if (result.ok) plans.push(result.plan);
    else failures[path] = result.problems.map((p) => `line ${p.line}: ${p.message}`);
  }
  const order = (p: TrainingPlan): number => PLAN_DISTANCES.indexOf(p.distance) * 10 + PLAN_LEVELS.indexOf(p.level);
  plans.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id));
  return { plans, failures };
};

export const TRAINING_PLAN_SOURCES: Readonly<Record<string, string>> = files;

export const TRAINING_PLANS: readonly TrainingPlan[] = parseCatalogue(files).plans;

export const findPlan = (id: string): TrainingPlan | null => TRAINING_PLANS.find((p) => p.id === id) ?? null;
