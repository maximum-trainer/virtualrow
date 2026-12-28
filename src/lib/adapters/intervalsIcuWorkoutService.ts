import type { IntervalBlock, StructuredWorkout, WorkoutPlan, WorkoutSegment } from '../types';
import { PROXY_BASE } from './authService';

/** intervals.icu's target object on a `workout_doc` step: a band or a single value. */
interface IntervalsTarget {
  start?: number;
  end?: number;
  value?: number;
  units?: string;
}

interface IntervalsWorkoutStep {
  type?: string;
  duration?: number;
  /** #1139 FR6 — a distance step (metres), e.g. `500mtr`. */
  distance?: number;
  /** #1139 FR6 — a repeat block: `reps` × the nested `steps`. */
  reps?: number;
  steps?: IntervalsWorkoutStep[];
  warmup?: boolean;
  cooldown?: boolean;
  /** The step's label in intervals.icu's text syntax ("Work", "rest"). */
  text?: string;
  target_power?: number;
  target_pace?: number;
  /** #1139 FR1 — intervals.icu writes cadence targets as these fields on each step. */
  target_cadence?: number;
  target_cadence_min?: number;
  target_cadence_max?: number;
  cadence?: number | IntervalsTarget;
  cadence_min?: number;
  cadence_max?: number;
  /** #1674 AC16 — `2:05/500m Pace` → `{ value: 125, units: 'secs/500m' }`, a band as start/end. */
  pace?: IntervalsTarget;
  /** #1674 AC16 — `Z2 HR` → `{ value: 2, units: 'hr_zone' }`, `Z2-Z3 HR` as start/end. */
  hr?: IntervalsTarget;
  intensity?: string | number;
  description?: string;
  name?: string;
}

interface IntervalsWorkoutRef {
  id?: string | number;
  name?: string;
  description?: string;
  activity_type?: string;
  sport?: string;
  type?: string;
  category?: string;
  tags?: string[];
  steps?: IntervalsWorkoutStep[];
}

interface IntervalsPlannedEvent {
  id?: string | number;
  start_date_local?: string;
  date?: string;
  activity_type?: string;
  sport?: string;
  type?: string;
  category?: string;
  tags?: string[];
  name?: string;
  description?: string;
  workout_id?: string | number;
  workout?: IntervalsWorkoutRef;
  workout_doc?: IntervalsWorkoutRef;
  steps?: IntervalsWorkoutStep[];
}

const PACE_TARGET_TOLERANCE_SECONDS = 5;
const DEFAULT_LOOKAHEAD_DAYS = 7;

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isRowingEvent(event: IntervalsPlannedEvent): boolean {
  const raw = [
    event.activity_type,
    event.sport,
    event.type,
    event.category,
    event.workout?.activity_type,
    event.workout?.sport,
    event.workout?.type,
    event.workout?.category,
    event.workout_doc?.activity_type,
    event.workout_doc?.sport,
    event.workout_doc?.type,
    event.workout_doc?.category,
    ...(event.tags ?? []),
    ...(event.workout?.tags ?? []),
    ...(event.workout_doc?.tags ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return raw.includes('row') || raw.includes('erg');
}

function mapStepType(type?: string): WorkoutSegment['type'] {
  const normalized = type?.toLowerCase() ?? '';
  if (normalized.includes('warm')) return 'warmup';
  if (normalized.includes('cool')) return 'cooldown';
  if (normalized.includes('rest') || normalized.includes('recover')) return 'rest';
  if (normalized.includes('interval')) return 'interval';
  return 'work';
}

/** #1139 FR6 — the segment type of a real `workout_doc` step, then the legacy `type`. */
function stepType(step: IntervalsWorkoutStep): WorkoutSegment['type'] {
  if (step.warmup) return 'warmup';
  if (step.cooldown) return 'cooldown';
  if (typeof step.intensity === 'string' && /rest|recover/i.test(step.intensity)) return 'rest';
  if (step.type) return mapStepType(step.type);
  return mapStepType(step.text);
}

/** #1139 FR6 — expand `reps` blocks into the steps they repeat, in rowing order. */
function flattenSteps(steps: readonly IntervalsWorkoutStep[], depth = 0): IntervalsWorkoutStep[] {
  if (depth > 4) return [];
  return steps.flatMap((step) => {
    if (Array.isArray(step.steps) && step.steps.length > 0) {
      const reps = Math.max(1, Math.min(100, Math.round(step.reps ?? 1)));
      const inner = flattenSteps(step.steps, depth + 1);
      return Array.from({ length: reps }, () => inner).flat();
    }
    return [step];
  });
}

function mapIntensity(intensity?: string | number): WorkoutSegment['intensity'] {
  if (typeof intensity === 'number') {
    if (intensity <= 1) return 'recovery';
    if (intensity <= 2) return 'zone1';
    if (intensity <= 3) return 'zone2';
    if (intensity <= 4) return 'zone3';
    if (intensity <= 5) return 'zone4';
    return 'zone5';
  }

  const normalized = intensity?.toLowerCase() ?? '';
  if (normalized.includes('recover')) return 'recovery';
  if (normalized.includes('easy')) return 'zone1';
  if (normalized.includes('tempo')) return 'zone3';
  if (normalized.includes('threshold')) return 'zone4';
  if (normalized.includes('vo2') || normalized.includes('max')) return 'zone5';
  return 'zone2';
}

/**
 * #1139 FR1 — pull a rate band out of whichever cadence fields the step
 * carries. intervals.icu writes `target_cadence_min` / `_max` for a band
 * and `target_cadence` (or `cadence`) for a single value; a single value
 * becomes a one-spm band so the compliance check treats it as a target
 * rather than an open-ended one.
 */
function mapRateBand(step: IntervalsWorkoutStep): { min?: number; max?: number } {
  // #1139 FR6 — the real `workout_doc` shape: `cadence: { start, end }` or
  // `cadence: { value }`, in rpm (spm on a rower).
  const c = step.cadence;
  if (c !== undefined && typeof c === 'object') {
    if (typeof c.start === 'number' && typeof c.end === 'number' && c.start > 0) {
      return { min: Math.min(c.start, c.end), max: Math.max(c.start, c.end) };
    }
    if (typeof c.value === 'number' && c.value > 0) return { min: c.value, max: c.value };
    return {};
  }
  const min = step.target_cadence_min ?? step.cadence_min;
  const max = step.target_cadence_max ?? step.cadence_max;
  if (typeof min === 'number' && typeof max === 'number' && min > 0 && max >= min) {
    return { min, max };
  }
  const single = step.target_cadence ?? (typeof c === 'number' ? c : undefined);
  if (typeof single === 'number' && single > 0) {
    return { min: single, max: single };
  }
  return {};
}

/** A `{ value }` or `{ start, end }` target as an ascending band, or null. */
function targetBand(t: IntervalsTarget | undefined): { min: number; max: number } | null {
  if (!t) return null;
  if (typeof t.start === 'number' && typeof t.end === 'number' && t.start > 0 && t.end > 0) return { min: Math.min(t.start, t.end), max: Math.max(t.start, t.end) };
  if (typeof t.value === 'number' && t.value > 0) return { min: t.value, max: t.value };
  return null;
}

/** #1674 AC16 — a pace target in seconds per 500 m (the units intervals.icu writes for `/500m Pace`). */
function mapPaceBand(step: IntervalsWorkoutStep): { min: number; max: number } | null {
  const band = targetBand(step.pace);
  if (!band || !/500/.test(step.pace?.units ?? '')) return null;
  return band;
}

/** #1674 AC16 — a heart-rate zone band (`hr_zone` units). */
function mapHrZoneBand(step: IntervalsWorkoutStep): { min: number; max: number } | null {
  const band = targetBand(step.hr);
  if (!band || step.hr?.units !== 'hr_zone') return null;
  return { min: Math.round(band.min), max: Math.round(band.max) };
}

const ZONE_INTENSITY: readonly WorkoutSegment['intensity'][] = ['zone1', 'zone2', 'zone3', 'zone4', 'zone5'];

function buildBlocks(steps: IntervalsWorkoutStep[]): IntervalBlock[] {
  const blocks = flattenSteps(steps)
    .map((step, index) => {
      // #1139 FR6 — a distance step (500mtr) ends on metres. intervals.icu
      // also writes its own `duration` estimate on it (180 s for 500 m,
      // seen live 2026-12-12), which must not turn it into a timed block.
      const distanceM = Math.max(0, Math.round(step.distance ?? 0));
      const durationSec = distanceM > 0 ? 0 : Math.max(0, Math.round(step.duration ?? 0));
      if (durationSec <= 0 && distanceM <= 0) return null;
      const targetPace = typeof step.target_pace === 'number' && step.target_pace > 0
        ? step.target_pace
        : undefined;
      const paceBand = mapPaceBand(step);
      const hrZone = mapHrZoneBand(step);
      const rate = mapRateBand(step);
      const type = stepType(step);
      const zoneIntensity = hrZone ? ZONE_INTENSITY[Math.min(ZONE_INTENSITY.length, Math.max(1, hrZone.max)) - 1] : undefined;

      return {
        id: `icu-step-${index}`,
        type,
        label: step.description || step.name || step.text || step.type || `Step ${index + 1}`,
        durationSec,
        ...(distanceM > 0 ? { distanceM } : {}),
        targetPowerWatts: step.target_power,
        targetPaceMin: paceBand
          ? (paceBand.min === paceBand.max ? Math.max(0, paceBand.min - PACE_TARGET_TOLERANCE_SECONDS) : paceBand.min)
          : targetPace
            ? Math.max(0, targetPace - PACE_TARGET_TOLERANCE_SECONDS)
            : undefined,
        // A rest carries no rate band: the rower is paddling or stopped.
        ...(type !== 'rest' && rate.min !== undefined ? { targetRateMin: rate.min } : {}),
        ...(type !== 'rest' && rate.max !== undefined ? { targetRateMax: rate.max } : {}),
        targetPaceMax: paceBand
          ? (paceBand.min === paceBand.max ? paceBand.max + PACE_TARGET_TOLERANCE_SECONDS : paceBand.max)
          : targetPace
            ? targetPace + PACE_TARGET_TOLERANCE_SECONDS
            : undefined,
        ...(type !== 'rest' && hrZone ? { targetHrZoneMin: hrZone.min, targetHrZoneMax: hrZone.max } : {}),
        intensity: type === 'rest' ? 'recovery' : (zoneIntensity ?? mapIntensity(step.intensity)),
      } satisfies IntervalBlock;
    });

  return blocks.filter((block) => block !== null) as IntervalBlock[];
}

/**
 * #1139 FR6 — a distance block's time, for the plan total and the progress
 * bar only: 2:00/500 m, a steady rowing pace. The segment itself ends on
 * metres, not on this estimate.
 */
const ESTIMATED_SECONDS_PER_METRE = 120 / 500;
const blockSeconds = (block: IntervalBlock): number =>
  block.durationSec > 0 ? block.durationSec : Math.round((block.distanceM ?? 0) * ESTIMATED_SECONDS_PER_METRE);

/**
 * A planned-workout fetch that failed, carrying the status.
 *
 * An access token that expired mid-session is a 401 and nothing more: the
 * caller can refresh and retry rather than showing the rower an error for a
 * problem it can fix itself (#67).
 */
export class IntervalsWorkoutFetchError extends Error {
  /** The HTTP status the fetch came back with. */
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'IntervalsWorkoutFetchError';
    this.status = status;
  }
}

export class IntervalsIcuWorkoutService {
  async fetchPlannedRowingWorkouts(
    accessToken: string,
    athleteId: string,
    daysAhead = DEFAULT_LOOKAHEAD_DAYS,
  ): Promise<WorkoutPlan[]> {
    if (!accessToken || !athleteId) {
      throw new Error('Intervals.icu credentials are missing.');
    }

    const start = formatDate(new Date());
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + Math.max(0, daysAhead));
    const end = formatDate(endDate);
    const headers = {
      Authorization: ['Bearer', accessToken].join(' '),
      'Content-Type': 'application/json',
    };
    const fetchEvents = (id: string) => fetch(
      `${PROXY_BASE}/api/v1/athlete/${encodeURIComponent(id)}/events?oldest=${encodeURIComponent(start)}&newest=${encodeURIComponent(end)}`,
      { headers },
    );

    let response = await fetchEvents(athleteId);
    if (!response.ok && response.status === 404 && /^\d+$/.test(athleteId)) {
      response = await fetchEvents(`i${athleteId}`);
    }

    if (!response.ok) {
      throw new IntervalsWorkoutFetchError(
        `Unable to load planned workouts (${response.status}).`,
        response.status,
      );
    }

    const data = await response.json() as IntervalsPlannedEvent[];
    return data
      .filter(isRowingEvent)
      .map((event) => this.mapEventToWorkoutPlan(event))
      .filter((plan): plan is WorkoutPlan => plan !== null);
  }

  /**
   * #1674 AC16 — with the athlete's heart-rate zones (upper bounds, bpm), a
   * block's zone band becomes a bpm band: zone n spans bound n−1 to bound n.
   */
  toStructuredWorkout(plan: WorkoutPlan, hrZoneUpper: readonly number[] | null = null): StructuredWorkout {
    const bpm = (block: IntervalBlock): { targetHeartRateMin: number; targetHeartRateMax: number } | null => {
      if (!hrZoneUpper || block.targetHrZoneMin === undefined || block.targetHrZoneMax === undefined) return null;
      const lo = block.targetHrZoneMin <= 1 ? Math.round((hrZoneUpper[0] ?? 0) * 0.85) : hrZoneUpper[block.targetHrZoneMin - 2];
      const hi = hrZoneUpper[Math.min(hrZoneUpper.length, block.targetHrZoneMax) - 1];
      return lo !== undefined && hi !== undefined && hi > lo ? { targetHeartRateMin: lo, targetHeartRateMax: hi } : null;
    };
    const segments: WorkoutSegment[] = plan.blocks.map((block, index) => ({
      id: `${plan.id}-seg-${index}`,
      order: index,
      type: block.type,
      // #1139 FR6 — a distance block ends on metres and has no duration.
      ...(block.distanceM !== undefined && block.durationSec <= 0
        ? { distance: block.distanceM }
        : { duration: block.durationSec }),
      targetPower: block.targetPowerWatts,
      targetPaceMin: block.targetPaceMin,
      targetPaceMax: block.targetPaceMax,
      // #1139 FR1 — carry the rate band through so the controller can judge
      // compliance and the HUD can show "r18–20" next to the live rate.
      ...(block.targetRateMin !== undefined ? { targetRateMin: block.targetRateMin } : {}),
      ...(block.targetRateMax !== undefined ? { targetRateMax: block.targetRateMax } : {}),
      ...(bpm(block) ?? {}),
      intensity: block.intensity,
      description: block.label,
    }));

    return {
      id: `icu-plan-${plan.id}`,
      name: plan.name,
      description: `${plan.summary}${plan.scheduledDate ? ` • ${plan.scheduledDate}` : ''}`,
      type: 'intervals',
      segments,
      totalDuration: plan.totalDurationSec,
      targetMetric: segments.some((segment) => segment.targetPower !== undefined) ? 'power' : 'pace',
      createdAt: new Date(),
      source: 'intervals.icu',
      externalId: plan.id,
    };
  }

  private mapEventToWorkoutPlan(event: IntervalsPlannedEvent): WorkoutPlan | null {
    const workout = event.workout_doc ?? event.workout;
    const rawSteps = workout?.steps ?? event.steps ?? [];
    const blocks = buildBlocks(rawSteps);
    if (blocks.length === 0) return null;

    const totalDurationSec = blocks.reduce((sum, block) => sum + blockSeconds(block), 0);
    if (totalDurationSec <= 0) return null;

    const reps = blocks.length > 1 ? `${blocks.length} steps` : 'single step';
    const target = blocks.find((block) => block.targetPowerWatts !== undefined)?.targetPowerWatts;
    const summary = target ? `${reps} @ ~${Math.round(target)}W` : reps;
    const id = String(event.workout_id ?? workout?.id ?? event.id ?? this.buildFallbackId(event));

    return {
      id,
      name: workout?.name ?? event.name ?? 'Intervals Workout',
      summary,
      scheduledDate: event.start_date_local ?? event.date,
      source: 'intervals.icu',
      blocks,
      totalDurationSec,
    };
  }

  private buildFallbackId(event: IntervalsPlannedEvent): string {
    const date = event.start_date_local ?? event.date ?? 'unscheduled';
    const base = event.name ?? event.description ?? 'workout';
    const normalized = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    return `plan-${date}-${normalized || 'unknown'}`;
  }
}

export const intervalsIcuWorkoutService = new IntervalsIcuWorkoutService();
