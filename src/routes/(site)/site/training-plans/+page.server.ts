// #1674 FR13: how to add a training plan, published at /virtualrow/training-plans.html.
// The example is the first week of a real plan in training-plans/, read at
// build time, so the page always shows a file that passes `npm run plans:check`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSiteData } from '../../../../lib/site/siteData.server';
import { EXAMPLE_PLAN_FILE, examplePlanExcerpt } from '../../../../lib/site/trainingPlansDoc';

export function load() {
  const { content } = loadSiteData();
  const dir = join(process.cwd(), 'training-plans');
  const example = examplePlanExcerpt(readFileSync(join(dir, EXAMPLE_PLAN_FILE), 'utf8'));
  const planCount = readdirSync(dir).filter((f) => f.endsWith('.plan')).length;
  return { content, example, exampleFile: EXAMPLE_PLAN_FILE, planCount };
}
