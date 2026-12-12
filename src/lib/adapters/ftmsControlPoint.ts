/**
 * FTMS Fitness Machine Control Point codec (#1147 FR1).
 *
 * Pure wire encoding for characteristic 0x2AD9 and decoding of its
 * indications and of the Fitness Machine Feature characteristic 0x2ACC.
 * Bluetooth SIG FTMS 1.0, §4.3 (Feature) and §4.16 (Control Point).
 *
 * All multi-byte fields are little-endian.
 */

export const FITNESS_MACHINE_FEATURE_CHAR_UUID = '00002acc-0000-1000-8000-00805f9b34fb';
export const FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID = '00002ad9-0000-1000-8000-00805f9b34fb';

/** Control Point op codes (§4.16.1, Table 4.15). */
export const FtmsOpCode = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetResistanceLevel: 0x04,
  setTargetPower: 0x05,
  startOrResume: 0x07,
  stopOrPause: 0x08,
  responseCode: 0x80,
} as const;
export type FtmsOpCode = (typeof FtmsOpCode)[keyof typeof FtmsOpCode];

/** Stop or Pause parameter (§4.16.2.9). */
export const FtmsStopOrPause = { stop: 0x01, pause: 0x02 } as const;

/** Result codes in a 0x80 response indication (§4.16.2.22, Table 4.24). */
export const FtmsResultCode = {
  success: 0x01,
  opCodeNotSupported: 0x02,
  invalidParameter: 0x03,
  operationFailed: 0x04,
  controlNotPermitted: 0x05,
} as const;
export type FtmsResult =
  | 'success'
  | 'not-supported'
  | 'invalid-parameter'
  | 'failed'
  | 'control-not-permitted'
  | 'timeout'
  | 'unavailable';

export const resultFromCode = (code: number): FtmsResult => {
  switch (code) {
    case FtmsResultCode.success:
      return 'success';
    case FtmsResultCode.opCodeNotSupported:
      return 'not-supported';
    case FtmsResultCode.invalidParameter:
      return 'invalid-parameter';
    case FtmsResultCode.controlNotPermitted:
      return 'control-not-permitted';
    default:
      return 'failed';
  }
};

/** Target Setting Features bits (§4.3.1.2, Table 4.4) this app uses. */
const TARGET_RESISTANCE_SUPPORTED = 1 << 2;
const TARGET_POWER_SUPPORTED = 1 << 3;

export interface FtmsFeatures {
  /** Fitness Machine Features (first uint32), kept for diagnostics. */
  readonly machine: number;
  /** Target Setting Features (second uint32). */
  readonly targetSetting: number;
  readonly targetPower: boolean;
  readonly targetResistance: boolean;
}

export const NO_FTMS_FEATURES: FtmsFeatures = {
  machine: 0,
  targetSetting: 0,
  targetPower: false,
  targetResistance: false,
};

/** Decode 0x2ACC. Short values read as "nothing supported". */
export const parseFtmsFeatures = (view: DataView): FtmsFeatures => {
  if (view.byteLength < 8) {
    const machine = view.byteLength >= 4 ? view.getUint32(0, true) : 0;
    return { ...NO_FTMS_FEATURES, machine };
  }
  const machine = view.getUint32(0, true);
  const targetSetting = view.getUint32(4, true);
  return {
    machine,
    targetSetting,
    targetPower: (targetSetting & TARGET_POWER_SUPPORTED) !== 0,
    targetResistance: (targetSetting & TARGET_RESISTANCE_SUPPORTED) !== 0,
  };
};

const bytes = (...values: number[]): Uint8Array<ArrayBuffer> => new Uint8Array(values);

export const encodeRequestControl = (): Uint8Array<ArrayBuffer> => bytes(FtmsOpCode.requestControl);
export const encodeReset = (): Uint8Array<ArrayBuffer> => bytes(FtmsOpCode.reset);
export const encodeStartOrResume = (): Uint8Array<ArrayBuffer> => bytes(FtmsOpCode.startOrResume);
export const encodeStop = (): Uint8Array<ArrayBuffer> => bytes(FtmsOpCode.stopOrPause, FtmsStopOrPause.stop);
export const encodePause = (): Uint8Array<ArrayBuffer> => bytes(FtmsOpCode.stopOrPause, FtmsStopOrPause.pause);

/** Set Target Power (§4.16.2.6): sint16 watts, resolution 1 W. Clamped to sint16. */
export const encodeSetTargetPower = (watts: number): Uint8Array<ArrayBuffer> => {
  const w = Math.max(-32768, Math.min(32767, Math.round(Number.isFinite(watts) ? watts : 0)));
  const out = new Uint8Array(3);
  const view = new DataView(out.buffer);
  view.setUint8(0, FtmsOpCode.setTargetPower);
  view.setInt16(1, w, true);
  return out;
};

/**
 * Set Target Resistance Level (§4.16.2.5): uint8, unitless, resolution 0.1.
 * A level of 5 is written as 50. Clamped to 0..25.5.
 */
export const encodeSetTargetResistance = (level: number): Uint8Array<ArrayBuffer> => {
  const raw = Math.max(0, Math.min(255, Math.round((Number.isFinite(level) ? level : 0) * 10)));
  return bytes(FtmsOpCode.setTargetResistanceLevel, raw);
};

export interface FtmsResponse {
  readonly requestOpCode: number;
  readonly result: FtmsResult;
}

/** Decode a Control Point indication. `null` when it is not a 0x80 response. */
export const parseControlPointResponse = (view: DataView): FtmsResponse | null => {
  if (view.byteLength < 3 || view.getUint8(0) !== FtmsOpCode.responseCode) return null;
  return { requestOpCode: view.getUint8(1), result: resultFromCode(view.getUint8(2)) };
};
