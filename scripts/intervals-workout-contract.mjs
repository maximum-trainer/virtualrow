// ============================================================================
// #1139 FR6 — the predefined RV-20 test workout's live contract with
// intervals.icu (D3: repo fixture + nightly live check).
//
// The workout lives in source control at
// `src/__tests__/fixtures/intervals-icu/rv20-rate-cap-4x500.event.json`. The
// nightly contract job (`run-fit-upload-contract-check.mjs`) POSTs it as a
// planned event using its intervals.icu text-syntax `description`, GETs it
// back, checks the `workout_doc` intervals.icu built with
// `checkRv20WorkoutDoc` (the shape `intervalsIcuWorkoutService` reads), and
// DELETEs the event in a `finally`.
//
// `checkRv20WorkoutDoc` is pure and unit-tested against the fixture
// (src/__tests__/intervalsWorkoutContract.test.ts), so the fixture and the
// live check can't drift apart without a red test.
// ============================================================================

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A cadence target as a [min, max] band, or null. */
function cadenceBand(step) {
  const c = step?.cadence;
  if (isObj(c)) {
    if (typeof c.start === 'number' && typeof c.end === 'number') return [Math.min(c.start, c.end), Math.max(c.start, c.end)];
    if (typeof c.value === 'number') return [c.value, c.value];
  }
  return null;
}

const isRest = (step) =>
  /rest|recover/i.test(String(step?.text ?? '')) || /rest/i.test(String(step?.intensity ?? ''));

/**
 * Check an event (as GET /api/v1/athlete/{id}/events/{eventId} returns it)
 * against the RV-20 workout: warm-up 5:00 r18–20, 4 × (500 m r24–26, 1:00
 * rest), cool-down 3:00 r18. Returns the problems found; empty means it
 * matches.
 */
export function checkRv20WorkoutDoc(event) {
  const problems = [];
  const doc = event?.workout_doc;
  if (!isObj(doc) || !Array.isArray(doc.steps)) return ['no workout_doc.steps on the event'];
  const steps = doc.steps;
  if (steps.length !== 3) problems.push(`expected 3 top-level steps (warm-up, 4x, cool-down), got ${steps.length}`);

  const [warm, block, cool] = steps;
  if (!warm?.warmup) problems.push('step 1 is not flagged warmup');
  if (warm?.duration !== 300) problems.push(`warm-up duration ${warm?.duration}, expected 300 s`);
  if (String(cadenceBand(warm)) !== '18,20') problems.push(`warm-up cadence ${JSON.stringify(warm?.cadence)}, expected 18–20 rpm`);

  if (block?.reps !== 4 || !Array.isArray(block?.steps)) {
    problems.push(`step 2 is not a 4-rep block (reps=${block?.reps})`);
  } else {
    const [work, rest] = block.steps;
    if (work?.distance !== 500) problems.push(`work step distance ${work?.distance}, expected 500 m`);
    if (String(cadenceBand(work)) !== '24,26') problems.push(`work cadence ${JSON.stringify(work?.cadence)}, expected 24–26 rpm`);
    if (rest?.duration !== 60) problems.push(`rest step duration ${rest?.duration}, expected 60 s`);
    if (!isRest(rest)) problems.push(`rest step not recognisable as rest (text=${JSON.stringify(rest?.text)}, intensity=${JSON.stringify(rest?.intensity)})`);
  }

  if (!cool?.cooldown) problems.push('step 3 is not flagged cooldown');
  if (cool?.duration !== 180) problems.push(`cool-down duration ${cool?.duration}, expected 180 s`);
  if (String(cadenceBand(cool)) !== '18,18') problems.push(`cool-down cadence ${JSON.stringify(cool?.cadence)}, expected 18 rpm`);
  return problems;
}

/** The planned-event body to POST, built from the committed fixture. */
export function rv20EventPayload(fixture, dateYmd) {
  return {
    category: 'WORKOUT',
    type: 'Rowing',
    name: fixture.name,
    description: fixture.description,
    start_date_local: `${dateYmd}T00:00:00`,
  };
}

/**
 * Create the event, read it back, check it, delete it. `request(method, path,
 * body?)` does the authenticated call and returns parsed JSON (or throws).
 * Returns the problems list; the caller decides how to report them.
 */
export async function runRv20WorkoutContract(fixture, request, log) {
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  let eventId = null;
  try {
    const created = await request('POST', '/events', rv20EventPayload(fixture, tomorrow));
    eventId = created && created.id !== undefined ? String(created.id) : null;
    if (!eventId) throw new Error('event create succeeded but no event id in response');
    log(`workout event ok: event id ${eventId}`);
    const fetched = await request('GET', `/events/${encodeURIComponent(eventId)}`);
    // The workout_doc carries no secrets; logging it lets the fixture be
    // refreshed from the real shape when intervals.icu changes it.
    log(`workout_doc: ${JSON.stringify(fetched?.workout_doc ?? null)}`);
    return checkRv20WorkoutDoc(fetched);
  } finally {
    if (eventId) {
      await request('DELETE', `/events/${encodeURIComponent(eventId)}`).then(
        () => log(`workout event deleted: ${eventId}`),
        () => log(`cleanup: could not delete workout event ${eventId}`),
      );
    }
  }
}
