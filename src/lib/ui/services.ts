/**
 * The production services bundle and the rower-target picker.
 *
 * Framework-free: this is the same wiring that `src/context/useServices.ts`
 * held for the pre-#542 app, lifted out so it can be shared by the Svelte shell
 * (#542 P1). Components depend on the {@link Services} *port* interface and
 * resolve the bundle through the Svelte services context (`servicesContext`),
 * never by importing the concrete `*Service` singletons directly — the same
 * rule `agents.md` sets for the pre-#542 tree.
 */
import type { Services, RowerTargetPort } from '../ports';
import { workoutService } from '../adapters/workoutService';
import { routeService } from '../adapters/routeService';
import { bluetoothService } from '../adapters/bluetoothService';
import { smartRowBluetoothService } from '../adapters/smartRowBluetoothService';
import { ftmsBluetoothService } from '../adapters/ftmsBluetoothService';
import { heartRateBluetoothService } from '../adapters/heartRateBluetoothService';
import { authService } from '../adapters/authService';
import { rownativeService } from '../adapters/rownativeService';
import { routeEnrichmentService } from '../adapters/routeEnrichmentService';
import { pickLandscapeService } from '../adapters/landscapeService';
import { landscapeBundleLoader } from '../adapters/landscapeBundleLoader';
import { intervalsIcuActivityService } from '../adapters/intervalsIcuActivityService';
import { intervalsIcuWorkoutService } from '../adapters/intervalsIcuWorkoutService';
import { simulatorRowerTargetService } from '../adapters/simulatorRowerTargetService';
import { ftmsRowerTargetService } from '../adapters/ftmsRowerTargetService';
import { pm5RowerTargetService } from '../adapters/pm5RowerTargetService';
import { audioService } from '../adapters/audioService';
import { crashReporterService } from '../adapters/crashReporterService';
import { crashReportsPreferenceStore } from '../adapters/crashReportsPreferenceStore';
import { demoWorkoutService } from '../adapters/demoWorkoutService';
import { challengesService } from '../adapters/challengesService';
import { DEBUG_TOOLS, testSeamsEnabled } from '../deployEnv';
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { localPresenceRoomOn, pickPresenceCountsPort, pickPresencePort, sharedLocalRouteRoom, testPresenceBaseUrl } from './sharedPresence';

/**
 * Pick the {@link RowerTargetPort} implementation for a given rower source
 * (issue #445). FTMS + PM5 are stubs today (D3(a) / NFR5); the simulator is
 * the only source that acts on prescribed targets. The shell composes this
 * and installs it via a scoped services context when a real erg is connected.
 */
export function pickRowerTargets(source: 'simulator' | 'ftms' | 'pm5'): RowerTargetPort {
  if (source === 'ftms') return ftmsRowerTargetService;
  if (source === 'pm5') return pm5RowerTargetService;
  return simulatorRowerTargetService;
}

const apiBaseUrl = readApiBaseUrl();
const presenceCounts = pickPresenceCountsPort(apiBaseUrl);

/** Production-adapter bundle wired from the existing service singletons. */
export const defaultServices: Services = {
  workoutService,
  routeService,
  pm5BluetoothService: bluetoothService,
  ftmsBluetoothService,
  smartRowBluetoothService,
  heartRateBluetoothService,
  authService,
  rownativeService,
  routeEnrichmentService,
  // #762 FR10: e2e runs never ask the network for a landscape.
  landscapeService: pickLandscapeService(testSeamsEnabled()),
  landscapeBundles: landscapeBundleLoader,
  intervalsIcuActivityService,
  intervalsIcuWorkoutService,
  rowerTargets: simulatorRowerTargetService,
  audioService,
  crashReporterService,
  crashReportsPreferenceStore,
  demoWorkoutService,
  challengesService,
  // #1416 (RR-18) FR1 — live presence over the Worker when there is one.
  presenceService: pickPresencePort(apiBaseUrl ?? testPresenceBaseUrl(), DEBUG_TOOLS && localPresenceRoomOn() ? sharedLocalRouteRoom() : null),
  ...(presenceCounts ? { presenceCountsService: presenceCounts } : {}),
};
