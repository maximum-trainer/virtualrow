import { test, expect } from '../fixtures/crash-watch';

// Browser back/forward drive navigation between the SvelteKit top-level routes.
// `goto()` in the shell pushes history by default, so the user's back/forward
// buttons move between Row, Routes and Challenges the same way a native back
// gesture would. The spec locks that in so a future `replaceState` slip on one
// of the nav paths doesn't quietly turn back into a dead end.

test('browser back and forward step through the top-level routes', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveURL(/\/virtualrow\/app\/?$/);

  const nav = page.locator('nav.app-nav');
  await nav.locator('.nav-tab', { hasText: 'Routes' }).click();
  await expect(page).toHaveURL(/\/virtualrow\/app\/search\/?$/);

  await nav.locator('.nav-tab', { hasText: 'Challenges' }).click();
  await expect(page).toHaveURL(/\/virtualrow\/app\/challenges\/?$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/virtualrow\/app\/search\/?$/);
  await expect(page.locator('.app-layout--route-search')).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/virtualrow\/app\/?$/);

  await page.goForward();
  await expect(page).toHaveURL(/\/virtualrow\/app\/search\/?$/);
  await expect(page.locator('.app-layout--route-search')).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/\/virtualrow\/app\/challenges\/?$/);
});

// #1520 (UX-12) FR3 — Routes is a top-level tab with no back link: the Row tab leads home.
test('the Row tab on /search pushes history so forward returns', async ({ page }) => {
  await page.goto('./search');
  await expect(page).toHaveURL(/\/virtualrow\/app\/search\/?$/);

  await page.locator('nav.app-nav').locator('.nav-tab', { hasText: /^Row$/ }).click();
  await expect(page).toHaveURL(/\/virtualrow\/app\/?$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/virtualrow\/app\/search\/?$/);

  await page.goForward();
  await expect(page).toHaveURL(/\/virtualrow\/app\/?$/);
});
