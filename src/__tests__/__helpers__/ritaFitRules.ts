// What intervals.icu reads from a rowing FIT file, as a checker.
//
// intervals.icu takes a rowing activity as a FIT file. Its built-in streams
// come from native record fields (heart_rate, power, cadence, distance,
// speed, position); laps, hrv and session totals come from their own
// messages; any other record field, native or developer, becomes a custom
// stream the athlete adds by the field's name ("Custom activity streams",
// intervals.icu forum, 2023). For rowing it follows the Rowing Industry
// Trade Association's rowing data standard for FIT developer fields (v1.0,
// github.com/Rowing-Industry-Trade-Association/rowing-data-standard,
// spec/FIT_STANDARD.md and registry/field-ids.md), which the rowing
// platforms that feed it (Concept2, CrewNerd, rowsandall) agreed in Nov 2026.
//
// Each rule below cites the section it comes from. Returns every broken rule
// as a readable line; an empty list means the file meets them.

import { Decoder, Stream } from '@garmin/fitsdk';

/** The standard's application id: uuid5(NAMESPACE_DNS, "rowingdata") (§1.4). */
export const RITA_APP_ID = [0x89, 0xe8, 0x61, 0x58, 0x6d, 0x47, 0x5c, 0x98, 0x9d, 0x46, 0x7d, 0x29, 0x43, 0x7f, 0x27, 0xb9];

/** FIT base type ids the decoder reports in field_description.fit_base_type_id. */
const UINT8 = 2;
const UINT16 = 132;

interface RegistryField { name: string; baseType: number; scale: number; units: string; message: 'record' | 'session' }

/** The standard's developer fields (§5.1, §6.3, §6.4; python/src/rowing_data/fields.py). */
export const RITA_REGISTRY: Record<number, RegistryField> = {
  0: { name: 'DriveLength', baseType: UINT16, scale: 1, units: 'mm', message: 'record' },
  1: { name: 'StrokeDriveTime', baseType: UINT16, scale: 1, units: 'ms', message: 'record' },
  2: { name: 'DragFactor', baseType: UINT16, scale: 1, units: '', message: 'record' },
  3: { name: 'StrokeRecoveryTime', baseType: UINT16, scale: 1, units: 'ms', message: 'record' },
  6: { name: 'AverageDriveForce', baseType: UINT16, scale: 10, units: 'N', message: 'record' },
  7: { name: 'PeakDriveForce', baseType: UINT16, scale: 10, units: 'N', message: 'record' },
  8: { name: 'AverageBoatSpeed', baseType: UINT16, scale: 100, units: 'm/s', message: 'record' },
  10: { name: 'RecordingStrategy', baseType: UINT8, scale: 1, units: '', message: 'session' },
  19: { name: 'StrokeWork', baseType: UINT16, scale: 1, units: 'J', message: 'record' },
  60: { name: 'HandleForceCurve', baseType: UINT16, scale: 10, units: 'N', message: 'record' },
  90: { name: 'InstrokeAbscissaType', baseType: UINT8, scale: 1, units: '', message: 'record' },
  91: { name: 'InstrokeSampleInterval', baseType: UINT16, scale: 1, units: '', message: 'record' },
  92: { name: 'InstrokePointCount', baseType: UINT8, scale: 1, units: '', message: 'record' },
  96: { name: 'StrokeState', baseType: UINT8, scale: 1, units: '', message: 'record' },
  97: { name: 'TimestampMs', baseType: UINT16, scale: 1, units: 'ms', message: 'record' },
};

interface Description {
  developerDataIndex: number;
  fieldDefinitionNumber: number;
  fitBaseTypeId: number;
  fieldName?: string;
  units?: string;
  scale?: number;
  key: number;
}

type Msg = Record<string, unknown> & { developerFields?: Record<string, unknown> };

export interface DecodedFit {
  records: Msg[];
  laps: Msg[];
  sessions: Msg[];
  descriptions: Description[];
  /** Decoder key of a developer field, or undefined when the file does not describe it. */
  devKey: (index: number, num: number) => string | undefined;
  /** The developer data index carrying the RITA application id, if any. */
  ritaIndex: number | undefined;
  messages: Record<string, unknown[]>;
}

export function decodeFit(bytes: Uint8Array): DecodedFit {
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  if (!decoder.checkIntegrity()) throw new Error('FIT integrity check failed');
  const { messages, errors } = decoder.read({ applyScaleAndOffset: true });
  if (errors.length > 0) throw new Error(`FIT decode errors: ${errors.join(', ')}`);
  const all = messages as unknown as Record<string, unknown[]>;
  const descriptions = (all['fieldDescriptionMesgs'] ?? []) as Description[];
  const ids = (all['developerDataIdMesgs'] ?? []) as Array<{ applicationId?: number[]; developerDataIndex: number }>;
  const rita = ids.find((d) => JSON.stringify(d.applicationId) === JSON.stringify(RITA_APP_ID));
  return {
    records: (all['recordMesgs'] ?? []) as Msg[],
    laps: (all['lapMesgs'] ?? []) as Msg[],
    sessions: (all['sessionMesgs'] ?? []) as Msg[],
    descriptions,
    devKey: (index, num) => {
      const d = descriptions.find((x) => x.developerDataIndex === index && x.fieldDefinitionNumber === num);
      return d ? String(d.key) : undefined;
    },
    ritaIndex: rita?.developerDataIndex,
    messages: all,
  };
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Every rule the file breaks. */
export function ritaFitErrors(bytes: Uint8Array): string[] {
  const fit = decodeFit(bytes);
  const errors: string[] = [];
  const { records, laps, sessions, descriptions } = fit;
  const session = sessions[0];
  if (!session) errors.push('no session message');
  if (records.length === 0) errors.push('no record messages');

  // §1.4 / §1.5: RITA fields sit on a developer_data_id with the standard's id, version 1.
  const ids = (fit.messages['developerDataIdMesgs'] ?? []) as Array<{ developerDataIndex: number; applicationVersion?: number }>;
  const ritaDescriptions = fit.ritaIndex === undefined ? [] : descriptions.filter((d) => d.developerDataIndex === fit.ritaIndex);
  if (fit.ritaIndex !== undefined) {
    const version = ids.find((d) => d.developerDataIndex === fit.ritaIndex)?.applicationVersion;
    if (version !== 1) errors.push(`RITA developer_data_id: application_version ${String(version)}, not 1 (§1.5)`);
  }

  // §8 + registry: each RITA field is described exactly as the registry assigns it.
  for (const d of ritaDescriptions) {
    const want = RITA_REGISTRY[d.fieldDefinitionNumber];
    const where = `RITA field ${d.fieldDefinitionNumber}`;
    if (!want) {
      errors.push(`${where}: not an assigned id in the registry (§8)`);
      continue;
    }
    if (d.fieldName !== want.name) errors.push(`${where}: named "${String(d.fieldName)}", not "${want.name}"`);
    if (d.fitBaseTypeId !== want.baseType) errors.push(`${where} (${want.name}): base type ${d.fitBaseTypeId}, not ${want.baseType}`);
    if ((d.scale ?? 1) !== want.scale) errors.push(`${where} (${want.name}): scale ${String(d.scale ?? 1)}, not ${want.scale}`);
    if ((d.units ?? '') !== want.units) errors.push(`${where} (${want.name}): units "${d.units ?? ''}", not "${want.units}"`);
  }

  // intervals.icu custom streams pick a developer field by its name: every one needs a name.
  for (const d of descriptions) {
    if (!d.fieldName) errors.push(`developer field ${d.developerDataIndex}/${d.fieldDefinitionNumber}: no field_name, so intervals.icu cannot offer it as a stream`);
  }

  // §5.1 Stroke rate: never native fractional_cadence.
  if (records.some((r) => r['fractionalCadence'] !== undefined)) errors.push('records carry fractional_cadence; the standard uses cadence256 (§5.1)');

  // §4 notes: heart rate is omitted, never 0, when nothing measured it.
  const zeroHr = records.filter((r) => r['heartRate'] === 0).length;
  if (zeroHr > 0) errors.push(`${zeroHr} records carry heart_rate 0; omit it when nothing measured it (§4)`);
  // §4 notes: the heart rate is on the records, not only in the session totals.
  const hrRecords = records.filter((r) => (num(r['heartRate']) ?? 0) > 0).length;
  if ((num(session?.['avgHeartRate']) ?? 0) > 0 && hrRecords === 0) {
    errors.push(`session avg_heart_rate ${String(session?.['avgHeartRate'])} but no record carries heart_rate: intervals.icu would show no heart-rate trace (§4)`);
  }
  laps.forEach((l, i) => {
    if (l['avgHeartRate'] === 0) errors.push(`lap ${i}: avg_heart_rate 0; omit it when nothing measured it (§4, §7.2)`);
  });

  // §4.1: every lap says active or rest.
  laps.forEach((l, i) => {
    if (l['intensity'] === undefined) errors.push(`lap ${i}: no intensity (§4.1 MUST)`);
  });

  // §4: total_cycles is cumulative.
  let lastCycles = -Infinity;
  for (const r of records) {
    const c = num(r['totalCycles']);
    if (c === undefined) continue;
    if (c < lastCycles) {
      errors.push(`total_cycles goes back from ${lastCycles} to ${c} (§4: cumulative)`);
      break;
    }
    lastCycles = c;
  }
  // §4: cycle_length16 is one stroke's distance, at most 655 m.
  const longStroke = records.find((r) => (num(r['cycleLength16']) ?? 0) > 655);
  if (longStroke) errors.push(`cycle_length16 ${String(longStroke['cycleLength16'])} m is not one stroke's distance (§4)`);
  // §4: cadence is whole strokes per minute.
  const fractional = records.find((r) => r['cadence'] !== undefined && !Number.isInteger(r['cadence']));
  if (fractional) errors.push(`cadence ${String(fractional['cadence'])} is not a whole number (§4)`);

  if (fit.ritaIndex !== undefined) {
    const key = (n: number) => fit.devKey(fit.ritaIndex!, n);
    const dev = (r: Msg, n: number): number | undefined => {
      const k = key(n);
      return k === undefined ? undefined : num(r.developerFields?.[k]);
    };
    // §5.1 TimestampMs: 0–999.
    const badMs = records.find((r) => { const v = dev(r, 97); return v !== undefined && (v < 0 || v > 999); });
    if (badMs) errors.push(`TimestampMs ${String(dev(badMs, 97))} is outside 0–999 (§5.1)`);
    // §7.2: never the base type's invalid value for a measurement.
    for (const d of ritaDescriptions) {
      const want = RITA_REGISTRY[d.fieldDefinitionNumber];
      if (!want || want.message !== 'record' || d.fieldDefinitionNumber === 60) continue;
      const invalid = (want.baseType === UINT8 ? 255 : 65535) / want.scale;
      const hit = records.find((r) => dev(r, d.fieldDefinitionNumber) === invalid);
      if (hit) errors.push(`${want.name}: a record carries the invalid value ${invalid} (§7.2)`);
    }
    // §3.2 / §2: curves only in StrokeBoundary or Unknown files; StrokeState only in TimeSampled ones.
    const strategy = session && key(10) !== undefined ? num(session.developerFields?.[key(10)!]) : undefined;
    const hasCurves = key(60) !== undefined && records.some((r) => r.developerFields?.[key(60)!] !== undefined);
    if (hasCurves && strategy !== undefined && strategy !== 0 && strategy !== 1) {
      errors.push(`force curves in a file whose RecordingStrategy is ${strategy}; curves need StrokeBoundary or Unknown (§2, §3.2)`);
    }
    if (key(96) !== undefined && strategy !== 3) errors.push('StrokeState written outside a TimeSampled file (§5.1)');
    // §5.1 / §2.2: the stroke metrics describe a stroke, so a record carrying them also carries total_cycles.
    const strokeFields = [0, 1, 3, 6, 7, 19];
    const orphan = records.find((r) => strokeFields.some((n) => dev(r, n) !== undefined) && r['totalCycles'] === undefined);
    if (orphan) errors.push('a record carries stroke metrics but no total_cycles, so a reader cannot tell which stroke they describe (§3.1.4)');
  }
  return errors;
}
