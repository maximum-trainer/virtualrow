// ============================================================================
// Live intervals.icu FIT upload contract check (issue #446, FR3).
//
// Encodes nothing new: it reads the checked-in fixture at
// `src/__tests__/__fixtures__/sample-session.fit`, POSTs it directly to
// `https://intervals.icu/api/v1/athlete/{id}/activities` with HTTP Basic
// `API_KEY:<key>`, asserts a 2xx and a numeric activity id, then DELETEs the
// created activity in a `finally` (D2(a), D3(a), D7(a)). Bypasses the CORS
// proxy — Node has no cross-origin constraint.
//
// #1139 FR6 — a second leg pushes the predefined RV-20 test workout as a
// planned event, reads back the workout_doc intervals.icu built and checks
// it against what the app's adapter reads (scripts/intervals-workout-contract.mjs),
// deleting the event in a `finally`.
//
// #1137 — a third leg uploads `pm5-force-curve.fit`, a PM5 row carrying the
// RITA rowing standard's force curves (developer field 60), then downloads
// the original file intervals.icu kept and checks the standard's application
// id is still in it, so the curves survive the upload.
//
// #1410 (RR-13) FR5 — a fourth leg uploads `race-row.fit`, a row with a
// 2,000 m race inside it, under the name the app gives it, then reads the
// activity back: its name, its lap count, and the laps in the original file
// intervals.icu kept must match `race-row.json`.
//
// #1714 AC6 — a fifth leg uploads `pm5-full-capture.fit` (a real PM5 row
// with a record per stroke, the PM5's own interval laps, an hrv stream and
// device_info), then checks intervals.icu counts the PM5's laps, keeps them
// in the stored original, and lists the streams it built. With
// INTERVALS_ICU_CONTRACT_KEEP_FULL=1 the activity is kept (and its URL
// printed) for the screenshot docs/fit-upload-verification.md asks for.
//
// #1761 / #1762 — a sixth leg defines the VirtualRow VO2max activity field
// when missing, PUTs a value onto an uploaded activity and reads it back
// (scripts/activity-fields-contract.mjs).
//
// Opt-in: does nothing unless `INTERVALS_ICU_CONTRACT_CHECK=1`. Missing env
// vars past that point are a hard error, not a silent skip: the operator
// asked for a live check.
// ============================================================================

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRv20WorkoutContract } from './intervals-workout-contract.mjs';
import { raceRowProblems } from './race-row-contract.mjs';
import { runPlanContract } from './intervals-plan-contract.mjs';
import { runActivityFieldsContract } from './activity-fields-contract.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const FIXTURE = resolve(HERE, '..', 'src/__tests__/__fixtures__/sample-session.fit');
const CURVE_FIXTURE = resolve(HERE, '..', 'src/__tests__/__fixtures__/pm5-force-curve.fit');
/** The RITA rowing standard's application id, uuid5(NAMESPACE_DNS, "rowingdata"). */
const RITA_APPLICATION_ID = Buffer.from('89e861586d475c989d467d29437f27b9', 'hex');
const RACE_FIXTURE = resolve(HERE, '..', 'src/__tests__/__fixtures__/race-row.fit');
const RACE_EXPECT = resolve(HERE, '..', 'src/__tests__/__fixtures__/race-row.json');
const FULL_FIXTURE = resolve(HERE, '..', 'src/__tests__/__fixtures__/pm5-full-capture.fit');
const FULL_EXPECT = resolve(HERE, '..', 'src/__tests__/__fixtures__/pm5-full-capture.json');
const PLAN_FIXTURE = resolve(HERE, '..', 'src/__tests__/fixtures/intervals-icu/training-plan-targets.events.json');
const WORKOUT_FIXTURE = resolve(HERE, '..', 'src/__tests__/fixtures/intervals-icu/rv20-rate-cap-4x500.event.json');
const BASE_URL = 'https://intervals.icu';

/** Never log the secret — no `Bearer <token>`, no `Basic <base64>`, no query. */
function safeErrorMessage(err) {
  const raw = err instanceof Error ? err.message : String(err);
  // Truncate anything that looks like it might carry a URL with the auth token.
  return raw.replace(/https?:\/\/\S+/g, '<url redacted>');
}

/** HTTP Basic API_KEY:<key>, as intervals.icu's own docs describe. */
function basicAuthHeader(apiKey) {
  return `Basic ${Buffer.from(`API_KEY:${apiKey}`).toString('base64')}`;
}

async function uploadFixture(athleteId, apiKey, externalId, fixture = FIXTURE, name = 'VirtualRow contract check') {
  const bytes = readFileSync(fixture);
  const params = new URLSearchParams({
    name,
    description: 'Automated FIT upload contract check — safe to delete.',
    external_id: externalId,
  });
  const url = `${BASE_URL}/api/v1/athlete/${encodeURIComponent(athleteId)}/activities?${params}`;

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'contract-check.fit');

  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: basicAuthHeader(apiKey) },
    body: form,
  });
  if (!response.ok) {
    // Read the body but truncate it — the server may echo the URL.
    const body = await response.text().catch(() => '');
    throw new Error(`upload failed: ${response.status} ${response.statusText} — ${body.slice(0, 200)}`);
  }
  const body = await response.json();
  const activity = Array.isArray(body) ? body[0] : body;
  const id = activity && activity.id !== undefined ? String(activity.id) : '';
  if (!id) throw new Error('upload succeeded but no activity id in response');
  return id;
}

async function deleteActivity(apiKey, activityId) {
  const url = `${BASE_URL}/api/v1/activity/${encodeURIComponent(activityId)}`;
  const response = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: basicAuthHeader(apiKey) },
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`delete failed: ${response.status} ${response.statusText}`);
  }
}

/**
 * Download the original file intervals.icu stored for an activity (gzipped or
 * not). Returns null when the endpoint is not available, so the check reports
 * that instead of failing on it.
 */
async function downloadOriginal(apiKey, activityId) {
  const url = `${BASE_URL}/api/v1/activity/${encodeURIComponent(activityId)}/file`;
  const response = await fetch(url, { headers: { Authorization: basicAuthHeader(apiKey) } });
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
}

/** Upload the force-curve fixture, check the curves came through, delete it. */
async function forceCurveLeg(athleteId, apiKey) {
  let activityId = null;
  try {
    activityId = await uploadFixture(athleteId, apiKey, `virtualrow-contract-curves-${Date.now()}`, CURVE_FIXTURE);
    console.log(`force-curve upload ok: activity id ${activityId}`);
    const original = await downloadOriginal(apiKey, activityId);
    if (!original) {
      console.warn('force-curve check: original file download not available, upload accepted only');
    } else if (!original.includes(RITA_APPLICATION_ID)) {
      throw new Error('the stored original file lost the rowing standard developer fields');
    } else {
      console.log(`force-curve check ok: stored original keeps the rowing standard fields (${original.length} bytes)`);
    }
  } finally {
    if (activityId) {
      try {
        await deleteActivity(apiKey, activityId);
        console.log(`delete ok: activity id ${activityId}`);
      } catch (err) {
        console.warn(`cleanup: could not delete activity ${activityId}: ${safeErrorMessage(err)}`);
      }
    }
  }
}

/** GET a JSON resource under /api/v1/activity/{id}; null when it is not there. */
async function getActivityJson(apiKey, activityId, suffix = '') {
  const url = `${BASE_URL}/api/v1/activity/${encodeURIComponent(activityId)}${suffix}`;
  const response = await fetch(url, { headers: { Authorization: basicAuthHeader(apiKey) } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GET activity${suffix} failed: ${response.status} ${response.statusText}`);
  return response.json();
}

/** The laps (distance m, elapsed s) in a FIT file, read with Garmin's decoder. */
async function fitLaps(bytes) {
  const { Decoder, Stream } = await import('@garmin/fitsdk');
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  const { messages } = decoder.read();
  return (messages.lapMesgs ?? []).map((lap) => ({
    distance: Math.round(lap.totalDistance ?? 0),
    elapsedSeconds: Math.round(lap.totalElapsedTime ?? 0),
  }));
}

/** Upload the race row under the app's name for it, read it back, delete it. */
async function raceRowLeg(athleteId, apiKey) {
  const expected = JSON.parse(readFileSync(RACE_EXPECT, 'utf8'));
  let activityId = null;
  try {
    activityId = await uploadFixture(athleteId, apiKey, `virtualrow-contract-race-${Date.now()}`, RACE_FIXTURE, expected.name);
    console.log(`race-row upload ok: activity id ${activityId}`);
    const activity = await getActivityJson(apiKey, activityId);
    const original = await downloadOriginal(apiKey, activityId);
    const storedLaps = original ? await fitLaps(original) : null;
    if (!storedLaps) console.warn('race-row check: original file download not available, laps not read back');
    const problems = raceRowProblems(expected, activity, storedLaps);
    if (problems.length > 0) {
      throw new Error(`race row does not read back as rowed:\n- ${problems.join('\n- ')}`);
    }
    const race = expected.laps[expected.raceLap];
    console.log(
      `race-row check ok: "${activity.name}", ${activity.icu_lap_count ?? 'n/a'} laps on the account, ` +
        `race lap ${race.distance} m in ${race.elapsedSeconds} s kept in the stored file`,
    );
  } finally {
    if (activityId) {
      try {
        await deleteActivity(apiKey, activityId);
        console.log(`delete ok: activity id ${activityId}`);
      } catch (err) {
        console.warn(`cleanup: could not delete activity ${activityId}: ${safeErrorMessage(err)}`);
      }
    }
  }
}

/**
 * What differs between the laps a file should carry and the laps read back:
 * distance to 1 m, time to 1 s (the read-back rounds to whole seconds).
 */
function fullCaptureLapProblems(expected, storedLaps, lapCount) {
  const problems = [];
  if (lapCount !== undefined && lapCount !== null && lapCount !== expected.laps.length) {
    problems.push(`intervals.icu counted ${lapCount} laps, expected ${expected.laps.length}`);
  }
  if (!storedLaps) return problems;
  if (storedLaps.length !== expected.laps.length) {
    problems.push(`stored file has ${storedLaps.length} laps, expected ${expected.laps.length}`);
    return problems;
  }
  expected.laps.forEach((lap, i) => {
    const got = storedLaps[i];
    if (Math.abs(got.distance - lap.distance) > 1) problems.push(`lap ${i + 1}: ${got.distance} m, expected ${lap.distance} m`);
    if (Math.abs(got.elapsedSeconds - lap.elapsedSeconds) > 1) problems.push(`lap ${i + 1}: ${got.elapsedSeconds} s, expected ${lap.elapsedSeconds} s`);
  });
  return problems;
}

/** Upload the full-capture row, read laps and streams back, delete it (or keep it). */
async function fullCaptureLeg(athleteId, apiKey) {
  const expected = JSON.parse(readFileSync(FULL_EXPECT, 'utf8'));
  const keep = process.env.INTERVALS_ICU_CONTRACT_KEEP_FULL === '1';
  let activityId = null;
  try {
    activityId = await uploadFixture(athleteId, apiKey, `virtualrow-contract-full-${Date.now()}`, FULL_FIXTURE, 'VirtualRow full data capture check');
    console.log(`full-capture upload ok: activity id ${activityId}`);
    const activity = await getActivityJson(apiKey, activityId);
    const original = await downloadOriginal(apiKey, activityId);
    const storedLaps = original ? await fitLaps(original) : null;
    if (!storedLaps) console.warn('full-capture check: original file download not available, laps not read back');
    const problems = fullCaptureLapProblems(expected, storedLaps, activity?.icu_lap_count);
    if (original && !original.includes(RITA_APPLICATION_ID)) problems.push('the stored original lost the rowing standard fields');
    if (problems.length > 0) throw new Error(`full-capture row does not read back as written:\n- ${problems.join('\n- ')}`);
    const streams = await getActivityJson(apiKey, activityId, '/streams.json').catch(() => null);
    const types = Array.isArray(streams) ? streams.map((st) => st.type).filter(Boolean) : [];
    console.log(
      `full-capture check ok: ${activity?.icu_lap_count ?? 'n/a'} laps, ${expected.strokeRecords} stroke records sent; ` +
        `streams: ${types.length > 0 ? types.join(', ') : 'n/a'}`,
    );
    if (keep) console.log(`kept for the screenshot: ${BASE_URL}/activities/${activityId}`);
  } finally {
    if (activityId && !keep) {
      try {
        await deleteActivity(apiKey, activityId);
        console.log(`delete ok: activity id ${activityId}`);
      } catch (err) {
        console.warn(`cleanup: could not delete activity ${activityId}: ${safeErrorMessage(err)}`);
      }
    }
  }
}

/** An authenticated JSON call under /api/v1/activity/{id}. */
function activityRequest(apiKey) {
  return async (method, activityId, body) => {
    const url = `${BASE_URL}/api/v1/activity/${encodeURIComponent(activityId)}`;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: basicAuthHeader(apiKey),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`${method} activity failed: ${response.status} ${response.statusText}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

/** #1761 / #1762 — a computed estimate lands in its activity field. */
async function activityFieldsLeg(athleteId, apiKey) {
  let activityId = null;
  try {
    activityId = await uploadFixture(athleteId, apiKey, `virtualrow-contract-fields-${Date.now()}`);
    const problems = await runActivityFieldsContract({
      athlete: athleteRequest(athleteId, apiKey),
      activity: activityRequest(apiKey),
      activityId,
      log: (line) => console.log(line),
    });
    if (problems.length > 0) throw new Error(`activity fields:\n- ${problems.join('\n- ')}`);
    console.log('activity fields ok: the VO2max field value was stored and read back');
  } finally {
    if (activityId) {
      try {
        await deleteActivity(apiKey, activityId);
        console.log(`delete ok: activity id ${activityId}`);
      } catch (err) {
        console.warn(`cleanup: could not delete activity ${activityId}: ${safeErrorMessage(err)}`);
      }
    }
  }
}

/** An authenticated JSON call under /api/v1/athlete/{id}, for the workout leg. */
function athleteRequest(athleteId, apiKey) {
  return async (method, path, body) => {
    const url = `${BASE_URL}/api/v1/athlete/${encodeURIComponent(athleteId)}${path}`;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: basicAuthHeader(apiKey),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`${method} events failed: ${response.status} ${response.statusText} — ${text.slice(0, 200)}`);
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

async function main() {
  if (process.env.INTERVALS_ICU_CONTRACT_CHECK !== '1') {
    console.log('skipped: set INTERVALS_ICU_CONTRACT_CHECK=1 to enable');
    return 0;
  }

  const apiKey = process.env.INTERVALS_ICU_TEST_API_KEY;
  const athleteId = process.env.INTERVALS_ICU_TEST_ATHLETE_ID;
  if (!apiKey) throw new Error('INTERVALS_ICU_TEST_API_KEY is required when INTERVALS_ICU_CONTRACT_CHECK=1');
  if (!athleteId) throw new Error('INTERVALS_ICU_TEST_ATHLETE_ID is required when INTERVALS_ICU_CONTRACT_CHECK=1');

  const externalId = `virtualrow-contract-${Date.now()}`;
  let activityId = null;
  try {
    activityId = await uploadFixture(athleteId, apiKey, externalId);
    console.log(`upload ok: activity id ${activityId}`);
  } finally {
    if (activityId) {
      try {
        await deleteActivity(apiKey, activityId);
        console.log(`delete ok: activity id ${activityId}`);
      } catch (err) {
        // Cleanup failure is worth surfacing but not worth clobbering the
        // upload result the caller cares about.
        console.warn(`cleanup: could not delete activity ${activityId}: ${safeErrorMessage(err)}`);
      }
    }
  }

  // #1137 — force curves in the FIT survive the upload.
  await forceCurveLeg(athleteId, apiKey);

  // #1410 (RR-13) FR5 — a race row keeps its name and its race lap.
  await raceRowLeg(athleteId, apiKey);

  // #1714 AC6 — a whole PM5 row: stroke records, PM5 laps, hrv, device_info.
  await fullCaptureLeg(athleteId, apiKey);

  // #1761 / #1762 — computed estimates land in a custom activity field.
  await activityFieldsLeg(athleteId, apiKey);

  // #1139 FR6 — the predefined test workout round trip.
  const workout = JSON.parse(readFileSync(WORKOUT_FIXTURE, 'utf8'));
  const problems = await runRv20WorkoutContract(
    workout,
    athleteRequest(athleteId, apiKey),
    (line) => console.log(line),
  );
  if (problems.length > 0) {
    throw new Error(`RV-20 workout_doc does not match the fixture:\n- ${problems.join('\n- ')}`);
  }
  console.log('workout contract ok: RV-20 workout_doc matches the fixture');

  // #1674 AC9 — a training plan's sessions: upsert, targets, bulk delete.
  const planProblems = await runPlanContract(
    JSON.parse(readFileSync(PLAN_FIXTURE, 'utf8')),
    athleteRequest(athleteId, apiKey),
    (line) => console.log(line),
  );
  if (planProblems.length > 0) {
    throw new Error(`training-plan push does not match the fixture:\n- ${planProblems.join('\n- ')}`);
  }
  console.log('plan contract ok: upsert, workout_doc targets and bulk delete match');
  return 0;
}

try {
  process.exit(await main());
} catch (err) {
  console.error(`contract check failed: ${safeErrorMessage(err)}`);
  process.exit(1);
}
