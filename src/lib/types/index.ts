// Concept2 PM5 Bluetooth Service UUIDs and characteristics
export const PM5_SERVICE_UUID = '0xCE060000-43E5-11E4-916C-0800200C9A66';
export const PM5_RX_CHAR_UUID = '0xCE060001-43E5-11E4-916C-0800200C9A66';
export const PM5_TX_CHAR_UUID = '0xCE060002-43E5-11E4-916C-0800200C9A66';

// Route coordinates
export interface Coordinate {
  lat: number;
  lng: number;
}

/**
 * Where an imported route's polyline came from (issue #194).
 *
 * - `track`        a legacy user-attached track (the attach flow was removed
 *                  in #1202), or an upstream traced path
 * - `polygon-path` a path-shaped polygon already in the course file
 * - `osm-derived`  walked along OpenStreetMap waterway centrelines
 * - `gate-chain`   start/finish gate centroids only, so straight lines between
 */
/**
 * Where a route's line came from. `track` is a line the rower attached;
 * `path` is the course file's own top-level `path` (rownative/courses#23,
 * #747).
 */
export type GeometrySource = 'track' | 'path' | 'polygon-path' | 'osm-derived' | 'gate-chain';

/**
 * Lives here, not in `routeEnrichmentService`, so lightweight consumers
 * (and the Playwright tsconfig, which includes `src/lib/types` but not the
 * enrichment service and its transitive imports) can reference it without
 * pulling in the whole service.
 *
 * `routeEnrichmentService` re-exports this union so existing imports like
 * `import type { SceneryProfile } from '.../routeEnrichmentService'` keep
 * working.
 */
export type SceneryProfile =
  | 'forest'
  | 'residential'
  | 'commercial'
  | 'farmland'
  | 'beach'
  | 'wetland'
  | 'fallback'
  // #712 FR1: richer biome variants (phase 1).
  | 'scrub'
  | 'woodland'
  | 'forest-medium'
  | 'forest-high'
  | 'village'
  | 'town'
  | 'small-city'
  | 'parkland'
  | 'orchard';

// Route enrichment metadata (optional - only present when route has been enriched)
export interface RouteEnrichmentMetadata {
  enrichedAt: number; // timestamp when enrichment was performed
  hasElevationData: boolean;
  hasOSMData: boolean;
  waterBodyType: 'river' | 'canal' | 'lake' | 'stream' | 'unknown';
  defaultBankWidth: number;
  pointCount: number; // number of enriched coordinate points
}

// Water route definition
/** #752 FR1: a leg between two gates that runs over land for `metres`. */
export interface LandCrossing {
  fromGate: string;
  toGate: string;
  metres: number;
  from: Coordinate;
  to: Coordinate;
}

export interface WaterRoute {
  id: string;
  name: string;
  description: string;
  distance: number; // in kilometers
  difficulty: 'easy' | 'moderate' | 'hard';
  location: string;
  coordinates: Coordinate[];
  elevationGain: number;
  estimatedTime: number; // in minutes
  imageUrl?: string | undefined;
  tags: string[];
  createdAt: Date;
  userRating?: number;
  source?: 'manual' | 'imported' | 'rownative' | undefined;
  /** Identifier of this route in its source system (e.g. a rownative course id). */
  externalId?: string | undefined;
  /** How `coordinates` was arrived at. Set for every rownative import. */
  geometrySource?: GeometrySource | undefined;
  /**
   * Distance the source system reports, in metres, kept for display only.
   *
   * `distance` is always measured from `coordinates`, so the card and the boat
   * can never disagree; rownative's `distance_m` is a straight-line gate chain
   * by definition and is shown alongside ours when the two differ materially.
   */
  externalDistanceMeters?: number | undefined;
  /**
   * #747 FR3: why a better line was refused at import, e.g. "Course path
   * ignored: ...". Shown on the route card.
   */
  geometryWarnings?: string[] | undefined;
  /**
   * #752 FR1: legs of a gates-only course whose straight line crosses land,
   * found against the water fetched for the course. Shown on the route card,
   * and drawn dashed on the map.
   */
  landCrossings?: LandCrossing[];
  /**
   * #753 FR1: the gate centres where the course turns back (stake races).
   * The engine marks each with a turn buoy.
   */
  stakeTurns?: Coordinate[] | undefined;
  enrichment?: RouteEnrichmentMetadata; // Optional enrichment metadata
}

/**
 * One second of a row, as the rower and strap reported it (issue #221, R1).
 *
 * Optional fields are absent rather than zero when the hardware said nothing:
 * a row with no strap must not encode as a row at 0 bpm.
 */
export interface ActivitySample {
  /** Seconds since session start. Strictly increasing; a pause leaves a gap. */
  t: number;
  /** Cumulative metres rowed. */
  distance: number;
  /** Seconds per 500 m. */
  pace?: number | undefined;
  /** Watts. */
  power?: number | undefined;
  /** Strokes per minute. */
  cadence?: number | undefined;
  /** Beats per minute. */
  heartRate?: number | undefined;
  /** Position on the route polyline at this distance. */
  lat?: number | undefined;
  lng?: number | undefined;
  // #999 FR2 — per-stroke PM5 fields, forwarded into FIT developer fields on
  // the record message. Absent on FTMS rowers and in the second between
  // strokes, which the FIT encoder treats as a hole rather than a zero.
  driveLength?: number | undefined;
  driveTime?: number | undefined;
  strokeRecoveryTime?: number | undefined;
  peakDriveForce?: number | undefined;
  averageDriveForce?: number | undefined;
  workPerStroke?: number | undefined;
  strokeCount?: number | undefined;
  /** #1714 FR6 — cumulative kcal (FIT record `calories`). */
  calories?: number | undefined;
  /** #1714 FR6 — FTMS resistance level (FIT record `resistance`). */
  resistanceLevel?: number | undefined;
}

// Workout session data
/**
 * #1125 FR4 — a single transition between structured-workout segments,
 * recorded by the UI as `WorkoutProgressController.update` advances. The
 * FIT encoder reads a list of these to emit one lap per interval.
 */
export interface IntervalBoundary {
  /** Session-relative elapsed seconds when the segment ended. */
  time: number;
  /** Session distance at the segment end. */
  distance: number;
  /** Lap intensity (`active` for work/warmup/cooldown/interval, `rest` for rest). */
  intensity: 'active' | 'rest';
}

/**
 * #1180 FR3 — a boundary emitted by {@link WorkoutProgressController.update}
 * in the same tick that crossed it. Carries the segment index that just
 * ended so the FIT encoder can tag the lap.
 */
export interface IntervalBoundaryEvent extends IntervalBoundary {
  segmentIndex: number;
}

/**
 * #1410 (RR-13) FR5 — the race inside a row: where it started and finished on
 * the row's own clock and monitor metres, and the name the row takes.
 */
export interface RaceSegment {
  /** "Race: <route> <distance> m, <place> of <n>". */
  readonly title: string;
  readonly startSeconds: number;
  readonly startDistance: number;
  readonly endSeconds: number;
  readonly endDistance: number;
}

export interface WorkoutSession {
  id: string;
  routeId: string;
  routeName: string;
  startTime: Date;
  endTime?: Date;
  duration: number; // in seconds
  distance: number; // in meters
  averagePace: number; // seconds per 500m
  calories: number;
  heartRateSamples?: HeartRateSample[]; // heart rate samples captured during session
  /** 1 Hz activity stream (issue #221, R1) — what the FIT encoder writes records from. */
  samples: ActivitySample[];
  heartRateAvg?: number | undefined; // persisted average bpm at end of session
  heartRateMax?: number | undefined; // persisted max bpm at end of session
  splits: Split[];
  isActive: boolean;
  structuredWorkoutId?: string | undefined; // Optional link to a structured workout
  workoutProgress?: WorkoutProgress; // Progress through structured workout (if applicable)
  /**
   * #1125 FR4 — recorded as the structured workout advances from one segment
   * to the next. The FIT encoder uses this to emit one lap per workout
   * interval, with `intensity` set to `active` (work, warmup, cooldown,
   * interval) or `rest`. Absent when no structured workout ran.
   */
  intervalBoundaries?: IntervalBoundary[];
  rowerType?: RowerType | undefined; // Which rower device was connected at session start
  hrConnectedAtStart?: boolean | undefined; // Whether HR monitor was connected when session started
  /**
   * #1127 FR1 — which device supplied the HR samples on this row. Set the
   * first time a sample is recorded; subsequent samples from the other
   * source are dropped so the average isn't double-counted (a PM5 broadcasts
   * HR at 4 Hz, a paired strap at 1 Hz, so recording both skewed every
   * number). The strap wins when both are connected; the PM5 is the
   * fallback when no strap is present.
   */
  hrSource?: 'strap' | 'pm5';
  isGuest?: boolean | undefined; // True for anonymous/guest sessions — excluded from history
  /** intervals.icu activity id, set once the row has been uploaded (issue #221, AC6.2). */
  uploadedActivityId?: string;
  /**
   * Drag factor average captured from the PM5 end-of-workout summary
   * (0x0039). Written to FIT as a developer field on the session message
   * so intervals.icu shows it on the row summary (#999 FR3 follow-up).
   * Absent on FTMS sessions and on PM5 sessions that disconnected before
   * the summary frame arrived.
   */
  dragFactor?: number;
  /** #1714 FR5 — one record per stroke, for the FIT file's stroke records and the Logbook. */
  strokes?: import('../domain/strokeStream').StrokeRecord[];
  /** #1714 FR4 — the PM5's own split/interval records (0x0037 + 0x0038), in order. */
  deviceSplits?: import('../domain/deviceRecords').DeviceSplit[];
  /** #1714 FR4 — the PM5's end-of-workout summary (0x0039 + 0x003A + 0x003C). */
  deviceSummary?: import('../domain/deviceRecords').DeviceSummary;
  /** #1714 FR3 — a strap's RR intervals across the row. */
  rrIntervals?: import('../domain/deviceRecords').RrInterval[];
  /** #1714 FR10 — the rower and strap that recorded the row. */
  devices?: import('../domain/deviceRecords').ConnectedDevice[];
  /**
   * #1181 FR4 — what the row's scenery was built from: `bundle` (the
   * course's pre-baked bundle), `osm` / `osm-no-elevation` (asked live) or
   * `fallback` (the generic scenery). The last value seen during the row.
   */
  enrichmentSource?: 'osm' | 'osm-no-elevation' | 'fallback' | 'bundle';
  /** #1410 (RR-13) FR5 — a race rowed in this session: its lap and the row's name. */
  race?: RaceSegment;
  /**
   * #1425 (RR-27) FR2 — a row begun part-way ("Start alongside"): metres of
   * the route already behind the boat at the first stroke, along its
   * direction of travel. Unset for a row from the start. FR3: such a row
   * never counts for route records, ghosts, challenges or rankings.
   */
  startOffsetM?: number;
  /**
   * #1137 FR4/FR5 — one entry per PM5 stroke whose 0x003D force curve
   * arrived while the row was running. Absent on FTMS rows and on PM5 rows
   * whose monitor never sent a curve. Kept with the row's streams in
   * IndexedDB, never in the localStorage summary.
   */
  forceCurves?: ForceCurveStroke[];
}

/**
 * #1137 — one stroke's force curve as it was recorded: when the curve
 * completed (session-relative seconds and metres) and its samples in
 * Newtons, in the PM5's own point count.
 */
export interface ForceCurveStroke {
  t: number;
  distance: number;
  curve: number[];
  /** #1109 D1 — what the curve is sampled against; absent on rows before #1109 (time). */
  axis?: 'distance' | 'time';
  /** #1109 FR2 — the PM5's drive length for this stroke (0x0035), metres. */
  driveLength?: number;
}

/**
 * Lean per-row summary persisted to `localStorage` (#1131 FR1).
 *
 * Every field but the stream counts and `samples`/`heartRateSamples`/`splits`
 * is a `WorkoutSession` field verbatim: the row's identity, where it ran and
 * how it came out. The three *Count fields let callers tell which row has
 * stream records in IndexedDB without opening a cursor — `bestRowOnRoute`
 * uses `sampleCount` to skip rows written before the 1 Hz sample stream
 * existed, for example.
 *
 * Under 1 kB per row, so 30 one-hour rows fit well under the ~5 MB origin
 * quota (AC1).
 */
export interface WorkoutSummary {
  id: string;
  routeId: string;
  routeName: string;
  startTime: Date;
  endTime?: Date;
  duration: number;
  distance: number;
  averagePace: number;
  calories: number;
  isActive: boolean;
  isGuest?: boolean;
  structuredWorkoutId?: string;
  rowerType?: RowerType;
  hrConnectedAtStart?: boolean;
  uploadedActivityId?: string;
  dragFactor?: number;
  enrichmentSource?: WorkoutSession['enrichmentSource'];
  /** #1425 (RR-27) — see `WorkoutSession.startOffsetM`. */
  startOffsetM?: number;
  /** Number of 1 Hz activity samples kept in the stream record. */
  sampleCount: number;
  /** Number of split records. */
  splitCount: number;
}

/**
 * The streams half of a stored row (#1131 FR2). Lives in IndexedDB, keyed by
 * session id. Loaded on demand when a caller needs ghost replay or the
 * session summary chart.
 */
export interface WorkoutStreams {
  id: string;
  samples: ActivitySample[];
  heartRateSamples?: HeartRateSample[];
  /**
   * Average and max bpm live here, not in the localStorage summary: heart
   * rate is health data and must not sit in clear-text storage (CodeQL
   * js/clear-text-storage-of-sensitive-data, the maintainer 12-11).
   */
  heartRateAvg?: number;
  heartRateMax?: number;
  splits: Split[];
  intervalBoundaries?: IntervalBoundary[];
  workoutProgress?: WorkoutProgress;
  /** #1137 FR5 — the row's per-stroke force curves (PM5 only). */
  forceCurves?: ForceCurveStroke[];
  /** #1714 — the per-stroke records, PM5 split records and summary, RR intervals and devices. */
  strokes?: WorkoutSession['strokes'];
  deviceSplits?: WorkoutSession['deviceSplits'];
  deviceSummary?: WorkoutSession['deviceSummary'];
  rrIntervals?: WorkoutSession['rrIntervals'];
  devices?: WorkoutSession['devices'];
}

// Individual split data (500m segments typical for rowing)
export interface Split {
  distance: number; // in meters
  time: number; // in seconds
  pace: number; // seconds per 500m
  power?: number | undefined; // watts
  heartRate?: number | undefined;
  timestamp: Date;
}

export type RowerType = 'pm5' | 'ftms' | 'smartrow';

/** Shared live readings from the selected rower. */
export interface PM5Data {
  pace?: number | undefined; // seconds per 500m (optional, may not always be available)
  distance: number; // in meters
  elapsedTime: number; // seconds since the row began (PM5 centiseconds x 0.01; FTMS whole seconds)
  /** PM5 says this reading is in an interval's rest (workout state 3). #1124. */
  resting?: boolean;
  power?: number | undefined; // watts
  cadence?: number | undefined; // strokes per minute
  heartRate?: number | undefined;
  calories?: number | undefined;
  intervals?: number;
  averagePace?: number | undefined;
  // Per-stroke mechanics from PM5 stroke-data (0x0035). Undefined on FTMS or
  // before the first stroke frame arrives (issue #999 FR1).
  /** Drive length in metres. */
  driveLength?: number;
  /** Drive phase duration in seconds. */
  driveTime?: number;
  /** Recovery phase duration in seconds. */
  strokeRecoveryTime?: number;
  /** Distance travelled during the stroke, metres. */
  strokeDistance?: number;
  /** Peak drive force in Newtons (wire is 0.1 lbf; the parser converts). */
  peakDriveForce?: number;
  /** Mean drive force in Newtons. */
  averageDriveForce?: number;
  /** Work per stroke in Joules. */
  workPerStroke?: number;
  /** Cumulative stroke count reported by the PM5. */
  strokeCount?: number | undefined;
  /**
   * #1178 FR3 — true once no stroke power has arrived for 6 s: `power` is
   * then 0 for the stream and the HUD shows "--". Undefined before the
   * first stroke and on FTMS rowers.
   */
  powerStale?: boolean;
  /**
   * #1178 FR2 — the monitor's own whole-workout average power from
   * additional-status-2 (0x0033). Carried separately so it never overwrites
   * the live stroke `power`.
   */
  averagePower?: number;
  /**
   * #1178 FR2 — split/interval average power from additional-status-2
   * (0x0033). Resets at each split boundary on the PM5.
   */
  splitAvgPower?: number;
  /**
   * #1178 FR2 — split/interval average pace (seconds per 500 m) from
   * additional-status-2 (0x0033).
   */
  splitAvgPace?: number;
  /**
   * Drag factor average from the PM5 end-of-workout summary (0x0039), a
   * dimensionless integer typically 90–220 on a Concept2. Set once, when
   * the row ends; absent on FTMS rowers (#999 FR3 follow-up).
   */
  dragFactor?: number;
  /**
   * Latest reassembled force curve for one stroke (Newtons), from PM5
   * characteristic 0x003D (#1137 FR1). Set when a stroke's last force-curve
   * packet arrives, left in place until the next completes. Absent on FTMS.
   */
  forceCurve?: readonly number[];
  /**
   * What `forceCurve` is sampled against (#1109 D1): `distance` from 0x0043,
   * one point per 3.5/3 inch of handle travel; `time` from 0x003D or a CSAFE
   * read.
   */
  forceCurveAxis?: 'distance' | 'time';
  // ── #1714 FR1 — the rest of what a PM5 sends ──────────────────────────
  /** 0x0031: OBJ_WORKOUTTYPE_T (0 just row, 1 just row with splits, … 8 variable interval). */
  workoutType?: number;
  /** 0x0031: OBJ_INTERVALTYPE_T of the current interval (2 = rest). */
  intervalType?: number;
  /** 0x0031: OBJ_WORKOUTSTATE_T (3 = interval rest, 10/11 workout end). */
  workoutState?: number;
  /** 0x0031: 0 inactive, 1 active. */
  rowingState?: number;
  /** 0x0031: OBJ_STROKESTATE_T (2 drive, 4 recovery, …). */
  strokeState?: number;
  /** 0x0031: metres of the finished intervals before this one. */
  totalWorkDistance?: number;
  /** 0x0031: the interval's target (seconds for a time piece, else metres or calories). */
  workoutDuration?: number;
  /** 0x0031: 0 time, 0x40 calories, 0x80 distance, 0xC0 watts. */
  workoutDurationType?: number;
  /** 0x0031: the drag factor as the PM5 measures it now, stroke by stroke (0 before the first). */
  strokeDragFactor?: number;
  /** 0x0032: boat speed, m/s. */
  speed?: number;
  /** 0x0032: metres rowed in the current rest. */
  restDistance?: number;
  /** 0x0032: rest seconds left (counts down). */
  restTime?: number;
  /** 0x0032 / 0x0038 / 0x003C: 0 RowErg, 64 BikeErg, 128 SkiErg… */
  ergMachineType?: number;
  /** 0x0033: the PM5's split/interval counter. */
  intervalCount?: number;
  /** 0x0033: split/interval average calorie rate, kcal/h. */
  splitAvgCalories?: number;
  /** 0x0033: the last split's time, seconds. */
  lastSplitTime?: number;
  /** 0x0033: the last split's distance, metres (0 on a distance split). */
  lastSplitDistance?: number;
  /** 0x0036: the stroke's calorie rate, kcal/h. */
  strokeCaloricBurnRate?: number;
  /** 0x0036: projected time to finish, seconds. */
  projectedWorkTime?: number;
  /** 0x0036: projected metres at the end of the piece. */
  projectedWorkDistance?: number;
  /** 0x0037 / 0x0038: the latest half split record; WorkoutService merges them. */
  deviceSplit?: import('../domain/deviceRecords').DeviceSplitPart;
  /** 0x0039 / 0x003A / 0x003C: the latest end-of-workout fields. */
  deviceSummary?: import('../domain/deviceRecords').DeviceSummary;
  // ── #1714 FR2 — the rest of what an FTMS rower sends ──────────────────
  /** FTMS Average Stroke Rate, spm. */
  averageStrokeRate?: number;
  /** FTMS Resistance Level (unitless, the machine's own scale). */
  resistanceLevel?: number;
  /** FTMS Energy Per Hour, kcal/h. */
  energyPerHour?: number;
  /** FTMS Energy Per Minute, kcal/min. */
  energyPerMinute?: number;
  /** FTMS Metabolic Equivalent (MET). */
  metabolicEquivalent?: number;
  /** FTMS Remaining Time, seconds. */
  remainingTime?: number;
}

// Single heart rate sample captured from BLE Heart Rate Measurement characteristic
export interface HeartRateSample {
  bpm: number;
  timestamp: Date;
  /**
   * Seconds on the row's own clock (the record timeline) when the beat
   * arrived, so it lines up with the records across pauses and rests. Absent
   * before the rower's first reading and on rows saved before it existed.
   */
  t?: number | undefined;
  /** #1714 FR3 — RR intervals (ms) the strap sent with this beat, when it sends them. */
  rrIntervals?: number[] | undefined;
  /** #1714 FR3 — the strap's cumulative energy expended, kJ, when it sends it. */
  energyExpended?: number | undefined;
}

// Bluetooth device connection state
export interface BluetoothDeviceState {
  isConnected: boolean;
  deviceName?: string;
  battery?: number;
  lastUpdate?: Date;
  error?: string;
}

// Map layer definitions
export interface MapLayer {
  id: string;
  name: string;
  type: 'satellite' | 'terrain' | 'streets';
  attribution: string;
  url: string;
  enabled: boolean;
}

// User profile
export interface UserProfile {
  id: string;
  name: string;
  email: string;
  favoriteRoutes: string[];
  personalBest: {
    routeId: string;
    time: number;
    pace: number;
  }[];
  totalDistance: number;
  totalWorkouts: number;
  preferences: {
    units: 'metric' | 'imperial';
    theme: 'light' | 'dark';
    notifications: boolean;
  };
}

/**
 * Authenticated user from intervals.icu OAuth.
 * Access token is never included here — it lives in AuthService memory only.
 */
export interface AuthUser {
  /** intervals.icu athlete ID (e.g. "i12345") */
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | undefined;
  /**
   * Athlete gender from the intervals.icu profile `sex` field; undefined if
   * unset. When set, this is the authoritative source for the on-screen
   * rower model — the CrewPicker is hidden from that athlete and any stored
   * `virtualrow:crew` value is ignored (issues #232, #443).
   */
  gender?: 'male' | 'female' | undefined;
}

/** OAuth token pair. Access token is memory-only; refresh token in sessionStorage. */
export interface OAuthTokens {
  accessToken: string;
  /** Seconds until the access token expires (relative to issuance) */
  expiresIn: number;
  /** Unix timestamp (ms) at which the access token expires */
  expiresAt: number;
  refreshToken?: string | undefined;
  tokenType: string;
  athleteId: string;
}

// Bluetooth message types for PM5 communication
export interface PM5Message {
  type: string;
  data: unknown;
}

// Route creation/editing
export interface RouteFormData {
  name: string;
  description: string;
  location: string;
  difficulty: 'easy' | 'moderate' | 'hard';
  coordinates: Coordinate[];
  tags: string[];
  imageUrl?: string | undefined;
  distanceKm?: number;
  estimatedTimeMin?: number;
  source?: WaterRoute['source'];
  externalId?: WaterRoute['externalId'];
  geometrySource?: WaterRoute['geometrySource'];
  externalDistanceMeters?: WaterRoute['externalDistanceMeters'];
  geometryWarnings?: WaterRoute['geometryWarnings'];
  /** #753 FR1: gate centres where the course turns back. */
  stakeTurns?: WaterRoute['stakeTurns'];
}

// Structured workout with intervals (like intervals.icu)
export interface StructuredWorkout {
  id: string;
  name: string;
  description: string;
  type: 'intervals' | 'steady-state' | 'pyramid' | 'custom';
  segments: WorkoutSegment[];
  totalDuration: number; // in seconds
  totalDistance?: number; // in meters (optional)
  targetMetric: 'pace' | 'power' | 'heartRate' | 'distance' | 'time';
  createdAt: Date;
  source?: 'intervals.icu' | 'manual' | 'imported';
  externalId?: string; // For intervals.icu integration
  routeId?: string; // Optional: specific route to use with this workout
}

/**
 * One step of an intervals.icu planned workout, as returned by their
 * `/api/v1/athlete/<id>/events` endpoint and mapped through
 * `intervalsIcuWorkoutService.buildBlocks` (issue #445). This is the shape
 * the fetch layer speaks; `WorkoutSegment` is the shape the rest of the app
 * runs against, and `toStructuredWorkout` bridges the two.
 */
export interface IntervalBlock {
  id: string;
  type: WorkoutSegment['type'];
  label: string;
  /** Seconds; 0 for a distance block. */
  durationSec: number;
  /** #1139 FR6 — metres, for a distance block (intervals.icu `500mtr`). */
  distanceM?: number;
  targetPowerWatts?: number | undefined;
  targetPaceMin?: number | undefined;
  targetPaceMax?: number | undefined;
  /** #1139 FR1 — strokes-per-minute band from the intervals.icu step. */
  targetRateMin?: number;
  targetRateMax?: number;
  /** #1674 AC16 — heart-rate zone band (1-based) from an intervals.icu `hr_zone` target. */
  targetHrZoneMin?: number;
  targetHrZoneMax?: number;
  intensity?: WorkoutSegment['intensity'] | undefined;
}

export interface WorkoutPlan {
  id: string;
  name: string;
  summary: string;
  scheduledDate?: string | undefined;
  source: 'intervals.icu' | 'manual' | 'imported';
  blocks: IntervalBlock[];
  totalDurationSec: number;
}

// Individual segment/interval in a structured workout
export interface WorkoutSegment {
  id: string;
  order: number;
  type: 'warmup' | 'work' | 'rest' | 'cooldown' | 'interval';
  duration?: number | undefined; // in seconds (null for distance-based)
  distance?: number | undefined; // in meters (null for time-based)
  targetPaceMin?: number | undefined; // min pace in seconds per 500m
  targetPaceMax?: number | undefined; // max pace in seconds per 500m
  targetPower?: number | undefined; // in watts
  targetHeartRateMin?: number; // in bpm
  targetHeartRateMax?: number; // in bpm
  intensity?: 'recovery' | 'zone1' | 'zone2' | 'zone3' | 'zone4' | 'zone5' | 'max' | undefined;
  cadence?: number; // target strokes per minute
  /** #1139 FR1 — stroke-rate band, e.g. r18–20 UT2. Judged on a 4-stroke rolling mean. */
  targetRateMin?: number | undefined;
  targetRateMax?: number | undefined;
  repeat?: number | undefined; // number of repetitions
  description?: string;
}

// Workout progress tracking during active structured workout
export interface WorkoutProgress {
  workoutId: string;
  currentSegmentIndex: number;
  currentSegment: WorkoutSegment;
  segmentElapsedTime: number; // seconds into current segment
  segmentProgress: number; // percentage (0-100)
  totalElapsedTime: number; // seconds into entire workout
  totalProgress: number; // percentage (0-100)
  /**
   * Whether the rower is meeting the segment's target metrics. `null` during
   * the first seconds of a segment with targets and no usable sample yet —
   * the panel shows a neutral "Settling…" state rather than a false "On
   * target" (#1179 FR4).
   */
  isOnTarget: boolean | null;
  deviationPercent?: number; // how far off target (positive = too fast, negative = too slow)
  isComplete?: boolean; // true when the final segment has completed
  /**
   * #1127 FR5 — per-metric deviation, so the panel can colour by the worst
   * offender instead of whichever target happened to be checked last. Each
   * value is signed in the same direction as `deviationPercent`: positive
   * means the rower is above the band (too fast for pace, too high for power
   * or HR), negative means below. A metric is absent when the segment has no
   * target for it or the metric has not yet been sampled.
   */
  /**
   * #1139 FR3 — set on a rest segment to the time left until the rest ends.
   * Zero on an active segment. The HUD reads this directly rather than
   * recomputing from `segment.duration - segmentElapsedTime`, which also
   * ticks on active segments.
   */
  restSecondsRemaining?: number;
  /**
   * #1180 FR3 — boundaries crossed by the reading that produced this
   * progress, in order. Empty / absent on a reading that stays inside its
   * current segment; present (and possibly several) on a reading that
   * jumped from a hidden tab or a BLE reconnect.
   */
  boundariesCrossed?: IntervalBoundaryEvent[];
  /**
   * #1606 FR1 — the rolling pace mean (s/500 m) the pace compliance was
   * judged on, so the split tile's gap to the band reads the same number.
   * Absent while there is no usable pace sample.
   */
  paceWindowMean?: number;
  deviations?: {
    pace?: number;
    power?: number;
    hr?: number;
    /** #1139 FR2 — signed deviation from the rate band, positive = too fast. */
    rate?: number;
  };
}

// Global window extensions used by Playwright E2E tests and dev tooling
declare global {
  interface Window {
    __PLAYWRIGHT_TESTING?: boolean | undefined;
    /**
     * #753 FR5 — let a test-mode row rebuild the scene when late route data
     * lands, as a real row does. Off in test mode otherwise, so a spec still
     * creates exactly one device.
     */
    __ROWER3D_REBUILD_ON_ROUTE_CHANGE?: boolean;
    /** #753 FR5 — how many times the host has rebuilt the scene for a new route. */
    __ROWER3D_REBUILDS?: number;
    /**
     * The immersive presentation's state; published outside production builds
     * (`publishXrState`). Structurally mirrors `renderer/engine/xrSession.ts`'s
     * `XrState` — this module must stay out of the engine's import graph (the
     * Playwright tsconfig curates `src/lib/types` without it).
     */
    __ROWER3D_XR_STATE?: {
      readonly state: 'entering' | 'presenting' | 'ended' | 'failed';
      readonly frames: number;
      readonly eyes: number;
      readonly eyeWidth: number;
      readonly eyeHeight: number;
      readonly hud: 'quad-layer' | 'unavailable';
    };
    /**
     * Let a Playwright spec see a row finish (#336). The harness otherwise
     * skips the auto-finish, so a spec that is not about it keeps its row.
     */
    __VIRTUALROW_AUTO_FINISH?: boolean;
    /**
     * #1187 FR6 — run the ride page's tier probe under test seams, where auto
     * otherwise resolves to `basic` without one. Ignored when a tier is pinned.
     */
    __VIRTUALROW_FORCE_TIER_PROBE?: boolean;
    __PM5_DATA?: PM5Data;
    /**
     * Forces a performance mode, independent of `IS_TEST_MODE`.
     *
     * Without this the test flag decided both "are we in a test" and "which
     * effects run", so the postprocessing path could never execute under
     * automation - it was exempt from testing by construction (issue #197).
     * Setting this lets a spec run the full effect stack while still being in
     * test mode. Declared here rather than beside `resolvePerformanceMode`
     * because the Playwright suite type-checks against `src/types` alone, and a
     * spec that has to cast to reach a hook is a spec that keeps compiling
     * after the hook is renamed (#340).
     */
    /**
     * Pin the rendering tier. #455 widened the codomain from the old
     * three tiers to five: `basic` | `low` | `medium` | `high` | `extra-high`.
     * The legacy `auto` string is accepted for one release and aliases
     * `medium` (#455 AC11); legacy `low`/`high` now mean the new five-tier
     * `low`/`high` (both middle tiers), so specs that want today's extremes
     * pin `basic` or `extra-high` explicitly.
     */
    __VIRTUALROW_PERFORMANCE_MODE?:
      | 'basic'
      | 'low'
      | 'medium'
      | 'high'
      | 'extra-high'
      | 'ultra'
      | 'auto';
    /**
     * The live WorkoutService, exposed only under __PLAYWRIGHT_TESTING so an
     * E2E test can start and end sessions without driving the UI.
     *
     * Typed as the narrow surface the tests actually use rather than the whole
     * service: `unknown` forced every call-site through an `any` cast, which
     * meant a renamed method broke the suite at runtime instead of at build.
     */
    __workoutService?: {
      startSession(routeId: string, routeName: string, structuredWorkoutId?: string, rowerType?: RowerType, hrConnectedAtStart?: boolean, isGuest?: boolean): WorkoutSession;
      getCurrentSession(): WorkoutSession | null;
      getAllSessions(): WorkoutSession[];
      endSession(): WorkoutSession | null;
      updateSessionHeartRate(bpm: number, source?: 'strap' | 'pm5'): void;
      exportSessionsAsCSV(): string;
    };
    __PM5_SIMULATOR_PORT?: number;
    // Rower3D telemetry exposed for Playwright assertions
    __ROWER3D_POS?: {
      x: number;
      y: number;
      z: number;
      progress: number;
      angle: number;
      /**
       * `performance.now()` when the frame that wrote this was drawn. On a
       * starved page a reading can be seconds old, so a spec timing the boat
       * times it by this rather than by its own clock.
       */
      at: number;
    };
    __ROWER3D_CAMERA?: {
      position: [number, number, number];
      /** Which of the rig's views the camera is looking through (#328). */
      view?: string;
      /** Vertical field of view in degrees, after the push zoom and aspect (#328, #1186). */
      fov?: number;
      /** #1186 FR5 — vertical angle across the whole canvas, degrees (`fov` spans the clear stage). */
      fovV?: number;
      /** #1186 FR5 — horizontal angle across the canvas, degrees. */
      fovH?: number;
    };
    /** Upper-arm angle through the stroke, published under automation (#273). */
    __ROWER3D_ARM_ANGLE?: number;
    /** Blade tip height in scene units, so a spec can watch it enter the water (#329). */
    __ROWER3D_BLADE_Y?: number;
    /**
     * Whether the boat is inside the sun's shadow camera (#352). Published in
     * test mode so the endurance spec can assert it at a third, a half and the
     * end of a row — it was false past 60 m before the light followed the boat.
     */
    __ROWER3D_SHADOW_FRUSTUM?: { containsBoat: boolean; halfExtent: number };
    /** The ghost boat's distance and world position, for the #338 E2E. */
    __ROWER3D_GHOST_METERS?: number;
    __ROWER3D_GHOST_POS?: [number, number, number];
    /** Seat position along the slide in metres, 0 at the finish (#330). */
    __ROWER3D_SEAT_Z?: number;
    /**
     * Draw the current frame immediately. Test mode only.
     *
     * The renderer clears to a transparent buffer before each render, and a
     * frame is slow enough on a software rasteriser that a screenshot usually
     * lands in the gap rather than on a finished picture (#261).
     */
    __ROWER3D_FORCE_RENDER?: () => void;
    /**
     * Hold the scene still so it can be photographed (#340).
     *
     * Set by a visual-regression spec before the app loads. `time` is the
     * second every animated thing reads instead of the live clock, and
     * `progress` is where along the route the boat is pinned. Read through
     * `readSceneFreeze` in `lib/scene/sceneFreeze.ts`.
     */
    __ROWER3D_FREEZE?: { time: number; progress: number };
    /**
     * Whether the blades are over water where the boat is, right now (#271).
     *
     * `clearanceM` is the metres of water beyond the blade tip: positive means
     * the boat and its oars fit, negative means they are over the bank. Read
     * from the same edges the water channel and both banks are built from, so
     * a disagreement means the scene is wrong rather than the reading.
     * `halfWidthM` is the nearer of the two edges: the route can run off-centre
     * (#493 D19 c).
     */
    __ROWER3D_CLEARANCE?: {
      halfWidthM: number;
      oarReachM: number;
      clearanceM: number;
      progress: number;
    };
    /**
     * How far past the waterline the nearest scenery stands, per placement
     * path (#379): `scenery-left`/`scenery-right` for the GLB scatter,
     * `structures` for the pinned course structures, `landscape` for the
     * procedural buildings and mountains, `foliage` for the billboard trees
     * (#333). `nearestM` below `marginM`
     * means something is closer to the water than it was meant to be; below
     * zero, it is standing in it.
     */
    __ROWER3D_SCENERY_CLEARANCE?: Record<
      string,
      { nearestM: number; marginM: number; count: number; progress: number }
    >;
    __ROWER3D_ROUTE?: { hasCurve: boolean; totalDistance: number; curveLength: number; builds?: number };
    /**
     * The fog the scene is actually drawing with (#325).
     *
     * Published so a spec can check the theme's numbers reached the renderer,
     * rather than that a helper returns them.
     */
    /**
     * The tone-mapping mode the renderer is actually set to (#327).
     *
     * Published with whether a composer is mounted, so a spec can assert the
     * invariant rather than a value: ACES on the renderer where there is no
     * composer, NoToneMapping where the composer carries the pass instead.
     * Never both.
     */
    __ROWER3D_TONE_MAPPING?: { mode: number; composer: boolean };
    __ROWER3D_SCENE_FOG?: { near: number; far: number };
    __ROWER3D_SPEED_MPS?: number;
    __ROWER3D_STROKE_PHASE?: string;
    __ROWER3D_DISTANCE_M?: number;
    __ROWER3D_OAR_ANGLE?: number;
    __ROWER3D_STROKE_RATE?: number;
    __ROWER3D_GPU_BACKEND?: string;
    /** Shaders the driver refused to compile, in test mode only (#341). */
    __ROWER3D_SHADER_ERRORS?: number;
    __ROWER3D_WEBGL_LOST?: boolean;
    __ROWER3D_MAX_ANISOTROPY?: number;
    __ROWER3D_FRAME_STATS?: {
      frames: number;
      windowSeconds: number;
      fps: number;
      p50Ms: number;
      p95Ms: number;
      maxMs: number;
    };
    __ROWER3D_MEMORY?: {
      geometryBytes: number;
      geometryMb: number;
      geometries: number;
      textures: number;
    };
    /** How the WebGL context was obtained, and whether it is still live (#232). */
    __ROWER3D_CONTEXT_STATE?: {
      powerPreference: string;
      antialias: boolean;
      maxDpr?: number;
      lost: boolean;
      losses: number;
      lostReason?: string;
      fallbackReason?: string;
    };
    /** Per-frame render cost, sampled before the effect composer runs (#232). */
    /** Publish render and frame telemetry without entering test mode (#342). */
    __VIRTUALROW_TELEMETRY?: boolean;
    /** #1629 — the Auto device check's measurements and pick, when telemetry is published. */
    __VIRTUALROW_TIER_PROBE?: import('../domain/tierProbeSearch').TierProbeSnapshot;
    /**
     * #1751 AC3 — where the chase camera puts the boat on the row stage for the
     * current HUD insets (CSS px from the stage's top-left), with camera-framing
     * off and on. Test seams only.
     */
    __HUD_BOAT_BOX?: {
      plain: { left: number; top: number; right: number; bottom: number };
      framed: { left: number; top: number; right: number; bottom: number };
    };
    /** `false` leaves the billboard foliage out, so a spec can measure its cost (#333). */
    __VIRTUALROW_FOLIAGE?: boolean;
    /**
     * `true` lets the engine attach on a software adapter (SwiftShader) for a
     * visual check, like `?review=1` (#737 FR5). Never the default; health
     * still reports `isSoftware: true`.
     */
    __VIRTUALROW_ALLOW_SOFTWARE?: boolean;
    /**
     * `true` turns on the density-field grass pass on `medium+` tiers (#496).
     * Phase 1 defaults undefined (off) so visual baselines don't move; Phase 2
     * flips the sense and removes the single-tuft `InstancedMesh` branch.
     */
    __VIRTUALROW_SHADER_GRASS?: boolean;
    /**
     * Enables Cascaded Shadow Maps on tiers whose `cascadeCount >= 2` (#495).
     * Phase 1 of #495 defaults to `undefined`, which reads as the single-map
     * fallback: a spec or dev console sets `true` to opt in. Phase 2 flips
     * the sense of the undefined case.
     */
    __VIRTUALROW_CSM?: boolean;
    /**
     * Runtime override for the #498 WebGPU compute-cull spike. Build-time off
     * (via `VITE_FEATURE_WEBGPU_CULL`) with this runtime switch to flip on
     * from a spec or the dev console — the D6-c combination. The module is
     * lazy-imported so nothing WebGPU-shaped ships in the default bundle.
     */
    __VIRTUALROW_WEBGPU_CULL?: boolean;
    /**
     * Telemetry the #498 spike publishes: adapter string, device-lost count,
     * dispatch and mapped-read timings, and the fallback reason when the
     * CPU `cullTo` path kicks in. The shape is inlined here (rather than
     * imported from `src/webgpu/types.ts`) because this declaration lives in
     * the Playwright tsconfig's `include`, which does not reach `src/webgpu/`
     * — and should not, by AC5.
     */
    __VIRTUALROW_WEBGPU_HEALTH?: {
      adapter?: string;
      isSoftware?: boolean;
      deviceLostCount: number;
      dispatchMs?: number;
      mappedReadMs?: number;
      fallbackReason?:
        | 'webgpu-unsupported'
        | 'software-adapter'
        | 'device-lost'
        | 'adapter-request-failed'
        | 'device-request-failed'
        // #550 adds this when the second device-loss retry also fails and
        // the engine stops drawing. P9 pairs it with the "needs WebGPU"
        // screen (D11-c of #542).
        | 'renderer-unavailable';
    };
    /**
     * `true` draws a lake route's water, shoreline and islands from the lake's
     * OSM outline (#493 Phase 3). Undefined (off) until the baselines are
     * recorded with it on.
     */
    __VIRTUALROW_LAKE_OUTLINES?: boolean;
    /**
     * The billboard foliage (#333): how many trees the route was planted with,
     * how many meshes draw them, and how many trees the last cull kept.
     */
    __ROWER3D_FOLIAGE?: {
      trees: number;
      meshes: number;
      drawn: number;
      draws?: number;
      farDrawn?: number;
      speciesDrawn?: number;
      biome?: string | null;
    };
    __ROWER3D_RENDER_STATS?: {
      drawing: string;
      drawCalls: number;
      triangles: number;
      backend: string;
      performanceMode: string;
      fps?: number;
      p95Ms?: number;
      sampledAt: number;
    };
    /**
     * What the selected route's map data still waits on (test seams only,
     * `RoutesStore.mapDataPending`): the gfx lab starts the ride at 0.
     */
    __ROUTE_MAP_DATA_PENDING?: () => number;
    /**
     * The selected route's headline numbers, for Playwright assertions.
     *
     * Exposed so an E2E test can check that what the card says and what the
     * engine rows are the same number (issue #194 AC-7) without reaching into
     * pre-#542 state.
     */
    __SELECTED_ROUTE?: {
      id: string;
      name: string;
      distanceKm: number;
      geometrySource?: GeometrySource | undefined;
      externalDistanceMeters?: number | undefined;
    } | undefined;
    // Auth testing — set by E2E tests to inject a mock authenticated user
    __AUTH_USER?: AuthUser | null;
    __AUTH_TOKENS?: OAuthTokens | null;
  }
}
