// #1674 FR1a / AC1 / AC17 — the `.plan` format: parser, printer, validator.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  parseLength,
  parsePlan,
  printLength,
  printPlan,
  sessionSeconds,
  targetKindsUsed,
  type PlanItem,
  type PlanStep,
  type TrainingPlan,
} from '../../lib/domain/trainingPlanFormat';

// The worked example in the issue (FR1a), as a golden fixture.
const EXAMPLE = `id: 2k-beginner
name: First 2k
distance: 2k
level: beginner
weeks: 1
sessions-per-week: 2
description: Build to a confident first 2k test.

# Week 1
## Session 1: Steady state
- 10m warmup @18-20spm Z1 pace +25
- 20m work @20-22spm Z2 pace +18
- 5m cooldown @18spm Z1
## Session 2: Rate pyramid
- 10m warmup @18-20spm Z1
4x
  - 3m work @24spm Z3 pace +8
  - 2m rest @18spm Z1
- 5m cooldown   // easy paddle
`;

const ok = (text: string): TrainingPlan => {
  const r = parsePlan(text);
  if (!r.ok) throw new Error(r.problems.map((p) => `${p.line}: ${p.message}`).join('\n'));
  return r.plan;
};
const problemsOf = (text: string): string[] => {
  const r = parsePlan(text);
  return r.ok ? [] : r.problems.map((p) => `${p.line}: ${p.message}`);
};

describe('parseLength / printLength', () => {
  it.each([
    ['10m', { seconds: 600 }],
    ['90s', { seconds: 90 }],
    ['1m30s', { seconds: 90 }],
    ['1h', { seconds: 3600 }],
    ['500mtr', { metres: 500 }],
    ['2km', { metres: 2000 }],
    ['21.097km', { metres: 21097 }],
  ])('%s', (token, length) => {
    expect(parseLength(token)).toEqual(length);
  });
  it.each(['', '0m', 'm', '10', '10x', '0mtr'])('rejects %j', (token) => {
    expect(parseLength(token)).toBeNull();
  });
  it('prints the canonical token', () => {
    expect(printLength({ seconds: 90 })).toBe('1m30s');
    expect(printLength({ seconds: 3600 })).toBe('1h');
    expect(printLength({ metres: 2000 })).toBe('2000mtr');
  });
});

describe('parsePlan', () => {
  it('reads the worked example from the issue', () => {
    const plan = ok(EXAMPLE);
    expect(plan).toMatchObject({ id: '2k-beginner', name: 'First 2k', distance: '2k', level: 'beginner', weeks: 1, sessionsPerWeek: 2 });
    const [s1, s2] = plan.schedule[0]?.sessions ?? [];
    expect(s1?.title).toBe('Steady state');
    expect(s1?.items[1]).toEqual({
      type: 'step',
      kind: 'work',
      length: { seconds: 1200 },
      targets: { rate: { min: 20, max: 22 }, hrZone: { min: 2, max: 2 }, pace: { min: 18, max: 18 } },
    });
    expect(s2?.items[1]).toMatchObject({ type: 'repeat', reps: 4 });
    const rep = s2?.items[1];
    expect(rep?.type === 'repeat' ? rep.steps.map((s) => s.kind) : []).toEqual(['work', 'rest']);
    expect(s2?.items[2]).toMatchObject({ kind: 'cooldown', targets: {} });
    expect(s2 ? sessionSeconds(s2) : 0).toBe(600 + 4 * 300 + 300);
    expect([...targetKindsUsed(plan)].sort()).toEqual(['hrZone', 'pace', 'rate']);
  });

  it('reads pace forms 2k, 2k-2, -2 and bands', () => {
    const plan = ok(EXAMPLE.replace('pace +8', 'pace +6..+10').replace('pace +18', 'pace 2k-2').replace('pace +25', 'pace 2k'));
    const [s1, s2] = plan.schedule[0]?.sessions ?? [];
    expect(s1?.items[0]).toMatchObject({ targets: { pace: { min: 0, max: 0 } } });
    expect(s1?.items[1]).toMatchObject({ targets: { pace: { min: -2, max: -2 } } });
    const rep = s2?.items[1];
    expect(rep?.type === 'repeat' ? rep.steps[0]?.targets.pace : null).toEqual({ min: 6, max: 10 });
  });

  it('names the line of each problem', () => {
    expect(problemsOf(EXAMPLE.replace('- 20m work', '- 20m sprint'))).toEqual([expect.stringMatching(/^12: step kind must be one of/)]);
    expect(problemsOf(EXAMPLE.replace('@24spm', '@44spm'))).toEqual([expect.stringMatching(/^17: stroke rate must be within 16–40/)]);
    expect(problemsOf(EXAMPLE.replace('Z3 pace +8', 'Z6 pace +8'))).toEqual([expect.stringMatching(/^17: heart-rate zone must be Z1–Z5/)]);
    expect(problemsOf(EXAMPLE.replace('pace +8', 'pace +90'))).toEqual([expect.stringMatching(/^17: pace offset/)]);
    expect(problemsOf(EXAMPLE.replace('- 2m rest @18spm Z1', '- 2m rest'))).toEqual([expect.stringMatching(/^18: a rest step needs at least one target/)]);
    expect(problemsOf(EXAMPLE.replace('pace +18', 'pace fast'))).toEqual([expect.stringMatching(/^12: pace needs/)]);
    expect(problemsOf(EXAMPLE.replace('Z2 pace', 'hard pace'))).toEqual([expect.stringMatching(/^12: unknown target "hard"/)]);
    expect(problemsOf(EXAMPLE.replace('4x', '1x'))).toEqual([expect.stringMatching(/^16: repeat count must be 2–50/)]);
  });

  it('checks the header and the weeks × sessions shape', () => {
    expect(problemsOf(EXAMPLE.replace('level: beginner\n', ''))).toContain('0: missing header "level"');
    expect(problemsOf(EXAMPLE.replace('distance: 2k', 'distance: 3k'))).toEqual([expect.stringMatching(/^3: distance must be one of/)]);
    expect(problemsOf(EXAMPLE.replace('weeks: 1', 'weeks: 2'))).toEqual(['0: weeks: 2 but the file has 1 "# Week" sections']);
    expect(problemsOf(EXAMPLE.replace('sessions-per-week: 2', 'sessions-per-week: 3'))).toEqual(['9: Week 1 has 2 sessions, sessions-per-week is 3']);
    expect(problemsOf(EXAMPLE.replace('## Session 2', '## Session 3'))).toEqual(['14: expected "## Session 2", got Session 3']);
    expect(problemsOf(EXAMPLE.replace('id: 2k-beginner', 'id: 2k Beginner'))).toEqual([expect.stringMatching(/^1: id must be lower-case/)]);
    expect(problemsOf(EXAMPLE.replace('name: First 2k', 'title: First 2k'))).toEqual(expect.arrayContaining([expect.stringMatching(/^2: unknown header "title"/)]));
  });

  it('rejects steps outside a session and stray indentation', () => {
    expect(problemsOf(EXAMPLE.replace('## Session 1: Steady state\n', ''))).toEqual(expect.arrayContaining([expect.stringMatching(/step before any "## Session/)]));
    expect(problemsOf(EXAMPLE.replace('- 20m work', '  - 20m work'))).toEqual([expect.stringMatching(/^12: indented step with no "Nx"/)]);
    expect(problemsOf(EXAMPLE.replace('4x\n  - 3m work @24spm Z3 pace +8\n  - 2m rest @18spm Z1\n', '4x\n'))).toEqual(expect.arrayContaining([expect.stringMatching(/^16: 4x has no indented steps/)]));
  });

  it('accepts CRLF line endings and a BOM', () => {
    expect(ok(`\uFEFF${EXAMPLE.replace(/\n/g, '\r\n')}`)).toEqual(ok(EXAMPLE));
  });
});

// AC17 — print → parse is the identity, for any well-formed plan.
const band = (lo: number, hi: number) => fc.tuple(fc.integer({ min: lo, max: hi }), fc.integer({ min: lo, max: hi })).map(([a, b]) => ({ min: Math.min(a, b), max: Math.max(a, b) }));
const step: fc.Arbitrary<PlanStep> = fc.record({
  kind: fc.constantFrom('warmup', 'work', 'rest', 'cooldown' as const),
  length: fc.oneof(fc.integer({ min: 1, max: 7200 }).map((seconds) => ({ seconds })), fc.integer({ min: 1, max: 50000 }).map((metres) => ({ metres }))),
  rate: band(16, 40),
  hrZone: fc.option(band(1, 5), { nil: undefined }),
  pace: fc.option(band(-60, 60), { nil: undefined }),
}).map(({ kind, length, rate, hrZone, pace }) => ({
  type: 'step' as const,
  kind,
  length,
  targets: { rate, ...(hrZone ? { hrZone } : {}), ...(pace ? { pace } : {}) },
}));
const item: fc.Arbitrary<PlanItem> = fc.oneof(
  step,
  fc.record({ reps: fc.integer({ min: 2, max: 50 }), steps: fc.array(step, { minLength: 1, maxLength: 3 }) }).map(({ reps, steps }) => ({ type: 'repeat' as const, reps, steps })),
);
const planArb: fc.Arbitrary<TrainingPlan> = fc
  .record({ weeks: fc.integer({ min: 1, max: 3 }), perWeek: fc.integer({ min: 1, max: 3 }), level: fc.constantFrom('beginner', 'intermediate', 'advanced' as const) })
  .chain(({ weeks, perWeek, level }) =>
    fc.array(fc.array(fc.tuple(fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,20}[A-Za-z0-9]$/), fc.array(item, { minLength: 1, maxLength: 4 })), { minLength: perWeek, maxLength: perWeek }), { minLength: weeks, maxLength: weeks }).map((schedule) => ({
      id: 'x-plan',
      name: 'Plan X',
      distance: '5k' as const,
      level,
      weeks,
      sessionsPerWeek: perWeek,
      description: 'A plan.',
      schedule: schedule.map((sessions, wi) => ({ number: wi + 1, sessions: sessions.map(([title, items], si) => ({ number: si + 1, title, items })) })),
    })),
  );

describe('printPlan', () => {
  it('prints the example canonically and parses back to the same plan', () => {
    const plan = ok(EXAMPLE);
    expect(ok(printPlan(plan))).toEqual(plan);
  });
  it('print → parse → print is stable for any plan (property)', () => {
    fc.assert(
      fc.property(planArb, (plan) => {
        const text = printPlan(plan);
        const back = ok(text);
        expect(back).toEqual(plan);
        expect(printPlan(back)).toBe(text);
      }),
      { numRuns: 200 },
    );
  });
});
