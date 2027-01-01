// The Concept2 Logbook "Add Result" rules (POST api/users/me/results), as a
// checker for the payloads we build. Transcribed from the official API
// documentation, https://log.concept2.com/developers/documentation/ (sections
// "Add Result", "Workout Details", "Split/Interval Workouts", "Strokes"),
// read on 2026-12-31. The Logbook says "split and interval data are validated
// for type and expected values. Sending across a decimal value or a string
// where an integer is expected ... will result in the workout failing", so the
// checker is strict: every number is an integer and every key is one the
// documentation lists for that place.
//
// What the documentation does not say, the checker does not invent. Two rules
// here are our reading of it, marked "reading" below: interval totals add up
// to the top-level work distance and time, and splits add up to the row.

const TYPES = ['rower', 'skierg', 'bike', 'dynamic', 'slides', 'paddle', 'water', 'snow', 'rollerski', 'multierg'];
const WEIGHT_CLASS_REQUIRED = ['rower', 'dynamic', 'slides'];
const PRIVACY = ['private', 'partners', 'logged_in', 'everyone'];
export const WORKOUT_TYPES = [
  'unknown', 'JustRow', 'FixedDistanceSplits', 'FixedTimeSplits', 'FixedCalorie', 'FixedWattMinute',
  'FixedTimeInterval', 'FixedDistanceInterval', 'FixedCalorieInterval', 'FixedWattMinuteInterval',
  'VariableInterval', 'VariableIntervalUndefinedRest',
];
const INTERVAL_WORKOUT_TYPES = WORKOUT_TYPES.filter((t) => t.includes('Interval'));
const INTEGER_FIELDS = ['distance', 'time', 'stroke_rate', 'stroke_count', 'calories_total', 'wattminutes_total', 'drag_factor', 'rest_distance', 'rest_time'];
const TOP_KEYS = [
  'type', 'date', 'timezone', 'distance', 'time', 'weight_class', 'comments', 'privacy', 'workout_type',
  'stroke_rate', 'heart_rate', 'stroke_count', 'calories_total', 'wattminutes_total', 'drag_factor',
  'rest_distance', 'rest_time', 'verified', 'verification_code', 'workout', 'stroke_data', 'metadata',
];
const TOP_HEART_RATE_KEYS = ['average', 'min', 'max', 'ending', 'recovery'];
const PART_HEART_RATE_KEYS = ['average', 'min', 'max', 'ending', 'rest', 'recovery'];
const SPLIT_KEYS = ['distance', 'time', 'stroke_rate', 'calories_total', 'wattminutes_total', 'heart_rate'];
const INTERVAL_KEYS = [...SPLIT_KEYS, 'type', 'rest_time', 'rest_distance', 'machine'];
const INTERVAL_TYPES = ['time', 'distance', 'calorie', 'wattminute'];
const STROKE_KEYS = ['t', 'd', 'p', 'spm', 'hr'];
const WORKOUT_KEYS = ['splits', 'intervals', 'targets'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function onlyKeys(errors: string[], where: string, value: Obj, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) errors.push(`${where}: unknown field "${key}"`);
}

function integers(errors: string[], where: string, value: Obj, keys: readonly string[]): void {
  for (const key of keys) if (key in value && !isInt(value[key])) errors.push(`${where}.${key}: not a whole number (${String(value[key])})`);
}

function heartRate(errors: string[], where: string, value: unknown, allowed: readonly string[]): void {
  if (value === undefined) return;
  if (!isObj(value)) {
    errors.push(`${where}: not an object`);
    return;
  }
  onlyKeys(errors, where, value, allowed);
  integers(errors, where, value, allowed);
}

function parts(errors: string[], where: string, list: unknown, interval: boolean): Obj[] {
  if (!Array.isArray(list)) {
    errors.push(`${where}: not an array`);
    return [];
  }
  const out: Obj[] = [];
  list.forEach((item, i) => {
    const at = `${where}[${i}]`;
    if (!isObj(item)) {
      errors.push(`${at}: not an object`);
      return;
    }
    out.push(item);
    onlyKeys(errors, at, item, interval ? INTERVAL_KEYS : SPLIT_KEYS);
    for (const key of ['distance', 'time']) if (!(key in item)) errors.push(`${at}: missing "${key}"`);
    integers(errors, at, item, ['distance', 'time', 'stroke_rate', 'calories_total', 'wattminutes_total', 'rest_time', 'rest_distance']);
    heartRate(errors, `${at}.heart_rate`, item['heart_rate'], PART_HEART_RATE_KEYS);
    if (interval) {
      if (!INTERVAL_TYPES.includes(String(item['type']))) errors.push(`${at}.type: must be one of ${INTERVAL_TYPES.join(', ')}`);
      if (!('rest_time' in item)) errors.push(`${at}: missing "rest_time" (required on every interval)`);
    }
  });
  return out;
}

const sum = (list: readonly Obj[], key: string): number => list.reduce((s, x) => s + Number(x[key] ?? 0), 0);

/** Every way `payload` breaks the Logbook's Add Result rules; empty when it is valid. */
export function c2ResultErrors(payload: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(payload)) return ['payload: not a JSON object'];
  const p = payload;
  onlyKeys(errors, 'result', p, TOP_KEYS);

  if (!TYPES.includes(String(p['type']))) errors.push(`type: must be one of ${TYPES.join(', ')}`);
  if (typeof p['date'] !== 'string' || !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(p['date'])) {
    errors.push(`date: must be yyyy-mm-dd hh:mm:ss (${String(p['date'])})`);
  }
  if ('timezone' in p) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: String(p['timezone']) });
    } catch {
      errors.push(`timezone: not a tz database name (${String(p['timezone'])})`);
    }
  }
  for (const key of ['distance', 'time']) if (!(key in p)) errors.push(`result: missing "${key}"`);
  integers(errors, 'result', p, INTEGER_FIELDS);
  if (WEIGHT_CLASS_REQUIRED.includes(String(p['type'])) && !['H', 'L'].includes(String(p['weight_class']))) {
    errors.push('weight_class: required for a rower, and must be H or L');
  }
  if ('comments' in p && p['comments'] !== null && typeof p['comments'] !== 'string') errors.push('comments: not a string');
  if ('privacy' in p && !PRIVACY.includes(String(p['privacy']))) errors.push(`privacy: must be one of ${PRIVACY.join(', ')}`);
  const workoutType = p['workout_type'];
  if (workoutType !== undefined && !WORKOUT_TYPES.includes(String(workoutType))) {
    errors.push(`workout_type: "${String(workoutType)}" is not one of the Logbook's workout types`);
  }
  heartRate(errors, 'heart_rate', p['heart_rate'], TOP_HEART_RATE_KEYS);

  let intervals: Obj[] = [];
  let splits: Obj[] = [];
  if ('workout' in p) {
    const w = p['workout'];
    if (!isObj(w)) errors.push('workout: not an object');
    else {
      onlyKeys(errors, 'workout', w, WORKOUT_KEYS);
      if ('splits' in w) splits = parts(errors, 'workout.splits', w['splits'], false);
      if ('intervals' in w) intervals = parts(errors, 'workout.intervals', w['intervals'], true);
      if ('splits' in w && 'intervals' in w) errors.push('workout: both splits and intervals');
    }
  }
  const isIntervalType = INTERVAL_WORKOUT_TYPES.includes(String(workoutType));
  if (intervals.length > 0 && !isIntervalType) errors.push(`workout_type: "${String(workoutType)}" with intervals; an interval workout needs an interval type`);
  if (isIntervalType && intervals.length === 0) errors.push(`workout_type: "${String(workoutType)}" without intervals`);
  // "For interval workouts only."
  if (intervals.length === 0) for (const key of ['rest_time', 'rest_distance']) if (key in p) errors.push(`${key}: for interval workouts only`);

  // Reading: for an interval workout, distance and time are "work distance /
  // work time only", so the intervals' work adds up to them (to rounding).
  if (intervals.length > 0) {
    if (Math.abs(sum(intervals, 'distance') - Number(p['distance'])) > intervals.length) errors.push(`distance: ${String(p['distance'])} is not the intervals' work distance ${sum(intervals, 'distance')}`);
    if (Math.abs(sum(intervals, 'time') - Number(p['time'])) > intervals.length) errors.push(`time: ${String(p['time'])} is not the intervals' work time ${sum(intervals, 'time')}`);
    if ('rest_time' in p && Math.abs(sum(intervals, 'rest_time') - Number(p['rest_time'])) > intervals.length) errors.push('rest_time: not the intervals\' rest time');
  }
  // Reading: splits cut the whole row into pieces, so they add up to it.
  if (splits.length > 0) {
    if (Math.abs(sum(splits, 'distance') - Number(p['distance'])) > splits.length) errors.push(`workout.splits: distances add up to ${sum(splits, 'distance')}, not the row's ${String(p['distance'])}`);
    if (Math.abs(sum(splits, 'time') - Number(p['time'])) > splits.length) errors.push(`workout.splits: times add up to ${sum(splits, 'time')}, not the row's ${String(p['time'])}`);
  }

  if ('stroke_data' in p) {
    const strokes = p['stroke_data'];
    if (!Array.isArray(strokes)) errors.push('stroke_data: not an array');
    else {
      // "Time and distance are incremental ... For interval workouts, time and
      // distance start again at 0 for each interval."
      const longest = intervals.length > 0 ? Math.max(...intervals.map((i) => Number(i['time']))) : Number(p['time']);
      strokes.forEach((s, i) => {
        const at = `stroke_data[${i}]`;
        if (!isObj(s)) {
          errors.push(`${at}: not an object`);
          return;
        }
        onlyKeys(errors, at, s, STROKE_KEYS);
        integers(errors, at, s, STROKE_KEYS);
        if (typeof s['t'] === 'number' && s['t'] > longest + 10) errors.push(`${at}.t: ${s['t']} runs past ${intervals.length > 0 ? 'the longest interval' : 'the row'} (${longest}); interval strokes restart at 0`);
      });
      if (intervals.length === 0) {
        for (let i = 1; i < strokes.length; i++) {
          const a: unknown = strokes[i - 1];
          const b: unknown = strokes[i];
          if (isObj(a) && isObj(b) && (Number(b['t']) < Number(a['t']) || Number(b['d']) < Number(a['d']))) {
            errors.push(`stroke_data[${i}]: time or distance goes backwards`);
            break;
          }
        }
      }
    }
  }
  return errors;
}
