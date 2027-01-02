// #1674 FR1/FR1a — the `.plan` training-plan format: one plain-text file per
// plan in the maximum-trainer/virtualrow-training-plans repository, written in any text editor, parsed here into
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

const RATE_TARGET = /^@(\d+)(?:-(\d+))?spm$/;
const ZONE_TARGET = /^Z(\d)(?:-Z(\d))?$/i;

/** The targets of one step while it is read; each may be given once. */
interface TargetDraft {
  rate?: Band | undefined;
  hrZone?: Band | undefined;
  pace?: Band | undefined;
}

/** `pace <operand>`: the number of tokens used (2), or 0 when the operand is unreadable. */
const readPaceTarget = (operand: string | undefined, draft: TargetDraft, line: number, problems: PlanProblem[]): number => {
  const pace = operand ? parsePace(operand) : null;
  if (!pace) {
    problems.push({ line, message: `pace needs "2k", "+8", "-2" or "+6..+10" after it, got "${operand ?? ''}"` });
    return 0;
  }
  if (draft.pace) problems.push({ line, message: 'pace given twice' });
  draft.pace = pace;
  return 2;
};

/** Reads the target starting at `tokens[i]`: the number of tokens used, or 0 when the step is rejected. */
const readTarget = (tokens: readonly string[], i: number, draft: TargetDraft, line: number, problems: PlanProblem[]): number => {
  const token = tokens[i] ?? '';
  const rate = RATE_TARGET.exec(token);
  if (rate?.[1]) {
    if (draft.rate) problems.push({ line, message: 'stroke rate given twice' });
    draft.rate = band(Number(rate[1]), Number(rate[2] ?? rate[1]));
    return 1;
  }
  const zone = ZONE_TARGET.exec(token);
  if (zone?.[1]) {
    if (draft.hrZone) problems.push({ line, message: 'heart-rate zone given twice' });
    draft.hrZone = band(Number(zone[1]), Number(zone[2] ?? zone[1]));
    return 1;
  }
  if (token === 'pace') return readPaceTarget(tokens[i + 1], draft, line, problems);
  problems.push({ line, message: `unknown target "${token}" (use @20-22spm, Z2 or pace +8)` });
  return 0;
};

/** Every target after a step's kind, or null when one of them is unreadable. */
const readTargets = (tokens: readonly string[], line: number, problems: PlanProblem[]): StepTargets | null => {
  const draft: TargetDraft = {};
  for (let i = 0; i < tokens.length; ) {
    const used = readTarget(tokens, i, draft, line, problems);
    if (used === 0) return null;
    i += used;
  }
  return {
    ...(draft.rate ? { rate: draft.rate } : {}),
    ...(draft.hrZone ? { hrZone: draft.hrZone } : {}),
    ...(draft.pace ? { pace: draft.pace } : {}),
  };
};

/** Parse "- 10m work @20-22spm Z2 pace +8" (the leading "- " already checked). */
const parseStep = (body: string, line: number, problems: PlanProblem[]): PlanStep | null => {
  const [lenTok, kindTok, ...rest] = body.trim().split(/\s+/).filter((t) => t !== '');
  const length = lenTok ? parseLength(lenTok) : null;
  if (!length) {
    problems.push({ line, message: `step needs a length first (10m, 90s, 500mtr, 2km), got "${lenTok ?? ''}"` });
    return null;
  }
  if (!kindTok || !isIn(STEP_KINDS, kindTok)) {
    problems.push({ line, message: `step kind must be one of ${STEP_KINDS.join(', ')}, got "${kindTok ?? ''}"` });
    return null;
  }
  const targets = readTargets(rest, line, problems);
  return targets ? { type: 'step', kind: kindTok, length, targets } : null;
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

interface HeaderEntry {
  value: string;
  line: number;
}
type Header = Map<HeaderKey, HeaderEntry>;

/** What the line-by-line read has gathered so far. */
interface PlanDraft {
  readonly header: Header;
  readonly weeks: DraftWeek[];
  readonly problems: PlanProblem[];
  week: DraftWeek | null;
  session: DraftSession | null;
}

const stripComment = (raw: string): string => raw.replace(/\/\/.*$/, '');

const splitLines = (text: string): string[] => text.replace(/^\uFEFF/, '').split(/\r?\n/);

/** `# Week N`: opens a week. False when the line is not one. */
const readWeekHeading = (d: PlanDraft, content: string, line: number): boolean => {
  const head = /^#\s+Week\s+(\d+)\s*$/i.exec(content);
  if (!head?.[1]) return false;
  if (d.session) closeRepeat(d.session, d.problems);
  d.session = null;
  d.week = { number: Number(head[1]), line, sessions: [] };
  d.weeks.push(d.week);
  return true;
};

/** `## Session N: Title`: opens a session in the current week. False when the line is not one. */
const readSessionHeading = (d: PlanDraft, content: string, line: number): boolean => {
  const head = /^##\s+Session\s+(\d+)\s*:\s*(.+)$/i.exec(content);
  if (!head?.[1] || !head[2]) return false;
  if (!d.week) {
    d.problems.push({ line, message: 'session before any "# Week N" heading' });
    return true;
  }
  if (d.session) closeRepeat(d.session, d.problems);
  d.session = { number: Number(head[1]), title: head[2].trim(), line, items: [], open: null };
  d.week.sessions.push(d.session);
  return true;
};

/** A `key: value` line before the first week. */
const readHeaderLine = (d: PlanDraft, content: string, line: number): void => {
  const kv = /^([a-z-]+)\s*:\s*(.*)$/.exec(content);
  if (!kv?.[1]) {
    d.problems.push({ line, message: `header lines are "key: value", got "${content}"` });
    return;
  }
  const key = kv[1];
  if (!isIn(HEADER_KEYS, key)) {
    d.problems.push({ line, message: `unknown header "${key}" (expected ${HEADER_KEYS.join(', ')})` });
    return;
  }
  if (d.header.has(key)) d.problems.push({ line, message: `header "${key}" given twice` });
  d.header.set(key, { value: (kv[2] ?? '').trim(), line });
};

/** `Nx`: opens a repeat block in the session. False when the line is not one. */
const readRepeatHead = (session: DraftSession, content: string, line: number, problems: PlanProblem[]): boolean => {
  const reps = /^(\d+)x$/.exec(content);
  if (!reps?.[1]) return false;
  closeRepeat(session, problems);
  const n = Number(reps[1]);
  if (n < 2 || n > MAX_REPS) problems.push({ line, message: `repeat count must be 2–${MAX_REPS}, got ${n}` });
  session.open = { reps: n, steps: [], line };
  return true;
};

/** An indented step joins the open repeat; an unindented one closes it and stands alone. */
const addStep = (session: DraftSession, step: PlanStep, indented: boolean, line: number, problems: PlanProblem[]): void => {
  if (indented && session.open) {
    session.open.steps.push(step);
    return;
  }
  if (indented) {
    problems.push({ line, message: 'indented step with no "Nx" repeat above it' });
    return;
  }
  closeRepeat(session, problems);
  session.items.push(step);
};

/** A repeat head or a step, inside a session. */
const readSessionLine = (d: PlanDraft, content: string, indented: boolean, line: number): void => {
  const session = d.session;
  if (!session) {
    d.problems.push({ line, message: 'step before any "## Session N: Title" heading' });
    return;
  }
  if (readRepeatHead(session, content, line, d.problems)) return;
  if (!content.startsWith('- ')) {
    d.problems.push({ line, message: `steps start with "- ", got "${content}"` });
    return;
  }
  const step = parseStep(content.slice(2), line, d.problems);
  if (step) addStep(session, step, indented, line, d.problems);
};

const readLine = (d: PlanDraft, raw: string, line: number): void => {
  const noComment = stripComment(raw);
  const content = noComment.trim();
  if (content === '') return;
  if (readWeekHeading(d, content, line) || readSessionHeading(d, content, line)) return;
  if (content.startsWith('#')) {
    d.problems.push({ line, message: `headings are "# Week N" and "## Session N: Title", got "${content}"` });
    return;
  }
  if (!d.week) readHeaderLine(d, content, line);
  else readSessionLine(d, content, /^\s+/.test(noComment), line);
};

/** Read every line into header entries and weeks of sessions, noting each problem. */
const readPlanLines = (lines: readonly string[], problems: PlanProblem[]): PlanDraft => {
  const d: PlanDraft = { header: new Map(), weeks: [], problems, week: null, session: null };
  lines.forEach((raw, i) => readLine(d, raw, i + 1));
  if (d.session) closeRepeat(d.session, problems);
  return d;
};

interface HeaderFields {
  readonly id: string;
  readonly distance: string;
  readonly level: string;
  readonly weekCount: number;
  readonly perWeek: number;
}

const headerValue = (header: Header, key: HeaderKey): string => header.get(key)?.value ?? '';
const headerLine = (header: Header, key: HeaderKey): number => header.get(key)?.line ?? 0;

/** A header value that, when given, must pass `valid`. */
const checkedHeader = (header: Header, key: HeaderKey, valid: (v: string) => boolean, message: (v: string) => string, problems: PlanProblem[]): string => {
  const value = headerValue(header, key);
  if (value && !valid(value)) problems.push({ line: headerLine(header, key), message: message(value) });
  return value;
};

/** A whole-number header in 1..max; 0 when absent or unreadable. */
const intHeader = (header: Header, key: 'weeks' | 'sessions-per-week', max: number, problems: PlanProblem[]): number => {
  const value = headerValue(header, key);
  if (value === '') return 0;
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(n >= 1 && n <= max)) problems.push({ line: headerLine(header, key), message: `${key} must be a whole number 1–${max}, got "${value}"` });
  return Number.isFinite(n) ? n : 0;
};

const validateHeader = (header: Header, problems: PlanProblem[]): HeaderFields => {
  for (const k of HEADER_KEYS) if (!headerValue(header, k)) problems.push({ line: 0, message: `missing header "${k}"` });
  const id = checkedHeader(header, 'id', (v) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), (v) => `id must be lower-case words joined by "-", got "${v}"`, problems);
  const distance = checkedHeader(header, 'distance', (v) => isIn(PLAN_DISTANCES, v), () => `distance must be one of ${PLAN_DISTANCES.join(', ')}`, problems);
  const level = checkedHeader(header, 'level', (v) => isIn(PLAN_LEVELS, v), () => `level must be one of ${PLAN_LEVELS.join(', ')}`, problems);
  const weekCount = intHeader(header, 'weeks', MAX_WEEKS, problems);
  const perWeek = intHeader(header, 'sessions-per-week', MAX_SESSIONS, problems);
  return { id, distance, level, weekCount, perWeek };
};

const validateWeek = (w: DraftWeek, index: number, perWeek: number, problems: PlanProblem[]): void => {
  if (w.number !== index + 1) problems.push({ line: w.line, message: `expected "# Week ${index + 1}", got Week ${w.number}` });
  if (perWeek > 0 && w.sessions.length !== perWeek) problems.push({ line: w.line, message: `Week ${w.number} has ${w.sessions.length} sessions, sessions-per-week is ${perWeek}` });
  w.sessions.forEach((s, si) => {
    if (s.number !== si + 1) problems.push({ line: s.line, message: `expected "## Session ${si + 1}", got Session ${s.number}` });
    if (s.items.length === 0) problems.push({ line: s.line, message: `Week ${w.number} Session ${s.number} has no steps` });
  });
};

/** Structure (AC1): weeks × sessions consistent, numbering in order. */
const validateStructure = (weeks: readonly DraftWeek[], fields: HeaderFields, problems: PlanProblem[]): void => {
  if (fields.weekCount > 0 && weeks.length !== fields.weekCount) problems.push({ line: 0, message: `weeks: ${fields.weekCount} but the file has ${weeks.length} "# Week" sections` });
  weeks.forEach((w, wi) => validateWeek(w, wi, fields.perWeek, problems));
};

/** Targets (AC1): every value in range, and work and rest steps carry one. */
const targetProblems = (step: PlanStep, line: number): PlanProblem[] => {
  const { rate, hrZone, pace } = step.targets;
  const problems: PlanProblem[] = [];
  if (rate && (rate.min < RATE_RANGE.min || rate.max > RATE_RANGE.max)) problems.push({ line, message: `stroke rate must be within ${RATE_RANGE.min}–${RATE_RANGE.max} spm` });
  if (hrZone && (hrZone.min < ZONE_RANGE.min || hrZone.max > ZONE_RANGE.max)) problems.push({ line, message: `heart-rate zone must be Z${ZONE_RANGE.min}–Z${ZONE_RANGE.max}` });
  if (pace && (Math.abs(pace.min) > PACE_OFFSET_LIMIT || Math.abs(pace.max) > PACE_OFFSET_LIMIT)) problems.push({ line, message: `pace offset must be within ±${PACE_OFFSET_LIMIT} s` });
  if ((step.kind === 'work' || step.kind === 'rest') && !rate && !hrZone && !pace) problems.push({ line, message: `a ${step.kind} step needs at least one target (@20-22spm, Z2 or pace +8)` });
  return problems;
};

/** Checks the targets of every readable step line, wherever it stands in the file. */
const validateTargets = (lines: readonly string[], problems: PlanProblem[]): void => {
  lines.forEach((raw, i) => {
    const content = stripComment(raw).trim();
    if (!content.startsWith('- ')) return;
    const step = parseStep(content.slice(2), i + 1, []);
    if (step) problems.push(...targetProblems(step, i + 1));
  });
};

const buildPlan = (header: Header, fields: HeaderFields, weeks: readonly DraftWeek[]): TrainingPlan => ({
  id: fields.id,
  name: headerValue(header, 'name'),
  // Both checked by validateHeader; narrowed again for the type.
  distance: isIn(PLAN_DISTANCES, fields.distance) ? fields.distance : '2k',
  level: isIn(PLAN_LEVELS, fields.level) ? fields.level : 'beginner',
  weeks: fields.weekCount,
  sessionsPerWeek: fields.perWeek,
  description: headerValue(header, 'description'),
  schedule: weeks.map((w) => ({
    number: w.number,
    sessions: w.sessions.map((s) => ({ number: s.number, title: s.title, items: s.items })),
  })),
});

/** Parse a `.plan` file and validate it (AC1). */
export const parsePlan = (text: string): PlanParse => {
  const problems: PlanProblem[] = [];
  const lines = splitLines(text);
  const { header, weeks } = readPlanLines(lines, problems);
  const fields = validateHeader(header, problems);
  validateStructure(weeks, fields, problems);
  validateTargets(lines, problems);
  if (problems.length > 0) return { ok: false, problems: [...problems].sort((a, b) => a.line - b.line) };
  return { ok: true, plan: buildPlan(header, fields, weeks) };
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
