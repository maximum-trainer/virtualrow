// ============================================================================
// #1674 AC9 — the training-plan push's live contract with intervals.icu.
//
// The nightly contract job (`run-fit-upload-contract-check.mjs`) pushes plan
// sessions exactly as the Training tab does: POST events/bulk?upsert=true
// with VirtualRow external ids and tags, the descriptions taken from the
// committed fixture `src/__tests__/fixtures/intervals-icu/training-plan-
// targets.events.json` (whose text the app's compiler is unit-tested to
// produce). It then:
//   - pushes again and checks intervals.icu updated the same events (upsert),
//   - reads them back and checks each workout_doc carries the targets the
//     fixture recorded (cadence, hr_zone, pace secs/500m, reps, warm-up …),
//   - deletes them with PUT events/bulk-delete by external id (Cancel plan)
//     and checks they are gone; a finally deletes anything left by id.
//
// `checkPlanWorkoutDoc` is pure and unit-tested against the fixture
// (src/__tests__/intervalsPlanContract.test.ts).
// ============================================================================

/** Only the keys VirtualRow reads, so intervals.icu's extra fields don't fail the check. */
const READ_KEYS = ['warmup', 'cooldown', 'text', 'reps', 'duration', 'distance', 'cadence', 'hr', 'pace'];

export function projectSteps(steps) {
  if (!Array.isArray(steps)) return null;
  return steps.map((s) => {
    const out = {};
    for (const k of READ_KEYS) {
      if (s?.[k] === undefined) continue;
      // A distance step's duration is intervals.icu's own estimate: not compared.
      if (k === 'duration' && typeof s.distance === 'number' && s.distance > 0 && !Array.isArray(s.steps)) continue;
      // A repeat block's own distance/duration are totals intervals.icu computes.
      if ((k === 'duration' || k === 'distance') && Array.isArray(s.steps)) continue;
      out[k] = s[k];
    }
    if (Array.isArray(s?.steps)) out.steps = projectSteps(s.steps);
    return out;
  });
}

/** Problems between an event's workout_doc and the fixture's; empty = match. */
export function checkPlanWorkoutDoc(actualEvent, expectedEvent) {
  const a = JSON.stringify(projectSteps(actualEvent?.workout_doc?.steps));
  const e = JSON.stringify(projectSteps(expectedEvent?.workout_doc?.steps));
  return a === e ? [] : [`${expectedEvent?.name}: workout_doc steps ${a} differ from the fixture's ${e}`];
}

/** The events the contract pushes: the fixture's descriptions under one fresh plan instance. */
export function planContractEvents(fixture, instance, startYmd) {
  return fixture.events.map((e, i) => ({
    category: 'WORKOUT',
    type: 'Rowing',
    name: e.name,
    description: e.description,
    start_date_local: `${startYmd}T00:00:00`,
    external_id: `vrplan.contract.${instance}.w1s${i + 1}`,
    tags: ['virtualrow-plan', 'vrplan:contract'],
  }));
}

/**
 * Push, re-push, read back, check, bulk-delete, check gone. `request(method,
 * path, body?)` returns parsed JSON or throws. Returns the problems found.
 */
export async function runPlanContract(fixture, request, log) {
  const start = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  const instance = `c${Date.now().toString(36)}`;
  const events = planContractEvents(fixture, instance, start);
  const byExternal = new Map(events.map((e, i) => [e.external_id, fixture.events[i]]));
  const problems = [];
  const list = async () => {
    const got = await request('GET', `/events?oldest=${start}&newest=${start}&category=WORKOUT`);
    return (Array.isArray(got) ? got : []).filter((e) => byExternal.has(e.external_id));
  };
  try {
    const first = await request('POST', '/events/bulk?upsert=true', events);
    const firstIds = (Array.isArray(first) ? first : []).map((e) => String(e.id)).sort();
    log(`plan push ok: ${firstIds.length} events`);
    if (firstIds.length !== events.length) problems.push(`push created ${firstIds.length} events, expected ${events.length}`);
    const second = await request('POST', '/events/bulk?upsert=true', events.map((e) => ({ ...e, name: `${e.name} (again)` })));
    const secondIds = (Array.isArray(second) ? second : []).map((e) => String(e.id)).sort();
    if (JSON.stringify(secondIds) !== JSON.stringify(firstIds)) problems.push(`re-push did not upsert in place: ${secondIds} vs ${firstIds}`);
    const mine = await list();
    if (mine.length !== events.length) problems.push(`read back ${mine.length} plan events, expected ${events.length} (a re-push duplicated them?)`);
    for (const got of mine) {
      if (!String(got.name).endsWith('(again)')) problems.push(`${got.external_id} was not updated by the re-push`);
      if (!(got.tags ?? []).includes('virtualrow-plan')) problems.push(`${got.external_id} lost its virtualrow-plan tag`);
      problems.push(...checkPlanWorkoutDoc(got, byExternal.get(got.external_id)));
    }
    const del = await request('PUT', '/events/bulk-delete', events.map((e) => ({ external_id: e.external_id })));
    log(`plan bulk-delete: ${JSON.stringify(del)}`);
    const left = await list();
    if (left.length > 0) problems.push(`bulk-delete by external id left ${left.length} events`);
  } finally {
    const left = await list().catch(() => []);
    for (const e of left) {
      await request('DELETE', `/events/${encodeURIComponent(String(e.id))}`).then(
        () => log(`cleanup: deleted plan event ${e.id}`),
        () => log(`cleanup: could not delete plan event ${e.id}`),
      );
    }
  }
  return problems;
}
