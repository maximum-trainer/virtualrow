/**
 * WebXR entry: the "Start in VR" buttons, the in-tap session request,
 * and the engine presenting into the fake session. The first three cases need
 * no GPU; the last runs on a real WebGPU adapter against a fake session +
 * fake binding whose layer textures come from the real device
 * (playwright/mock-webxr.js).
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, type Page, test } from '../fixtures/crash-watch';
import { LAYOUT_SIZES, horizontalFit, intersects, startMenuBoxes } from '../utils/responsive-layout';
import { GPU_RIDE_LAUNCH_OPTIONS, installRideHarness, pinTier, startDemoRide, waitForRideOutcome } from './helpers/engineRide';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockWebXrPath = path.resolve(__dirname, '../mock-webxr.js');

// The GPU case needs WebGPU on; the extra Chrome args are harmless to the
// no-GPU cases. Top-level: this Playwright refuses `test.use` inside a
// describe group.
test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/** Loads the fake `navigator.xr` + fake binding before any app script. */
async function installWebXrMock(page: Page): Promise<void> {
  await page.addInitScript({ content: fs.readFileSync(mockWebXrPath, 'utf8') });
}

type FakeXrWindow = Window & {
  __fakeXr?: { requestSessionCalls: unknown[][]; gpuErrors: string[]; eyeContrast(eye: 'left' | 'right'): Promise<number> };
  __ROWER3D_XR_STATE?: { state?: string; eyeWidth?: number; eyeHeight?: number; eyes?: number; hud?: string };
};

const openHome = async (page: Page, query: string): Promise<void> => {
  await page.goto(`./${query}`);
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });
};

const sessionCalls = (page: Page): Promise<unknown[][] | undefined> =>
  page.evaluate(() => (window as FakeXrWindow).__fakeXr?.requestSessionCalls);

const startVrDemo = async (page: Page): Promise<void> => {
  await page.getByTestId('start-vr-demo').evaluate((el) => (el as HTMLElement).click());
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
  await page.waitForSelector('.rower3d-canvas-container canvas', { timeout: 20_000, state: 'attached' });
};

test.beforeEach(async ({ page }) => {
  await installRideHarness(page);
  await installWebXrMock(page);
});

test('the VR buttons show on a headset-capable device, with no switch to find', async ({ page }) => {
  await openHome(page, '');
  await expect(page.getByTestId('start-vr')).toHaveText('Start in VR (alpha)');
  await expect(page.getByTestId('start-vr-demo')).toHaveText('Try the demo in VR (alpha)');

  // The graphics flag can still turn them off.
  await openHome(page, '?gfx=-xr');
  await expect(page.locator('.btn-start-workout')).toBeVisible();
  await expect(page.getByTestId('start-vr')).toHaveCount(0);
  await expect(page.getByTestId('start-vr-demo')).toHaveCount(0);
});

test('a device without a headset sees no VR buttons', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign((navigator as unknown as { xr: object }).xr, { isSessionSupported: () => Promise.resolve(false) });
  });
  await openHome(page, '');
  await expect(page.locator('.btn-try-demo')).toBeVisible();
  await page.waitForTimeout(500); // the probe answers after mount
  await expect(page.getByTestId('start-vr')).toHaveCount(0);
  await expect(page.getByTestId('start-vr-demo')).toHaveCount(0);
});

for (const size of LAYOUT_SIZES) {
  test(`with the VR button, the start menu at ${size.width}x${size.height} keeps the route name clear (#1751)`, async ({ page }) => {
    await page.setViewportSize(size);
    await openHome(page, '');
    await expect(page.getByTestId('start-vr')).toBeVisible();
    await expect
      .poll(async () => {
        const { name, start } = await startMenuBoxes(page);
        return intersects(name, start);
      }, { message: 'the route name and the Start block overlap' })
      .toBe(false);
    expect(await horizontalFit(page)).toEqual({ overflowPx: 0, cutOff: [] });
    if (size.height > 560) return;
    // A phone on its side has little height: VR shares the line with Start.
    const start = await page.locator('.btn-start-workout').boundingBox();
    const vr = await page.getByTestId('start-vr').boundingBox();
    expect(vr?.y).toBe(start?.y);
  });
}

test('on a desktop the VR button leaves the route name clear', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openHome(page, '');
  const button = await page.getByTestId('start-vr').boundingBox();
  const name = await page.getByTestId('route-map-info-overlay').boundingBox();
  expect(button!.x).toBeGreaterThanOrEqual(name!.x + name!.width);
});

test('Start in VR goes through the devices pop-up, and asks for no session before its Start', async ({ page }) => {
  await openHome(page, '');
  await page.getByTestId('start-vr').click();
  await expect(page.getByTestId('devices-dialog-start')).toHaveText('▶ Start in VR');
  expect(await sessionCalls(page)).toEqual([]);
  await page.getByTestId('devices-dialog-close').click();
  await page.locator('.btn-start-workout').click();
  await expect(page.getByTestId('devices-dialog-start')).toHaveText('▶ Start row');
});

test('the VR demo asks for the session inside the tap; the flat demo never does', async ({ page }) => {
  await openHome(page, '');
  await startVrDemo(page);
  expect(await sessionCalls(page)).toEqual([
    ['immersive-vr', { requiredFeatures: ['webgpu'], optionalFeatures: ['layers'] }],
  ]);

  await openHome(page, '');
  await expect(page.getByTestId('start-vr')).toBeVisible();
  await startDemoRide(page, { inApp: true });
  expect(await sessionCalls(page)).toEqual([]);
});

test('the engine draws once per eye and reports presenting', async ({ page }) => {
  test.setTimeout(180_000);
  await pinTier(page, 'basic');
  await openHome(page, '?review=1');
  await startVrDemo(page);
  if ((await waitForRideOutcome(page, 60_000)) === 'fallback') {
    test.skip(true, 'needs WebGPU');
    return;
  }
  await expect
    .poll(() => page.evaluate(() => (window as FakeXrWindow).__ROWER3D_XR_STATE?.state), { timeout: 30_000 })
    .toBe('presenting');
  const state = await page.evaluate(() => (window as FakeXrWindow).__ROWER3D_XR_STATE);
  expect(state?.eyeWidth).toBe(640);
  expect(state?.hud).toBe('quad-layer');
  await expect
    .poll(() => page.evaluate(() => (window as FakeXrWindow).__ROWER3D_XR_STATE?.eyes), { timeout: 30_000 })
    .toBe(2);
  for (const eye of ['left', 'right'] as const) {
    expect(await page.evaluate((e) => (window as FakeXrWindow).__fakeXr?.eyeContrast(e), eye), eye).toBeGreaterThan(60);
  }
  expect(await page.evaluate(() => (window as FakeXrWindow).__fakeXr?.gpuErrors)).toEqual([]);
});
