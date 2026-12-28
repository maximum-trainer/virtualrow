// #1674 FR13 / AC15 — the website's "add a training plan" page: rendered from
// its real server load, and held to the repo so its instructions can't drift.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Page from '../routes/(site)/site/training-plans/+page.svelte';
import { load } from '../routes/(site)/site/training-plans/+page.server';
import { EXAMPLE_PLAN_FILE, PLANS_CHECK_COMMAND, TRAINING_PLANS_DIR, examplePlanExcerpt } from '../lib/site/trainingPlansDoc';
import { PAGES } from '../../scripts/publish-site.mjs';
import { parsePlan, PLAN_DISTANCES, PLAN_LEVELS, STEP_KINDS } from '../lib/domain/trainingPlanFormat';

const root = process.cwd();

describe('training-plans.html', () => {
  const data = load();
  // A detached copy: auto-cleanup empties the live DOM after every test.
  const container = document.createElement('div');
  container.innerHTML = render(Page, { props: { data } as never }).container.innerHTML;
  const text = container.textContent ?? '';

  it('is published at the Pages root', () => {
    expect(PAGES).toContainEqual(['site/training-plans.html', 'training-plans.html']);
  });

  it('the documented folder, file and command exist in the repo', () => {
    expect(existsSync(join(root, TRAINING_PLANS_DIR, EXAMPLE_PLAN_FILE))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(PLANS_CHECK_COMMAND).toBe('npm run plans:check');
    expect(pkg.scripts['plans:check']).toBe('node scripts/check-training-plans.mjs');
    expect(text).toContain(`${TRAINING_PLANS_DIR}/<id>.plan`);
    expect(text).toContain(PLANS_CHECK_COMMAND);
  });

  it('shows a real plan as the example, and that plan passes the check', () => {
    const file = readFileSync(join(root, TRAINING_PLANS_DIR, EXAMPLE_PLAN_FILE), 'utf8');
    expect(parsePlan(file).ok).toBe(true);
    expect(data.example).toBe(examplePlanExcerpt(file));
    expect(container.querySelector('[data-testid="plan-example"]')?.textContent).toBe(data.example);
    expect(data.example).toMatch(/^id: 2k-beginner\n/);
    expect(data.example).toContain('# Week 1\n## Session 1:');
  });

  it('lists every distance, level and step kind the parser accepts', () => {
    const header = container.querySelector('[data-testid="plan-format-header"]')?.textContent ?? '';
    for (const d of PLAN_DISTANCES) expect(header).toContain(d);
    for (const l of PLAN_LEVELS) expect(header).toContain(l);
    const steps = container.querySelector('[data-testid="plan-format-steps"]')?.textContent ?? '';
    for (const k of STEP_KINDS) expect(steps).toContain(k);
  });

  it('every step syntax the page shows is one the parser accepts', () => {
    const codes = [...container.querySelectorAll('code')].map((c) => c.textContent ?? '');
    const stepExamples = codes.filter((c) => c.startsWith('- ') && !c.includes('<'));
    expect(stepExamples.length).toBeGreaterThan(0);
    for (const step of stepExamples) {
      const r = parsePlan(`id: x\nname: X\ndistance: 2k\nlevel: beginner\nweeks: 1\nsessions-per-week: 1\ndescription: d\n\n# Week 1\n## Session 1: S\n${step}\n`);
      expect(r.ok, step).toBe(true);
    }
    for (const token of ['pace 2k', 'pace +8', 'pace -2', 'pace +6..+10']) {
      const r = parsePlan(`id: x\nname: X\ndistance: 2k\nlevel: beginner\nweeks: 1\nsessions-per-week: 1\ndescription: d\n\n# Week 1\n## Session 1: S\n- 10m work ${token}\n`);
      expect(r.ok, token).toBe(true);
    }
  });

  it('the app links here from an empty filter, and the developers page lists it', () => {
    expect(readFileSync(join(root, 'src/lib/ui/TrainingPage.svelte'), 'utf8')).toContain("'/virtualrow/training-plans.html'");
    expect(readFileSync(join(root, 'docs/site/content.json'), 'utf8')).toContain('"/virtualrow/training-plans.html"');
  });
});
