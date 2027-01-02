import { test as base, type Page, type TestInfo } from '@playwright/test';
import { describeCrashEvidence } from '../../src/lib/utils/crashEvidence';
import { formatTelemetry } from '../../src/lib/utils/sceneTelemetryLog';
import type { TelemetryEvent } from '../../src/lib/utils/sceneTelemetryLog';
import { simPortsForWorker } from '../utils/simPorts';
import { releaseSimServer, useSimServer } from '../utils/sim-server';
import { servePlanCatalogue } from '../helpers/trainingPlansCatalogue';

/**
 * Fail a spec whose renderer died, whether or not the spec was looking.
 *
 * Twenty-six of the twenty-eight specs never asked, and the two that did would
 * have missed the one crash this repository has seen: #301's tab death raised
 * no `crash` event, because the browser killed the renderer and restored the
 * tab. Playwright saw a navigation.
 *
 * So two signals, not one. `page.on('crash')` catches the process dying under
 * us. The telemetry log catches the other shape — a tab that came back without
 * ever saying it was going — and it survives the reload that destroys every
 * other reading, which is the whole reason sceneTelemetryLog writes through to
 * session storage.
 *
 * Every spec under playwright/tests/ imports `test` from here rather than from
 * `@playwright/test`, and the ESLint config makes that not a matter of memory.
 */

/** Where sceneTelemetryLog keeps the log. Read, never written, from here. */
const TELEMETRY_STORAGE_KEY = 'virtualrow:scene-telemetry';

/**
 * How often the log is copied out of the page.
 *
 * A crashed page cannot be evaluated against, so the copy has to already exist
 * by the time anyone wants it. Five seconds is the scene's own sample interval;
 * sampling faster would cost round trips to learn nothing new.
 */
const SNAPSHOT_INTERVAL_MS = 5_000;

const readTelemetry = async (page: Page): Promise<TelemetryEvent[]> => {
  try {
    return await page.evaluate((key) => {
      try {
        const raw = sessionStorage.getItem(key);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as TelemetryEvent[]) : [];
      } catch {
        return [];
      }
    }, TELEMETRY_STORAGE_KEY);
  } catch {
    // The page is gone, navigating, or closed. The last snapshot stands, which
    // is exactly the case this whole fixture exists for.
    return [];
  }
};

/**
 * Runs in the page: wrap `fetch` so the enrichment hosts are refused (see the
 * `enrichmentOffline` fixture). Exported for a spec that opens its own context.
 */
export const blockEnrichmentHosts = () => {
  const ENRICHMENT_HOSTS = /^https:\/\/(overpass-api\.de|overpass\.kumi\.systems|maps\.vk\.com\/osm\/tools\/overpass|overpass\.atownsend\.org\.uk|overpass\.geofabrik\.de|api\.open-meteo\.com|api\.opentopodata\.org)\//;
  const scope = window as unknown as { __E2E_ENRICHMENT_NETWORK?: boolean; __E2E_ENRICHMENT_REFUSED?: string[] };
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!scope.__E2E_ENRICHMENT_NETWORK && ENRICHMENT_HOSTS.test(url)) {
      (scope.__E2E_ENRICHMENT_REFUSED ??= []).push(url);
      return Promise.reject(new TypeError('Failed to fetch (enrichment hosts are offline in e2e)'));
    }
    return realFetch(input, init);
  };
};

type CrashWatchWorkerFixtures = {
  /**
   * One simulator per worker, for the whole worker.
   *
   * The workflow used to start a single shared one before Playwright, so every
   * page that injected `mock-bluetooth.js` found something on 9001 whether or
   * not its spec cared. Removing that shared server to make room for
   * per-worker ones took the guarantee with it, and specs that never asked for
   * a simulator started logging `ERR_CONNECTION_REFUSED` - which
   * `rownative-course-import.spec.ts`, whose whole assertion is that the
   * console stays clean, failed on.
   *
   * Worker-scoped and auto-use, so it is started once per worker and every
   * spec gets the guarantee back on its own ports.
   */
  simServer: void;
};

type CrashWatchFixtures = {
  /**
   * Tell the page which simulator to talk to, before any of its scripts run.
   *
   * Auto-use and installed here rather than in each spec, because
   * twenty-six spec files inject `mock-bluetooth.js` and a port every one of
   * them had to remember would be a port one of them forgot. The mock reads
   * `window.__SIM_PORTS` and falls back to worker zero's, so nothing breaks if
   * this ever fails to run.
   */
  simPorts: void;

  /**
   * Installed for every test, whether or not the test mentions it.
   *
   * Auto-use, because a guard nobody remembers to switch on is not a guard.
   */
  crashWatch: void;

  /**
   * Keep route enrichment off the network (#493).
   *
   * Overpass and Open-Meteo are third-party services: a spec that waited on
   * them would pass or fail with their load, and their answers would move the
   * scene under the visual baselines. Every call to them is refused in the
   * page, as a failed fetch, so enrichment takes its fallback the same way it
   * does offline, with nothing on the wire and nothing in the console. Until
   * #493's fix the browser never reached them at all (a bare `fetch` with the
   * wrong receiver), so this keeps every existing spec on the data it was
   * written against.
   *
   * A spec that wants the real requests, to route them itself, sets
   * `window.__E2E_ENRICHMENT_NETWORK = true` in an init script. The attempts
   * are counted in `window.__E2E_ENRICHMENT_REFUSED` either way.
   */
  enrichmentOffline: void;

  /**
   * Answer the training-plan catalogue (#1764) from the parser fixtures, so
   * no spec reaches the virtualrow-training-plans Pages site.
   */
  trainingPlansCatalogue: void;
};

export const test = base.extend<CrashWatchFixtures, CrashWatchWorkerFixtures>({
  simServer: [
    // Playwright reads the destructured names to work out what a fixture
    // depends on, so the first argument has to be a pattern even when the
    // fixture depends on nothing - `_unused` is rejected at runtime.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await useSimServer();
      await use();
      await releaseSimServer();
    },
    { scope: 'worker', auto: true },
  ],

  simPorts: [
    async ({ page }, use, testInfo: TestInfo) => {
      // `parallelIndex`, not `workerIndex`: it stays inside [0, workers) even
      // after a worker is restarted, so a crash mid-run cannot walk the ports
      // off into a range nothing cleans up. It is the same value
      // `utils/sim-server.ts` starts this worker's simulator on.
      const ports = simPortsForWorker(testInfo.parallelIndex);
      await page.addInitScript((value) => {
        (window as unknown as { __SIM_PORTS?: unknown }).__SIM_PORTS = value;
      }, ports);
      await use();
    },
    { auto: true },
  ],

  enrichmentOffline: [
    async ({ page }, use) => {
      await page.addInitScript(blockEnrichmentHosts);
      await use();
    },
    { auto: true },
  ],

  trainingPlansCatalogue: [
    async ({ page }, use) => {
      await servePlanCatalogue(page);
      await use();
    },
    { auto: true },
  ],

  crashWatch: [
    async ({ page }, use, testInfo: TestInfo) => {
      let crashEventFired = false;
      page.on('crash', () => {
        crashEventFired = true;
      });

      // The last log we managed to read while the page was alive.
      let snapshot: TelemetryEvent[] = [];
      const timer = setInterval(() => {
        void readTelemetry(page).then((events) => {
          if (events.length > 0) snapshot = events;
        });
      }, SNAPSHOT_INTERVAL_MS);

      await use();

      clearInterval(timer);

      // One last look. If the page survived, this is the complete log and
      // better than any snapshot; if it did not, the snapshot is what there is.
      const finalRead = await readTelemetry(page);
      const events = finalRead.length > 0 ? finalRead : snapshot;

      const verdict = describeCrashEvidence({ crashEventFired, events });
      if (!verdict.crashed) return;

      // Attached before the failure is raised, so the evidence survives even
      // though the assertion below ends the test.
      await testInfo.attach('scene-telemetry', {
        body: formatTelemetry(events),
        contentType: 'text/plain',
      });

      throw new Error(
        `${testInfo.title}: ${verdict.reason}. The scene telemetry from before ` +
          `it died is attached as "scene-telemetry".`,
      );
    },
    { auto: true },
  ],
});

/**
 * Everything else Playwright exports, unchanged.
 *
 * A spec imports `expect`, `type Page`, `type Locator` and the rest from the
 * same place it imports `test`, so switching over is one import line and not a
 * second one that still reaches past the guard. An explicit local export — the
 * `test` above — shadows the same name from a star export, so this re-exports
 * the base `test` to nobody.
 */
export * from '@playwright/test';
