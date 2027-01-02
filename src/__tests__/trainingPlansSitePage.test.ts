// #1674 FR13 / AC15 — the website's "add a training plan" page: rendered from
// its real server load, and held to the parser so its instructions can't drift.
// The plans themselves live in maximum-trainer/virtualrow-training-plans (#1764).
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Page from '../routes/(site)/site/training-plans/+page.svelte';
import { load } from '../routes/(site)/site/training-plans/+page.server';
import { CONTRIBUTING_URL, EXAMPLE_PLAN, PLANS_CHECK_COMMAND, PLANS_REPO_URL, TRAINING_PLANS_DIR } from '../lib/site/trainingPlansDoc';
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

  it('sends contributors to the training-plans repository and its guide', () => {
    expect(PLANS_REPO_URL).toBe('https://github.com/maximum-trainer/virtualrow-training-plans');
    expect(CONTRIBUTING_URL).toBe(`${PLANS_REPO_URL}/blob/dev/CONTRIBUTING.md`);
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(PLANS_REPO_URL);
    expect(hrefs).toContain(CONTRIBUTING_URL);
    expect(text).toContain(`${TRAINING_PLANS_DIR}/<id>.plan`);
    expect(text).toContain(PLANS_CHECK_COMMAND);
    expect(text).not.toContain('plans:check');
  });

  it('shows a complete example plan that the parser accepts', () => {
    expect(parsePlan(EXAMPLE_PLAN).ok).toBe(true);
    expect(data.example).toBe(EXAMPLE_PLAN);
    expect(container.querySelector('[data-testid="plan-example"]')?.textContent).toBe(EXAMPLE_PLAN);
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
