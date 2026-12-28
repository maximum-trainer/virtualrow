// #1674 FR1 / AC1 — every committed `.plan` parses, ids match file names,
// and no plan ramps its weekly volume unsafely.
import { describe, expect, it } from 'vitest';
import { TRAINING_PLANS, TRAINING_PLAN_SOURCES, findPlan, parseCatalogue } from '../lib/data/trainingPlans';
import { PLAN_DISTANCES, PLAN_LEVELS, weekSeconds } from '../lib/domain/trainingPlanFormat';

/** A week may hold at most this multiple of the biggest week before it. */
const MAX_RAMP = 1.3;

describe('training-plan catalogue', () => {
  it('every file parses (npm run plans:check)', () => {
    const { failures } = parseCatalogue(TRAINING_PLAN_SOURCES);
    expect(failures).toEqual({});
    expect(Object.keys(TRAINING_PLAN_SOURCES).length).toBe(TRAINING_PLANS.length);
  });

  it('has a plan for every distance, ids are unique and match their file names', () => {
    expect(TRAINING_PLANS.length).toBeGreaterThanOrEqual(12);
    for (const d of PLAN_DISTANCES) expect(TRAINING_PLANS.some((p) => p.distance === d)).toBe(true);
    for (const l of PLAN_LEVELS) expect(TRAINING_PLANS.some((p) => p.level === l)).toBe(true);
    const ids = TRAINING_PLANS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const path of Object.keys(TRAINING_PLAN_SOURCES)) {
      const id = /\/([^/]+)\.plan$/.exec(path)?.[1];
      expect(id && findPlan(id)).toBeTruthy();
    }
  });

  it(`no week holds more than ${MAX_RAMP}× the biggest week before it`, () => {
    for (const plan of TRAINING_PLANS) {
      let biggest = 0;
      plan.schedule.forEach((w) => {
        const secs = weekSeconds(w);
        if (biggest > 0) expect(secs, `${plan.id} week ${w.number}`).toBeLessThanOrEqual(biggest * MAX_RAMP);
        biggest = Math.max(biggest, secs);
      });
    }
  });

  it('is ordered by distance then level', () => {
    const order = TRAINING_PLANS.map((p) => PLAN_DISTANCES.indexOf(p.distance) * 10 + PLAN_LEVELS.indexOf(p.level));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
