import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { SIM_HTTP_PORT, SIM_WS_PORT, useSimServer, releaseSimServer } from '../utils/sim-server';
import { openDevices, closeDevices } from '../utils/devices';

/**
 * #1124 (RV-05) Playwright variant: The maintainer's real PM5 row of 2026-12-13
 * (Variable Intervals 500 m r1:00 / 500 m / 230 m) replayed through the
 * WebSocket simulator into the running app, byte for byte, then the saved
 * session checked against the Concept2 Logbook. The Vitest harness
 * (`pm5ReplaySession.test.ts`) checks the same row below the UI; this one
 * proves the browser path (mock BLE -> pm5-base -> Concept2BluetoothService
 * -> WorkoutService -> session store) agrees.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');
const fixtureDir = path.resolve(__dirname, '../../src/__tests__/fixtures/pm5');

interface Frame {
  t: number;
  char: string;
  hex: string;
}
interface Golden {
  session: {
    distance: number;
    duration: number;
    intervals: { distance: number; time: number }[];
  };
}

const recording = JSON.parse(
  fs.readFileSync(path.join(fixtureDir, 'recorded-2x500-60rest-230tail.json'), 'utf8'),
) as { frames: Frame[] };
const golden = JSON.parse(
  fs.readFileSync(path.join(fixtureDir, 'golden-2x500-60rest-230tail.json'), 'utf8'),
) as Golden;

/** #1124 acceptance: within 1 m and 1 s of the PM5, each interval within 0.5 s. */
const DISTANCE_TOLERANCE_M = 1;
const DURATION_TOLERANCE_S = 1;
const INTERVAL_TOLERANCE_S = 0.5;

/** Replay speed. The app takes time from the PM5's own clock, not the wall's. */
const SPEED = 20;

interface SavedSession {
  distance: number;
  duration: number;
  splits?: { distance: number; time: number }[];
}

type ReplayWindow = Window &
  typeof globalThis & {
    __workoutService?: {
      getCurrentSession?: () => SavedSession | null;
      endSession?: () => unknown;
    };
  };

async function replay(frames: readonly Frame[]): Promise<number> {
  const sequence = frames.map((frame, i) => ({
    payload: { type: 'pm5-raw', char: frame.char, hex: frame.hex },
    delay: Math.max(1, Math.round((((frames[i + 1]?.t ?? frame.t) - frame.t) * 1000) / SPEED)),
  }));
  const res = await fetch(`http://localhost:${SIM_HTTP_PORT}/sequence`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'pm5-replay-1124', sequence }),
  });
  expect(res.ok, 'the simulator refused the recorded sequence').toBe(true);
  // The simulator answers as soon as playback starts; wait out the row itself.
  return sequence.reduce((ms, item) => ms + item.delay, 0);
}

async function connectDevices(page: Page) {
  const deviceConnected = (name: string) =>
    page.waitForFunction((name) => {
      const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
      const device = containers.find((c) => String(c.querySelector('.device-name')?.textContent).includes(name));
      return String(device?.querySelector('.device-status')?.textContent).includes('Connected');
    }, name, { timeout: 20_000 });

  await openDevices(page);
  await page.click('button:has-text("Connect rowing machine")');
  await deviceConnected('Concept2 PM5');
  await page.click('button:has-text("Connect HR Monitor")');
  await deviceConnected('Heart Rate Monitor');
  await closeDevices(page);
}

function liveSession(page: Page) {
  return page.evaluate(() => {
    const s = (window as ReplayWindow).__workoutService?.getCurrentSession?.();
    return s ? { distance: s.distance, duration: s.duration, splits: s.splits ?? [] } : null;
  });
}

test.describe('a real PM5 row replayed through the simulator (#1124)', () => {
  test.beforeAll(async () => {
    expect(await useSimServer(), 'the PM5 simulator did not start').toBe(true);
  });
  test.afterAll(async () => {
    await releaseSimServer();
  });

  test('the saved session agrees with the PM5: work-only totals and interval splits', async ({ page }) => {
    test.slow();
    await page.addInitScript((ports) => {
      (window as unknown as { __SIM_PORTS?: unknown }).__SIM_PORTS = ports;
    }, { ws: SIM_WS_PORT, http: SIM_HTTP_PORT });
    await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
    const wsUp = page.waitForEvent('console', {
      predicate: (msg) => msg.text().includes('Simulator WS connected'),
      timeout: 15_000,
    });
    await page.goto('./');
    await wsUp;

    // Connecting subscribes pm5-base to every rowing characteristic, as on a real monitor.
    await connectDevices(page);
    await expect(page.locator('.btn-start-workout')).toBeEnabled({ timeout: 10_000 });
    await page.evaluate(() => {
      (document.querySelector('.btn-start-workout') as HTMLButtonElement | null)?.click();
    });
    await expect(page.locator('.activity-view')).toBeVisible({ timeout: 15_000 });

    const { session: want } = golden;
    const playbackMs = await replay(recording.frames);
    await expect
      .poll(async () => (await liveSession(page))?.distance ?? 0, {
        timeout: playbackMs + 30_000,
        message: 'the replayed row never reached the PM5 work distance',
      })
      .toBeGreaterThan(want.distance - DISTANCE_TOLERANCE_M);
    const got = await liveSession(page);
    expect(got, 'no session in progress after the replay').not.toBeNull();

    expect(Math.abs(got!.distance - want.distance)).toBeLessThanOrEqual(DISTANCE_TOLERANCE_M);
    expect(Math.abs(got!.duration - want.duration)).toBeLessThanOrEqual(DURATION_TOLERANCE_S);

    const fullIntervals = want.intervals.filter((iv) => iv.distance >= 500).map((iv) => iv.time);
    const splitTimes = got!.splits.map((s) => s.time);
    const perSplit = splitTimes.map((t, i) => (i === 0 ? t : t - splitTimes[i - 1]!));
    expect(perSplit).toHaveLength(fullIntervals.length);
    perSplit.forEach((t, i) => {
      expect(Math.abs(t - fullIntervals[i]!), `split ${i + 1}: ${t} s vs PM5 ${fullIntervals[i]} s`).toBeLessThanOrEqual(INTERVAL_TOLERANCE_S);
    });
  });
});
