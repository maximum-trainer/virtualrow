// #1337 (RV-25b) — opt-in rankings per standard piece, by age band and weight
// class, validated server-side against the uploaded 1 Hz stream (FR3).
//
// The Worker recomputes the best effort from the stream with the same pure
// code the app uses for PBs (#1144 `bestEfforts.ts`), so a submitted time the
// stream doesn't back is refused and nothing is stored.
import { STANDARD_PIECES, bestEffortsOf, type PieceId, type StreamPoint } from '../../../src/lib/domain/bestEfforts';

export type Sex = 'M' | 'F';
export type WeightClass = 'lightweight' | 'heavyweight';

const AGE_BANDS = ['U19', '19-29', '30-39', '40-49', '50-59', '60-69', '70-79', '80-89', '90+'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

/** Concept2 bands, by age in the calendar year the piece was rowed. */
export const ageBand = (birthYear: number, achievedAtMs: number): AgeBand => {
  const age = new Date(achievedAtMs).getUTCFullYear() - birthYear;
  if (age < 19) return 'U19';
  if (age >= 90) return '90+';
  if (age <= 29) return '19-29';
  const decade = Math.floor(age / 10) * 10;
  return `${decade}-${decade + 9}` as AgeBand;
};

/** Concept2: lightweight men <= 75 kg, women <= 61.5 kg. */
export const weightClass = (sex: Sex, weightKg: number): WeightClass =>
  weightKg <= (sex === 'M' ? 75 : 61.5) ? 'lightweight' : 'heavyweight';

const PIECE_IDS = new Set<string>(STANDARD_PIECES.map((p) => p.id));
const isPieceId = (v: unknown): v is PieceId => typeof v === 'string' && PIECE_IDS.has(v);
const pieceOf = (id: PieceId) => STANDARD_PIECES.find((p) => p.id === id)!;

/**
 * FR3 "impossible pace": faster than any human has rowed. The floors sit
 * under the open world records (2k 5:35.8, 500 m 1:07.9, 100 m ~13.9 s,
 * 30 min ~10.4 km) with a few per cent of slack.
 */
const MAX_AVERAGE_SPEED_MPS: Record<PieceId, number> = {
  '100m': 7.8, '500m': 7.6, '1k': 6.6, '2k': 6.2, '5k': 5.8, '6k': 5.8, '10k': 5.7, half: 5.6, '30min': 5.9, '60min': 5.6,
};
/** No 1 Hz sample-to-sample step may be faster than this (a sprint start peaks well under it). */
const MAX_STEP_SPEED_MPS = 9;
/** A distance piece may differ from the stream's own best by this much; a time piece by this many metres. */
const SECONDS_TOLERANCE = 0.5;
const METRES_TOLERANCE = 2;
const MAX_STREAM_POINTS = 4 * 3600 + 600;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

type Reject = { ok: false; status: number; error: string };
const reject = (status: number, error: string): Reject => ({ ok: false, status, error });

/** FR3: monotonic time and distance, sensible spacing, no impossible step. */
export const checkStream = (raw: unknown): { ok: true; points: StreamPoint[] } | Reject => {
  if (!Array.isArray(raw) || raw.length < 2) return reject(400, 'stream-required');
  if (raw.length > MAX_STREAM_POINTS) return reject(413, 'stream-too-long');
  const points: StreamPoint[] = [];
  for (const p of raw) {
    const t = (p as { t?: unknown })?.t;
    const d = (p as { d?: unknown })?.d;
    if (typeof t !== 'number' || typeof d !== 'number' || !Number.isFinite(t) || !Number.isFinite(d) || t < 0 || d < 0) {
      return reject(400, 'stream-point-invalid');
    }
    const last = points[points.length - 1];
    if (last) {
      if (t <= last.t || d < last.distance) return reject(422, 'stream-not-monotonic');
      if ((d - last.distance) / (t - last.t) > MAX_STEP_SPEED_MPS) return reject(422, 'impossible-pace');
    }
    points.push({ t, distance: d });
  }
  return { ok: true, points };
};

export interface VerifiedEffort {
  pieceId: PieceId;
  seconds: number;
  metres: number;
}

/** FR3: recompute the piece from the stream and hold the claim to it. */
export const verifyEffort = (body: Record<string, unknown>): { ok: true; effort: VerifiedEffort } | Reject => {
  const pieceId = body['pieceId'];
  if (!isPieceId(pieceId)) return reject(400, 'unknown-piece');
  const stream = checkStream(body['stream']);
  if (!stream.ok) return stream;
  const piece = pieceOf(pieceId);
  const best = bestEffortsOf(stream.points).find((e) => e.pieceId === pieceId);
  if (!best) return reject(422, 'stream-too-short-for-piece');
  if (piece.kind === 'distance') {
    const claimed = body['seconds'];
    if (typeof claimed !== 'number' || !Number.isFinite(claimed) || claimed <= 0) return reject(400, 'seconds-required');
    if (Math.abs(claimed - best.seconds) > SECONDS_TOLERANCE) return reject(422, 'time-does-not-match-stream');
    if (piece.amount / best.seconds > MAX_AVERAGE_SPEED_MPS[pieceId]) return reject(422, 'impossible-pace');
    return { ok: true, effort: { pieceId, seconds: best.seconds, metres: piece.amount } };
  }
  const claimed = body['metres'];
  if (typeof claimed !== 'number' || !Number.isFinite(claimed) || claimed <= 0) return reject(400, 'metres-required');
  if (Math.abs(claimed - best.metres) > METRES_TOLERANCE) return reject(422, 'distance-does-not-match-stream');
  if (best.metres / piece.amount > MAX_AVERAGE_SPEED_MPS[pieceId]) return reject(422, 'impossible-pace');
  return { ok: true, effort: { pieceId, seconds: piece.amount, metres: best.metres } };
};

const readJson = async (request: Request): Promise<Record<string, unknown> | Reject> => {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return reject(413, 'too-large');
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : reject(400, 'invalid-json');
  } catch {
    return reject(400, 'invalid-json');
  }
};
const isReject = (v: unknown): v is Reject => !!v && typeof v === 'object' && (v as { ok?: unknown }).ok === false;
const fail = (r: Reject) => Response.json({ error: r.error }, { status: r.status });

interface Member {
  display_name: string;
  birth_year: number | null;
  sex: Sex | null;
  weight_kg: number | null;
}

const member = (db: D1Database, userId: string) =>
  db
    .prepare(
      `SELECT m.display_name, p.birth_year, p.sex, p.weight_kg FROM ranking_members m
       LEFT JOIN user_profile p ON p.user_id = m.user_id WHERE m.user_id = ?`,
    )
    .bind(userId)
    .first<Member>();

export async function getMembership(db: D1Database, userId: string): Promise<Response> {
  const m = await member(db, userId);
  if (!m) return Response.json({ error: 'not-opted-in' }, { status: 404 });
  return Response.json({ displayName: m.display_name, birthYear: m.birth_year, sex: m.sex, weightKg: m.weight_kg });
}

/** FR2 + FR4: opt in (or update), with the profile fields and a public display name. */
export async function putMembership(db: D1Database, userId: string, request: Request, now: number): Promise<Response> {
  const body = await readJson(request);
  if (isReject(body)) return fail(body);
  const displayName = typeof body['displayName'] === 'string' ? body['displayName'].trim() : '';
  const birthYear = body['birthYear'];
  const sex = body['sex'];
  const weightKg = body['weightKg'];
  const thisYear = new Date(now).getUTCFullYear();
  if (displayName.length < 1 || displayName.length > 40) return fail(reject(400, 'display-name-1-40'));
  if (typeof birthYear !== 'number' || !Number.isInteger(birthYear) || birthYear < thisYear - 110 || birthYear > thisYear - 8) {
    return fail(reject(400, 'birth-year-invalid'));
  }
  if (sex !== 'M' && sex !== 'F') return fail(reject(400, 'sex-invalid'));
  if (typeof weightKg !== 'number' || !Number.isFinite(weightKg) || weightKg < 25 || weightKg > 250) return fail(reject(400, 'weight-invalid'));
  await db.batch([
    db
      .prepare(
        `INSERT INTO user_profile (user_id, birth_year, sex, weight_kg, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET birth_year = excluded.birth_year, sex = excluded.sex,
           weight_kg = excluded.weight_kg, updated_at = excluded.updated_at`,
      )
      .bind(userId, birthYear, sex, weightKg, now),
    db
      .prepare(
        `INSERT INTO ranking_members (user_id, display_name, opted_in_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at`,
      )
      .bind(userId, displayName, now, now),
  ]);
  return Response.json({ displayName, birthYear, sex, weightKg });
}

/** FR4: leaving removes the membership and every entry. */
export async function deleteMembership(db: D1Database, userId: string): Promise<Response> {
  await db.batch([
    db.prepare('DELETE FROM ranking_entries WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM ranking_members WHERE user_id = ?').bind(userId),
  ]);
  return new Response(null, { status: 204 });
}

/** FR3: submit a piece; stored only when the stream backs it, and only if it beats the rower's best. */
export async function submitEntry(db: D1Database, userId: string, request: Request, now: number): Promise<Response> {
  const m = await member(db, userId);
  if (!m || m.birth_year === null || m.sex === null || m.weight_kg === null) {
    return Response.json({ error: 'not-opted-in' }, { status: 403 });
  }
  const body = await readJson(request);
  if (isReject(body)) return fail(body);
  const achievedAt = typeof body['achievedAt'] === 'number' && Number.isFinite(body['achievedAt']) ? body['achievedAt'] : now;
  if (achievedAt > now + 60_000) return fail(reject(400, 'achieved-in-future'));
  const verified = verifyEffort(body);
  if (!verified.ok) return fail(verified);
  const { effort } = verified;
  const band = ageBand(m.birth_year, achievedAt);
  const cls = weightClass(m.sex, m.weight_kg);
  const distance = pieceOf(effort.pieceId).kind === 'distance';
  // Keep the better of the stored and the new effort.
  await db
    .prepare(
      `INSERT INTO ranking_entries (user_id, piece_id, seconds, metres, sex, age_band, weight_class, achieved_at, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, piece_id) DO UPDATE SET seconds = excluded.seconds, metres = excluded.metres, sex = excluded.sex,
         age_band = excluded.age_band, weight_class = excluded.weight_class, achieved_at = excluded.achieved_at,
         submitted_at = excluded.submitted_at
       WHERE ${distance ? 'excluded.seconds < ranking_entries.seconds' : 'excluded.metres > ranking_entries.metres'}`,
    )
    .bind(userId, effort.pieceId, effort.seconds, effort.metres, m.sex, band, cls, achievedAt, now)
    .run();
  return Response.json({ ...effort, ageBand: band, weightClass: cls }, { status: 201 });
}

const TABLE_LIMIT = 100;

/** Public table: one piece, one sex, one age band, one weight class. */
export async function getTable(db: D1Database, url: URL): Promise<Response> {
  const piece = url.searchParams.get('piece');
  const sex = url.searchParams.get('sex');
  const age = url.searchParams.get('age');
  const cls = url.searchParams.get('class');
  if (!isPieceId(piece) || (sex !== 'M' && sex !== 'F') || !(AGE_BANDS as readonly string[]).includes(age ?? '') || (cls !== 'lightweight' && cls !== 'heavyweight')) {
    return Response.json({ error: 'expected piece, sex (M|F), age band and class (lightweight|heavyweight)' }, { status: 400 });
  }
  const distance = pieceOf(piece).kind === 'distance';
  const { results } = await db
    .prepare(
      `SELECT m.display_name, e.seconds, e.metres, e.achieved_at FROM ranking_entries e
       JOIN ranking_members m ON m.user_id = e.user_id
       WHERE e.piece_id = ? AND e.sex = ? AND e.age_band = ? AND e.weight_class = ?
       ORDER BY ${distance ? 'e.seconds ASC' : 'e.metres DESC'}, e.achieved_at ASC LIMIT ${TABLE_LIMIT}`,
    )
    .bind(piece, sex, age, cls)
    .all<{ display_name: string; seconds: number; metres: number; achieved_at: number }>();
  return Response.json({
    piece,
    sex,
    age,
    class: cls,
    entries: results.map((r, i) => ({ rank: i + 1, displayName: r.display_name, seconds: r.seconds, metres: r.metres, achievedAt: r.achieved_at })),
  });
}
