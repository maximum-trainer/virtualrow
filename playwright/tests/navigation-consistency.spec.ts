import { test, expect } from '../fixtures/crash-watch';

/**
 * #1520 (UX-12) — every page carries "<Page> · VirtualRow", the header lights
 * the right tab (anything under /race is Race), and each page has one h1 and
 * one main landmark. Sub-pages of Race lead back with "← Race".
 */
const PAGES = [
  { path: './', title: 'Row · VirtualRow', tab: 'Row' },
  { path: './search', title: 'Routes · VirtualRow', tab: 'Routes' },
  { path: './challenges', title: 'Challenges · VirtualRow', tab: 'Challenges' },
  { path: './progress', title: 'Progress · VirtualRow', tab: 'Progress' },
  { path: './training', title: 'Training · VirtualRow', tab: 'Training' },
  { path: './race', title: 'Race · VirtualRow', tab: 'Race' },
  { path: './race/mine', title: 'My races · VirtualRow', tab: 'Race', back: '← Race' },
  { path: './race/event', title: 'Regatta event · VirtualRow', tab: 'Race', back: '← Race' },
  { path: './profile', title: 'Preferences · VirtualRow', tab: null },
] as const;

for (const p of PAGES) {
  test(`#1520 ${p.path}: title, highlighted tab, one h1, one main`, async ({ page }) => {
    await page.goto(p.path);
    await expect(page).toHaveTitle(p.title);
    const active = page.locator('nav.app-nav .nav-tab.active');
    if (p.tab) await expect(active).toHaveText(p.tab);
    else await expect(active).toHaveCount(0);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('main')).toHaveCount(1);
    if ('back' in p) await expect(page.getByTestId('back-to-race')).toHaveText(p.back);
  });
}
