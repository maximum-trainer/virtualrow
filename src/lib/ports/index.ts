/**
 * Application ports (in the Hexagonal Architecture sense).
 *
 * Each port describes the *application-facing* contract of a service. The
 * concrete adapter implementations live under `src/services/` (real
 * implementations) and can be swapped out for stubs in tests / Storybook.
 *
 * Each port is a `Pick` of the members its call-sites actually use, so a stub
 * is an ordinary object and is checked structurally. Do not alias a port to a
 * class: a class type carries its private fields, which no stub can supply, so
 * every fake needs an `as unknown as` cast — and a cast accepts a stub that has
 * drifted from the real service just as happily as one that matches (#204).
 *
 * New call-sites should depend on the port type, not on the concrete class.
 */
import type {
  Concept2BluetoothService,
} from '../adapters/bluetoothService';
import type { SmartRowBluetoothService } from '../adapters/smartRowBluetoothService';
import type { FTMSBluetoothService } from '../adapters/ftmsBluetoothService';
import type { HeartRateBluetoothService } from '../adapters/heartRateBluetoothService';
import type { RouteService } from '../adapters/routeService';
import type { WorkoutService } from '../adapters/workoutService';
import type { AuthService } from '../adapters/authService';
import type { RownativeService } from '../adapters/rownativeService';
import type { RouteEnrichmentService } from '../adapters/routeEnrichmentService';
import type { LandscapeService } from '../adapters/landscapeService';
import type { LandscapeBundleLoader } from '../adapters/landscapeBundleLoader';
import type { CourseBuildingsLoader } from '../adapters/courseBuildingsLoader';
import type { TerrainGridLoader } from '../adapters/terrainGridLoader';
import type { IntervalsIcuActivityService } from '../adapters/intervalsIcuActivityService';
import type * as FitEncoderModule from '../adapters/fitEncoderService';
import type { IntervalsIcuWorkoutService } from '../adapters/intervalsIcuWorkoutService';
import type { SimulatorRowerTargetService } from '../adapters/simulatorRowerTargetService';
import type { AudioService } from '../adapters/audioService';
import type { CrashReporterService } from '../adapters/crashReporterService';
import type { CrashReportsPreferenceStore } from '../adapters/crashReportsPreferenceStore';
import type { RowerAppearanceService } from '../adapters/rowerAppearanceService';
import type { DemoWorkoutService } from '../adapters/demoWorkoutService';
import type { ChallengesService } from '../adapters/challengesService';
import type { PersistenceService } from '../adapters/persistenceService';
import type { PresenceService } from '../adapters/presenceService';
import type { PresenceCountsService } from '../adapters/presenceCountsService';

/**
 * Server-side persistence port (#670 FR7).
 *
 * Future adapters — Cloudflare D1 via the Worker (maximum-trainer/virtualrow-api), or any
 * replacement — implement `PersistenceService`; call-sites depend on this
 * `Pick` so adapters swap without a wider refactor. Today's localStorage
 * stores (#37 workouts, #477 appearance, #650 customisation) each adapt
 * onto this contract in their own follow-up PR.
 */
export type PersistencePort = Pick<PersistenceService, 'healthcheck' | 'get' | 'set' | 'delete'>;

/** Port for the PM5 Bluetooth integration. */
export type PM5BluetoothPort = Pick<
  Concept2BluetoothService,
  'connect' | 'disconnect' | 'sendCommand' | 'getPM5Data' | 'isConnected' | 'on' | 'off'
>;

/** Port for generic FTMS (Fitness Machine Service) rower integration. */
export type FTMSBluetoothPort = Pick<
  FTMSBluetoothService,
  'connect' | 'disconnect' | 'getLatestData' | 'isConnected' | 'on' | 'off'
>;

export type SmartRowBluetoothPort = Pick<
  SmartRowBluetoothService,
  'connect' | 'disconnect' | 'reset' | 'snapshot' | 'on' | 'off' | 'diagnostics'
>;

/** Port for an external heart-rate monitor BLE integration. */
export type HeartRateBluetoothPort = Pick<
  HeartRateBluetoothService,
  | 'connect'
  | 'disconnect'
  | 'isConnected'
  | 'getSamples'
  | 'simulateSample'
  | 'simulateConnected'
  | 'simulateDisconnected'
  | 'on'
  | 'off'
>;

/** Port for water-route catalogue queries / imports. */
export type RoutePort = Pick<
  RouteService,
  | 'getAllRoutes'
  | 'getRouteById'
  | 'searchRoutes'
  | 'createRoute'
  | 'updateRoute'
  | 'deleteRoute'
  | 'importRouteFromRownative'
  | 'findRouteByRownativeId'
>;

/**
 * Port for the athlete's planned workouts on intervals.icu.
 *
 * Reached with the OAuth access token a signed-in rower already has, so the
 * calendar is available without asking them for an API key (#67 and #445 —
 * this port is now the only way in, the local library was retired with the
 * `workoutGeneratorService` it lived in).
 */
export type IntervalsIcuWorkoutPort = Pick<
  IntervalsIcuWorkoutService,
  'fetchPlannedRowingWorkouts' | 'toStructuredWorkout'
>;

/** Port for workout session lifecycle + history. */
export type WorkoutPort = Pick<
  WorkoutService,
  | 'startSession'
  | 'endSession'
  | 'pauseSession'
  | 'resumeSession'
  | 'updateSessionWithPM5Data'
  | 'updateSessionHeartRate'
  | 'updateWorkoutProgress'
  | 'getCurrentSession'
  | 'getSessionById'
  | 'getAllSessions'
  | 'getSessionsByRoute'
  | 'getRecentSessions'
  | 'getStats'
  | 'deleteSession'
  | 'exportSessionsAsJSON'
  | 'exportSessionsAsCSV'
>;

/** Port for OAuth authentication via intervals.icu. */
export type AuthPort = Pick<
  AuthService,
  | 'startLogin'
  | 'handleCallback'
  | 'logout'
  | 'getUser'
  | 'getAccessToken'
  | 'getLastError'
  | 'getLastErrorClass'
  | 'refreshAccessToken'
  | 'scheduleRefresh'
  | 'isAuthenticated'
>;

/** Port for rownative course discovery/import. */
export type RownativePort = Pick<
  RownativeService,
  | 'getCourseIndex'
  | 'getBundledIndex'
  | 'searchCourses'
  | 'importCourse'
  | 'importCourseById'
  | 'resolveCourseId'
  | 'fetchCourseGeometry'
  | 'onGeometryEvent'
  | 'isTracing'
  | 'geometrySettled'
  | 'setGeometryHold'
  | 'releaseHeldGeometry'
  | 'refreshGeometry'
>;

/**
 * Port for route geospatial data enrichment.
 *
 * Unlike the aliases above this is a *method surface*, not the concrete class,
 * so a test or story can satisfy it with a plain object of stubs rather than
 * an instance of `RouteEnrichmentService`.
 */
export type RouteEnrichmentPort = Pick<
  RouteEnrichmentService,
  'enrichRoute' | 'readCached' | 'clearCache' | 'clearAllCache'
>;

/**
 * #762 VP-34 — the landscape around a route out to the far plane (terrain,
 * land cover, built form). `load` never rejects; each layer says whether it
 * came from the network, the cache, or is unavailable.
 */
export type LandscapePort = Pick<LandscapeService, 'load'>;

/** #1181 — a catalogue course's pre-baked landscape bundle; `forget` for Retry. */
export type LandscapeBundlePort = Pick<LandscapeBundleLoader, 'load' | 'forget'> &
  Partial<Pick<LandscapeBundleLoader, 'loadAllChunks'>>;

/** `terrain-heightmap` — a catalogue course's 30 m terrain file. */
export type TerrainGridPort = Pick<TerrainGridLoader, 'load'>;

/** `seen-buildings` — a catalogue course's buildings file. */
export type CourseBuildingsPort = Pick<CourseBuildingsLoader, 'load'>;

/**
 * Port for uploading a completed row to intervals.icu (issue #221, R3).
 */
export type ActivityUploadPort = Pick<IntervalsIcuActivityService, 'uploadActivity'>;

/**
 * Port for the FIT Activity encoder (#892 Phase 2). The adapter is a module,
 * reached by dynamic import so it stays out of the main chunk, so the port
 * picks from the module's type. Its contract lives in
 * src/__tests__/contracts/FitEncoderPort.contract.ts.
 */
export type FitEncoderPort = Pick<typeof FitEncoderModule, 'encodeSession'>;

/**
 * Port for driving prescribed workout targets into whatever the current rower
 * source is (issue #445).
 *
 * The simulator implementation records the pace/power targets for the physics
 * hook to read back; the FTMS and PM5 implementations stub the write out with
 * a one-time console warning (D3(a), NFR5). `useWorkoutTargetController`
 * depends only on this port so a follow-up issue can wire real hardware
 * without touching the panel or controller.
 */
export type RowerTargetPort = Pick<SimulatorRowerTargetService, 'setTargets'>;

/**
 * Port for the synthesised sound bed (issue #339).
 *
 * Silent until a rower switches it on, so every call-site may be made before
 * `enable()` and the service answers by doing nothing.
 */
export type AudioPort = Pick<
  AudioService,
  | 'enable'
  | 'disable'
  | 'isEnabled'
  | 'setVolume'
  | 'getVolume'
  | 'splash'
  | 'cue'
  | 'startWater'
  | 'stopWater'
>;

/**
 * Port for crash telemetry submission (issue #473).
 *
 * The service owns redaction, dedupe, rate limits and the (stubbed in
 * Phase 1) transport. Call-sites — boot (FR1) and the two error
 * boundaries (FR2) — depend only on this port so a Phase 3 transport
 * swap does not touch them.
 */
export type CrashReporterPort = Pick<
  CrashReporterService,
  'reportCrash' | 'getLastSubmissionError' | 'getSessionId'
>;

/**
 * Port for the per-browser crash-reports opt-out setting (issue #473, FR8).
 *
 * Mirrors `DefaultRoutePreferencePort`: a Pick of the methods the SettingsPanel
 * and reporter actually need, so Postgres (#37) can replace the adapter
 * without touching call-sites.
 */
export type CrashReportsPreferencePort = Pick<
  CrashReportsPreferenceStore,
  'isEnabled' | 'setEnabled' | 'subscribe'
>;

/**
 * Port for the per-athlete rower appearance preference (issue #474).
 *
 * Backed by `localStorage` today under `virtualrow:appearance:v1`; the shape
 * is storage-agnostic so a future Postgres backing (#37) swaps the adapter
 * without touching the hook or picker.
 */
export type RowerAppearancePort = Pick<RowerAppearanceService, 'read' | 'write'>;

/**
 * Port for the signed-out demo-route placeholder workout (#472 FR2).
 *
 * Returns a bundled `StructuredWorkout` so a guest on the Charles demo
 * route sees the block-strip overlay without an intervals.icu round-trip.
 * The port exists so unit tests and the Playwright signed-out smoke can
 * swap the demo workout for a stub through the DI, rather than monkey-patch
 * `IntervalsIcuWorkoutService` or leak a test seam onto `window`.
 */
export type DemoWorkoutPort = Pick<DemoWorkoutService, 'getDemoWorkout'>;

/**
 * Port for the rownative Speed Orders API (#415).
 *
 * Read-only on purpose: submitting an erg time to an on-water speed order
 * would put a row nobody rowed outside onto somebody else's leaderboard.
 * The `Pick` lists exactly the two reads the feature needs — adding a
 * `submit` is a deliberate act with a failing surface test attached (see
 * `challengesService.test.ts`, "the port has no write method").
 */
export type ChallengesPort = Pick<ChallengesService, 'listChallenges' | 'challengeResults'>;

/**
 * Port for live-rower presence on the current route (issue #438, FR10).
 *
 * The port exists so the engine's ride scene and the Routes screen depend
 * on the contract, not the transport: Phase 1 is a canned-feed stub, Phase 3
 * swaps it for a WSS adapter talking to the `RouteRoom` Durable Object
 * without a wider refactor. The `Pick` is intentional — a stub is a
 * plain-object (no `as unknown as` cast, #204).
 */
export type PresencePort = Pick<PresenceService, 'connect' | 'publish' | 'remoteRowers$'>;

/**
 * Port for the public per-route presence-counts endpoint (issue #438,
 * FR6). Independent of `PresencePort` because the Routes screen never
 * opens a WS — one HTTP request per poll serves N visible routes.
 */
export type PresenceCountsPort = Pick<PresenceCountsService, 'fetchCounts'>;

/**
 * Aggregate of every port the app composition root needs. Consumed by the
 * pre-#542 `ServicesProvider` and the `useServices()` hook.
 */
export interface Services {
  workoutService: WorkoutPort;
  routeService: RoutePort;
  intervalsIcuWorkoutService: IntervalsIcuWorkoutPort;
  pm5BluetoothService: PM5BluetoothPort;
  ftmsBluetoothService: FTMSBluetoothPort;
  smartRowBluetoothService: SmartRowBluetoothPort;
  heartRateBluetoothService: HeartRateBluetoothPort;
  authService: AuthPort;
  rownativeService: RownativePort;
  routeEnrichmentService: RouteEnrichmentPort;
  /** #762 — optional so a test bundle without it simply never loads a landscape. */
  landscapeService?: LandscapePort;
  /** #1181 — optional: without it every route's landscape is asked of the live services. */
  landscapeBundles?: LandscapeBundlePort;
  /** `terrain-heightmap` — optional: without it the terrain is the landscape's own grid. */
  terrainGrids?: TerrainGridPort;
  /** `seen-buildings` — optional: without it the buildings are the bundle's. */
  courseBuildings?: CourseBuildingsPort;
  intervalsIcuActivityService: ActivityUploadPort;
  rowerTargets: RowerTargetPort;
  audioService: AudioPort;
  crashReporterService: CrashReporterPort;
  crashReportsPreferenceStore: CrashReportsPreferencePort;
  demoWorkoutService: DemoWorkoutPort;
  challengesService: ChallengesPort;
  /**
   * #438 — optional so a flag-off build (NFR6) can omit the adapter entirely.
   * The ride page treats `undefined` as "multiplayer disabled".
   */
  presenceService?: PresencePort;
  /** #438 FR6 — optional for the same reason as `presenceService`. */
  presenceCountsService?: PresenceCountsPort;
}
