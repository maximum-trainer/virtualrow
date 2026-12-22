import type { Page } from '@playwright/test';

/**
 * #1627 — the device panels left the Row screen. They live in the devices
 * pop-up, which the Row screen's status chip opens (and Start opens when a
 * device the athlete uses is missing). The panels keep their class names
 * (`.bluetooth-device-container`, `.device-name`, `.device-status`,
 * `.btn-connect`), so a spec opens the pop-up, connects as before, and closes
 * it again before it presses anything under it.
 */
export async function openDevices(page: Page): Promise<void> {
  const dialog = page.getByTestId('devices-dialog');
  if (await dialog.isVisible().catch(() => false)) return;
  await page.getByTestId('device-status-chip').click();
  await dialog.waitFor({ state: 'visible', timeout: 10_000 });
}

/** Close the pop-up (Done from the chip, × from a Start press). */
export async function closeDevices(page: Page): Promise<void> {
  const dialog = page.getByTestId('devices-dialog');
  if (!(await dialog.isVisible().catch(() => false))) return;
  await page.getByTestId('devices-dialog-close').click();
  await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
}
