/**
 * #1674 / #1764 — the Training tab loads its plans at runtime from the
 * virtualrow-training-plans repository's Pages site. E2E never reaches it:
 * every catalogue request is answered from the parser fixtures in
 * src/__tests__/fixtures/training-plans, in the published schema-1 shape.
 * Installed for every test by the crash-watch fixture.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

export const CATALOGUE_ROUTE = '**/virtualrow-training-plans/**catalogue.json';

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', '__tests__', 'fixtures', 'training-plans');

export const fixtureCatalogue = (): string =>
  JSON.stringify({
    schema: 1,
    branch: 'e2e',
    commit: 'fixture',
    plans: readdirSync(FIXTURE_DIR)
      .filter((f) => f.endsWith('.plan'))
      .sort()
      .map((file) => ({ id: file.replace(/\.plan$/, ''), file, text: readFileSync(join(FIXTURE_DIR, file), 'utf8') })),
  });

export async function servePlanCatalogue(page: Page): Promise<void> {
  const body = fixtureCatalogue();
  await page.route(CATALOGUE_ROUTE, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
}
