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

// The plans live in their own repository (#1764), published as a catalogue
// the Training tab loads at runtime; this page points contributors there.
export const PLANS_REPO_URL = 'https://github.com/maximum-trainer/virtualrow-training-plans';
export const CONTRIBUTING_URL = `${PLANS_REPO_URL}/blob/dev/CONTRIBUTING.md`;
export const TRAINING_PLANS_DIR = 'plans';
export const PLANS_CHECK_COMMAND = 'npm run check';

export const FORMAT_FACTS = {
  distances: PLAN_DISTANCES.map((d) => ({ value: d, label: DISTANCE_LABELS[d] })),
  levels: PLAN_LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] })),
  kinds: [...STEP_KINDS],
  rate: RATE_RANGE,
  zones: ZONE_RANGE,
  paceLimit: PACE_OFFSET_LIMIT,
} as const;

/**
 * A complete one-week plan in the format, shown as the page's example. The
 * site page test parses it, so it always matches what the app reads.
 */
export const EXAMPLE_PLAN = `id: 2k-starter-week
name: 2k starter week
distance: 2k
level: beginner
weeks: 1
sessions-per-week: 2
description: A sample week: one steady row and one rate pyramid.

# Week 1
## Session 1: Steady state
- 10m warmup @18-20spm Z1 pace +25
- 20m work @18-20spm Z2 pace +18
- 5m cooldown @18spm Z1
## Session 2: Intervals
- 10m warmup @18-20spm Z1 pace +25
4x
  - 3m work @24spm Z3 pace +8
  - 2m rest @18spm Z1
- 5m cooldown @18spm Z1   // easy paddle
`;
