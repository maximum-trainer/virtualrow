// #1674 FR13 — facts for the website's "add a training plan" page, taken from
// the code so the page cannot drift from the format the app parses.
import {
  DISTANCE_LABELS,
  LEVEL_LABELS,
  PACE_OFFSET_LIMIT,
  PLAN_DISTANCES,
  PLAN_LEVELS,
  RATE_RANGE,
  STEP_KINDS,
  ZONE_RANGE,
} from '../domain/trainingPlanFormat';

export const TRAINING_PLANS_DIR = 'training-plans';
/** The plan whose first week the page shows as its example. */
export const EXAMPLE_PLAN_FILE = '2k-beginner.plan';
export const PLANS_CHECK_COMMAND = 'npm run plans:check';
export const REPO_URL = 'https://github.com/maximum-trainer/virtualrow';

export const FORMAT_FACTS = {
  distances: PLAN_DISTANCES.map((d) => ({ value: d, label: DISTANCE_LABELS[d] })),
  levels: PLAN_LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] })),
  kinds: [...STEP_KINDS],
  rate: RATE_RANGE,
  zones: ZONE_RANGE,
  paceLimit: PACE_OFFSET_LIMIT,
} as const;

/** The header and the first week of a plan file: a short, real example. */
export const examplePlanExcerpt = (text: string): string => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const second = lines.findIndex((l) => /^#\s+Week\s+2\b/i.test(l));
  return `${lines.slice(0, second === -1 ? lines.length : second).join('\n').trimEnd()}\n\n# Week 2\n…\n`;
};
