// #1674 FR13: how to add a training plan, published at /virtualrow/training-plans.html.
// The plans live in maximum-trainer/virtualrow-training-plans (#1764); this page
// explains the format and sends contributors to that repository's guide.
import { loadSiteData } from '../../../../lib/site/siteData.server';
import { EXAMPLE_PLAN } from '../../../../lib/site/trainingPlansDoc';

export function load() {
  const { content } = loadSiteData();
  return { content, example: EXAMPLE_PLAN };
}
