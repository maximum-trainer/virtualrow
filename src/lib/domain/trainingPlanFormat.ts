// #1674 FR1/FR1a — the `.plan` training-plan format: one plain-text file per
// plan under `training-plans/`, written in any text editor, parsed here into
// a typed plan. Line based, no JSON or YAML:
//
//   id: 2k-beginner                 header: `key: value` lines
//   name: First 2k
//   distance: 2k                    2k | 5k | 6k | 10k | half | marathon
//   level: beginner                 beginner | intermediate | advanced
//   weeks: 8
//   sessions-per-week: 3
//   description: Build to a confident first 2k test.
//
//   # Week 1                        a week
//   ## Session 1: Steady state      a session in it
//   - 10m warmup @18-20spm Z1 pace +25
//   4x                              a repeat block: the indented steps under it
//     - 3m work @24spm Z3 pace +8
//     - 2m rest @18spm Z1
//   - 5m cooldown                   // comments run to the end of the line
//
// A step is `- <length> <kind> [targets]`:
//   length   10m (minutes), 90s, 1m30s, 1h, 500mtr (metres), 2km
//   kind     warmup | work | rest | cooldown
//   targets  any of: stroke rate `@20-22spm` / `@20spm`, heart-rate zone
//            `Z2` / `Z2-Z3`, and pace against the athlete's benchmark 2 km
//            split: `pace 2k` (at it), `pace +8` (8 s/500 m slower),
//            `pace -2`, or a band `pace +6..+10`.
//
// Pure, framework-free: the parser, the canonical printer (print → parse is
// the identity) and the validator, reporting the line of every problem.

export const PLAN_DISTANCES = ['2k', '5k', '6k', '10k', 'half', 'marathon'] as const;
export type PlanDistance = (typeof PLAN_DISTANCES)[number];
export const PLAN_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type PlanLevel = (typeof PLAN_LEVELS)[number];
export const STEP_KINDS = ['warmup', 'work', 'rest', 'cooldown'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export const DISTANCE_LABELS: Record<PlanDistance, string> = {
  '2k': '2 km',
  '5k': '5 km',
  '6k': '6 km',
  '10k': '10 km',
  half: 'Half marathon',
  marathon: 'Marathon',
};
export const LEVEL_LABELS: Record<PlanLevel, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

/** Validator limits (AC1). */
export const RATE_RANGE = { min: 16, max: 40 } as const;
export const ZONE_RANGE = { min: 1, max: 5 } as const;
export const PACE_OFFSET_LIMIT = 60;
const MAX_REPS = 50;
const MAX_WEEKS = 52;
const MAX_SESSIONS = 7;

export interface Band {
  readonly min: number;
  readonly max: number;
}

export interface StepTargets {
  /** Strokes per minute. */
  readonly rate?: Band;
  /** Heart-rate zones, 1-based. */
  readonly hrZone?: Band;
  /** Seconds per 500 m slower (+) or faster (−) than the benchmark 2 km split. */
  readonly pace?: Band;
}

export type StepLength = { readonly seconds: number } | { readonly metres: number };

export interface PlanStep {
  readonly type: 'step';
  readonly kind: StepKind;
  readonly length: StepLength;
  readonly targets: StepTargets;
}

export interface PlanRepeat {
  readonly type: 'repeat';
  readonly reps: number;
  readonly steps: readonly PlanStep[];
}

export type PlanItem = PlanStep | PlanRepeat;

export interface PlanSession {
  readonly number: number;
  readonly title: string;
  readonly items: readonly PlanItem[];
}

export interface PlanWeek {
  readonly number: number;
  readonly sessions: readonly PlanSession[];
}

export interface TrainingPlan {
  readonly id: string;
  readonly name: string;
  readonly distance: PlanDistance;
  readonly level: PlanLevel;
  readonly weeks: number;
  readonly sessionsPerWeek: number;
  readonly description: string;
  readonly schedule: readonly PlanWeek[];
}

export interface PlanProblem {
  /** 1-based line in the file; 0 for the file as a whole. */
  readonly line: number;
  readonly message: string;
}

export type PlanParse =
  | { readonly ok: true; readonly plan: TrainingPlan }
  | { readonly ok: false; readonly problems: readonly PlanProblem[] };

const isIn = <T extends string>(list: readonly T[], v: string): v is T => list.some((x) => x === v);

/** "10m", "90s", "1m30s", "1h" → seconds; "500mtr", "2km" → metres. */
export const parseLength = (token: string): StepLength | null => {
  const metres = /^(\d+)mtr$/.exec(token);
  if (metres?.[1]) return Number(metres[1]) > 0 ? { metres: Number(metres[1]) } : null;
  const km = /^(\d+(?:\.\d+)?)km$/.exec(token);
  if (km?.[1]) return Number(km[1]) > 0 ? { metres: Math.round(Number(km[1]) * 1000) } : null;
  const time = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(token);
  if (!time || token === '') return null;
  const seconds = Number(time[1] ?? 0) * 3600 + Number(time[2] ?? 0) * 60 + Number(time[3] ?? 0);
  return seconds > 0 ? { seconds } : null;
};

export const printLength = (length: StepLength): string => {
  if ('metres' in length) return `${length.metres}mtr`;
  const h = Math.floor(length.seconds / 3600);
  const m = Math.floor((length.seconds % 3600) / 60);
  const s = length.seconds % 60;
  return `${h > 0 ? `${h}h` : ''}${m > 0 ? `${m}m` : ''}${s > 0 ? `${s}s` : ''}`;
};

const band = (min: number, max: number): Band => ({ min: Math.min(min, max), max: Math.max(min, max) });

const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '+0');

const printPace = (p: Band): string => (p.min === p.max ? (p.min === 0 ? 'pace 2k' : `pace ${signed(p.min)}`) : `pace ${signed(p.min)}..${signed(p.max)}`);

/** Parse a pace operand: "2k", "+8", "-2", "2k+8", "2k-2", "+6..+10". */
const parsePace = (token: string): Band | null => {
  const one = (t: string): number | null => {
    const m = /^(?:2k)?([+-]\d+)?$/.exec(t);
    if (!m || t === '') return null;
    return m[1] ? Number(m[1]) : 0;
  };
  const parts = token.split('..');
  if (parts.length === 1) {
    const v = one(parts[0] ?? '');
    return v === null ? null : band(v, v);
  }
  if (parts.length !== 2) return null;
  const a = one(parts[0] ?? '');
  const b = one(parts[1] ?? '');
  return a === null || b === null ? null : band(a, b);
};

const KIND_ORDER: readonly (keyof StepTargets)[] = ['rate', 'hrZone', 'pace'];

export const printStep = (step: PlanStep): string => {
  const t = step.targets;
  const parts = [printLength(step.length), step.kind];
  if (t.rate) parts.push(t.rate.min === t.rate.max ? `@${t.rate.min}spm` : `@${t.rate.min}-${t.rate.max}spm`);
  if (t.hrZone) parts.push(t.hrZone.min === t.hrZone.max ? `Z${t.hrZone.min}` : `Z${t.hrZone.min}-Z${t.hrZone.max}`);
  if (t.pace) parts.push(printPace(t.pace));
  return `- ${parts.join(' ')}`;
};

/** Parse "- 10m work @20-22spm Z2 pace +8" (the leading "- " already checked). */
const parseStep = (body: string, line: number, problems: PlanProblem[]): PlanStep | null => {
  const tokens = body.trim().split(/\s+/).filter((t) => t !== '');
  const [lenTok, kindTok, ...rest] = tokens;
  const length = lenTok ? parseLength(lenTok) : null;
  if (!length) {
    problems.push({ line, message: `step needs a length first (10m, 90s, 500mtr, 2km), got "${lenTok ?? ''}"` });
    return null;
  }
  if (!kindTok || !isIn(STEP_KINDS, kindTok)) {
    problems.push({ line, message: `step kind must be one of ${STEP_KINDS.join(', ')}, got "${kindTok ?? ''}"` });
    return null;
  }
  let rate: Band | undefined;
  let hrZone: Band | undefined;
  let pace: Band | undefined;
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i] ?? '';
    const r = /^@(\d+)(?:-(\d+))?spm$/.exec(tok);
    const z = /^Z(\d)(?:-Z(\d))?$/i.exec(tok);
    if (r?.[1]) {
      if (rate) problems.push({ line, message: 'stroke rate given twice' });
      rate = band(Number(r[1]), Number(r[2] ?? r[1]));
    } else if (z?.[1]) {
      if (hrZone) problems.push({ line, message: 'heart-rate zone given twice' });
      hrZone = band(Number(z[1]), Number(z[2] ?? z[1]));
    } else if (tok === 'pace') {
      const operand = rest[i + 1];
      const p = operand ? parsePace(operand) : null;
      if (!p) {
        problems.push({ line, message: `pace needs "2k", "+8", "-2" or "+6..+10" after it, got "${operand ?? ''}"` });
        return null;
      }
      if (pace) problems.push({ line, message: 'pace given twice' });
      pace = p;
      i++;
    } else {
      problems.push({ line, message: `unknown target "${tok}" (use @20-22spm, Z2 or pace +8)` });
      return null;
    }
  }
  const targets: StepTargets = {
    ...(rate ? { rate } : {}),
    ...(hrZone ? { hrZone } : {}),
    ...(pace ? { pace } : {}),
  };
  return { type: 'step', kind: kindTok, length, targets };
};

const HEADER_KEYS = ['id', 'name', 'distance', 'level', 'weeks', 'sessions-per-week', 'description'] as const;
type HeaderKey = (typeof HEADER_KEYS)[number];

interface DraftSession {
  number: number;
  title: string;
  line: number;
  items: PlanItem[];
  open: { reps: number; steps: PlanStep[]; line: number } | null;
}
interface DraftWeek {
  number: number;
  line: number;
  sessions: DraftSession[];
}

const closeRepeat = (s: DraftSession, problems: PlanProblem[]): void => {
  if (!s.open) return;
  if (s.open.steps.length === 0) problems.push({ line: s.open.line, message: `${s.open.reps}x has no indented steps under it` });
  else s.items.push({ type: 'repeat', reps: s.open.reps, steps: s.open.steps });
  s.open = null;
};

/** Parse a `.plan` file and validate it (AC1). */
export const parsePlan = (text: string): PlanParse => {
  const problems: PlanProblem[] = [];
  const header = new Map<HeaderKey, { value: string; line: number }>();
  const weeks: DraftWeek[] = [];
  let week: DraftWeek | null = null;
  let session: DraftSession | null = null;

  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = i + 1;
    const noComment = raw.replace(/\/\/.*$/, '');
    if (noComment.trim() === '') return;
    const indented = /^\s+/.test(noComment);
    const content = noComment.trim();

    const weekHead = /^#\s+Week\s+(\d+)\s*$/i.exec(content);
    const sessionHead = /^##\s+Session\s+(\d+)\s*:\s*(.+)$/i.exec(content);
    if (weekHead?.[1]) {
      if (session) closeRepeat(session, problems);
      session = null;
      week = { number: Number(weekHead[1]), line, sessions: [] };
      weeks.push(week);
      return;
    }
    if (sessionHead?.[1] && sessionHead[2]) {
      if (!week) {
        problems.push({ line, message: 'session before any "# Week N" heading' });
        return;
      }
      if (session) closeRepeat(session, problems);
      session = { number: Number(sessionHead[1]), title: sessionHead[2].trim(), line, items: [], open: null };
      week.sessions.push(session);
      return;
    }
    if (content.startsWith('#')) {
      problems.push({ line, message: `headings are "# Week N" and "## Session N: Title", got "${content}"` });
      return;
    }
    if (!week) {
      const kv = /^([a-z-]+)\s*:\s*(.*)$/.exec(content);
      if (!kv?.[1]) {
        problems.push({ line, message: `header lines are "key: value", got "${content}"` });
        return;
      }
      const key = kv[1];
      if (!isIn(HEADER_KEYS, key)) {
        problems.push({ line, message: `unknown header "${key}" (expected ${HEADER_KEYS.join(', ')})` });
        return;
      }
      if (header.has(key)) problems.push({ line, message: `header "${key}" given twice` });
      header.set(key, { value: (kv[2] ?? '').trim(), line });
      return;
    }
    if (!session) {
      problems.push({ line, message: 'step before any "## Session N: Title" heading' });
      return;
    }
    const reps = /^(\d+)x$/.exec(content);
    if (reps?.[1]) {
      closeRepeat(session, problems);
      const n = Number(reps[1]);
      if (n < 2 || n > MAX_REPS) problems.push({ line, message: `repeat count must be 2–${MAX_REPS}, got ${n}` });
      session.open = { reps: n, steps: [], line };
      return;
    }
    if (!content.startsWith('- ')) {
      problems.push({ line, message: `steps start with "- ", got "${content}"` });
      return;
    }
    const step = parseStep(content.slice(2), line, problems);
    if (!step) return;
    if (indented && session.open) {
      session.open.steps.push(step);
      return;
    }
    if (indented && !session.open) {
      problems.push({ line, message: 'indented step with no "Nx" repeat above it' });
      return;
    }
    closeRepeat(session, problems);
    session.items.push(step);
  });
  if (session) closeRepeat(session, problems);

  // Header.
  const get = (k: HeaderKey): { value: string; line: number } | undefined => header.get(k);
  for (const k of HEADER_KEYS) if (!get(k)?.value) problems.push({ line: 0, message: `missing header "${k}"` });
  const id = get('id')?.value ?? '';
  if (id && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) problems.push({ line: get('id')?.line ?? 0, message: `id must be lower-case words joined by "-", got "${id}"` });
  const distance = get('distance')?.value ?? '';
  if (distance && !isIn(PLAN_DISTANCES, distance)) problems.push({ line: get('distance')?.line ?? 0, message: `distance must be one of ${PLAN_DISTANCES.join(', ')}` });
  const level = get('level')?.value ?? '';
  if (level && !isIn(PLAN_LEVELS, level)) problems.push({ line: get('level')?.line ?? 0, message: `level must be one of ${PLAN_LEVELS.join(', ')}` });
  const intHeader = (k: 'weeks' | 'sessions-per-week', max: number): number => {
    const v = get(k)?.value ?? '';
    if (v === '') return 0;
    const n = /^\d+$/.test(v) ? Number(v) : NaN;
    if (!(n >= 1 && n <= max)) problems.push({ line: get(k)?.line ?? 0, message: `${k} must be a whole number 1–${max}, got "${v}"` });
    return Number.isFinite(n) ? n : 0;
  };
  const weekCount = intHeader('weeks', MAX_WEEKS);
  const perWeek = intHeader('sessions-per-week', MAX_SESSIONS);

  // Structure (AC1): weeks × sessions consistent, numbering in order.
  if (weekCount > 0 && weeks.length !== weekCount) problems.push({ line: 0, message: `weeks: ${weekCount} but the file has ${weeks.length} "# Week" sections` });
  weeks.forEach((w, wi) => {
    if (w.number !== wi + 1) problems.push({ line: w.line, message: `expected "# Week ${wi + 1}", got Week ${w.number}` });
    if (perWeek > 0 && w.sessions.length !== perWeek) problems.push({ line: w.line, message: `Week ${w.number} has ${w.sessions.length} sessions, sessions-per-week is ${perWeek}` });
    w.sessions.forEach((s, si) => {
      if (s.number !== si + 1) problems.push({ line: s.line, message: `expected "## Session ${si + 1}", got Session ${s.number}` });
      if (s.items.length === 0) problems.push({ line: s.line, message: `Week ${w.number} Session ${s.number} has no steps` });
    });
  });

  // Targets (AC1).
  lines.forEach((raw, i) => {
    const content = raw.replace(/\/\/.*$/, '').trim();
    if (!content.startsWith('- ')) return;
    const scratch: PlanProblem[] = [];
    const step = parseStep(content.slice(2), i + 1, scratch);
    if (!step) return;
    const { rate, hrZone, pace } = step.targets;
    const line = i + 1;
    if (rate && (rate.min < RATE_RANGE.min || rate.max > RATE_RANGE.max)) problems.push({ line, message: `stroke rate must be within ${RATE_RANGE.min}–${RATE_RANGE.max} spm` });
    if (hrZone && (hrZone.min < ZONE_RANGE.min || hrZone.max > ZONE_RANGE.max)) problems.push({ line, message: `heart-rate zone must be Z${ZONE_RANGE.min}–Z${ZONE_RANGE.max}` });
    if (pace && (Math.abs(pace.min) > PACE_OFFSET_LIMIT || Math.abs(pace.max) > PACE_OFFSET_LIMIT)) problems.push({ line, message: `pace offset must be within ±${PACE_OFFSET_LIMIT} s` });
    if ((step.kind === 'work' || step.kind === 'rest') && !rate && !hrZone && !pace) problems.push({ line, message: `a ${step.kind} step needs at least one target (@20-22spm, Z2 or pace +8)` });
  });

  if (problems.length > 0) return { ok: false, problems: [...problems].sort((a, b) => a.line - b.line) };
  return {
    ok: true,
    plan: {
      id,
      name: get('name')?.value ?? '',
      // Both checked above; narrowed again for the type.
      distance: isIn(PLAN_DISTANCES, distance) ? distance : '2k',
      level: isIn(PLAN_LEVELS, level) ? level : 'beginner',
      weeks: weekCount,
      sessionsPerWeek: perWeek,
      description: get('description')?.value ?? '',
      schedule: weeks.map((w) => ({
        number: w.number,
        sessions: w.sessions.map((s) => ({ number: s.number, title: s.title, items: s.items })),
      })),
    },
  };
};

/** The canonical text of a plan: `parsePlan(printPlan(p))` gives `p` back. */
export const printPlan = (plan: TrainingPlan): string => {
  const out = [
    `id: ${plan.id}`,
    `name: ${plan.name}`,
    `distance: ${plan.distance}`,
    `level: ${plan.level}`,
    `weeks: ${plan.weeks}`,
    `sessions-per-week: ${plan.sessionsPerWeek}`,
    `description: ${plan.description}`,
  ];
  for (const w of plan.schedule) {
    out.push('', `# Week ${w.number}`);
    for (const s of w.sessions) {
      out.push(`## Session ${s.number}: ${s.title}`);
      for (const item of s.items) {
        if (item.type === 'step') out.push(printStep(item));
        else {
          out.push(`${item.reps}x`);
          for (const st of item.steps) out.push(`  ${printStep(st)}`);
        }
      }
    }
  }
  return `${out.join('\n')}\n`;
};

/** The steps of a session in rowing order, repeats expanded. */
export const flatSteps = (session: PlanSession): PlanStep[] =>
  session.items.flatMap((item) => (item.type === 'step' ? [item] : Array.from({ length: item.reps }, () => item.steps).flat()));

/** Rough time for a distance step: 2:15 /500 m, an easy steady pace. */
export const SECONDS_PER_METRE_ESTIMATE = 135 / 500;

export const stepSeconds = (step: PlanStep): number =>
  'seconds' in step.length ? step.length.seconds : Math.round(step.length.metres * SECONDS_PER_METRE_ESTIMATE);

export const sessionSeconds = (session: PlanSession): number => flatSteps(session).reduce((sum, s) => sum + stepSeconds(s), 0);

export const weekSeconds = (week: PlanWeek): number => week.sessions.reduce((sum, s) => sum + sessionSeconds(s), 0);

/** Which target kinds a plan uses anywhere (for the target picker). */
export const targetKindsUsed = (plan: TrainingPlan): ReadonlySet<keyof StepTargets> => {
  const used = new Set<keyof StepTargets>();
  for (const w of plan.schedule) for (const s of w.sessions) for (const st of flatSteps(s)) for (const k of KIND_ORDER) if (st.targets[k]) used.add(k);
  return used;
};
