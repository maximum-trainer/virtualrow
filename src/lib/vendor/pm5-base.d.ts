/**
 * Hand-written type declarations for the vendored PM5 BLE wrapper.
 *
 * The source is `pm5-base.js` (a CommonJS-flavoured JS file). These declarations
 * describe the *public surface used by the app*, not every internal method. The
 * goal is to remove `any` from consumers (currently `Concept2BluetoothService`).
 */

/**
 * Decoded fields emitted by PM5 status callbacks. Field availability depends
 * on the message type (general-status, additional-status, multiplexed, etc.),
 * so every field is optional.
 */
export interface PM5MessageData {
  currentPace?: number;
  averagePace?: number;
  elapsedTime?: number;
  distance?: number;
  strokeRate?: number;
  heartRate?: number;
  averagePower?: number;
  /** Instantaneous power in watts, from additional stroke data (#306). */
  strokePower?: number;
  /** Drive length (metres), from stroke-data (0x0035). #999 FR1. */
  driveLength?: number;
  /** Drive time (seconds), from stroke-data. #999 FR1. */
  driveTime?: number;
  /** Stroke recovery time (seconds), from stroke-data. #999 FR1. */
  strokeRecoveryTime?: number;
  /** Stroke distance (metres), from stroke-data. #999 FR1. */
  strokeDistance?: number;
  /** Peak drive force (Newtons; wire is 0.1 lbf, converted). #999 FR1. */
  peakDriveForce?: number;
  /** Average drive force per stroke (Newtons). #999 FR1. */
  averageDriveForce?: number;
  /** Work per stroke (Joules), from stroke-data. #999 FR1. */
  workPerStroke?: number;
  /** Cumulative stroke count, from stroke-data or additional-stroke-data. #999 FR1. */
  strokeCount?: number;
  /** Drag factor average, from end-of-workout-summary (0x0039). Dimensionless uint8. #999 FR3 follow-up. */
  dragFactor?: number;
  /**
   * Raw bytes of one 0x003D force-curve notification (#1137 FR1). The adapter
   * feeds this through `ForceCurveAssembler` to rebuild the per-stroke curve.
   */
  forceCurvePacket?: Uint8Array;
  /** Raw bytes of one 0x0043 notification: force against handle travel (#1109 FR1). */
  forceCurveDistancePacket?: Uint8Array;
  /** Interval type from general-status (0x0031); 2 = rest. #1124. */
  intervalType?: number;
  /** Workout state from general-status (0x0031); 3 = interval rest. #1124. */
  workoutState?: number;
  /** Interval count, from additional-status2 (0x0033). #999 FR1. */
  intervalCount?: number;
  /** Cumulative calories, from additional-status2. #999 FR1. */
  totalCalories?: number;
  /** Split/interval average pace (seconds per 500 m), from additional-status2. #999 FR1. */
  splitIntervalAvgPace?: number;
  /** Split/interval average power (watts), from additional-status2. #999 FR1. */
  splitIntervalAvgPower?: number;
  /** Split/interval average calories (cal), from additional-status2. #999 FR1. */
  splitIntervalAvgCalories?: number;
  // general-status 0x0031 (#1714 FR1)
  workoutType?: number;
  rowingState?: number;
  strokeState?: number;
  totalWorkDistance?: number;
  workoutDuration?: number;
  workoutDurationType?: number;
  strokeDragFactor?: number;
  // additional-status 0x0032 (#1714 FR1)
  speed?: number;
  restDistance?: number;
  restTime?: number;
  ergMachineType?: number;
  // additional-status2 0x0033 (#1714 FR1)
  lastSplitTime?: number;
  lastSplitDistance?: number;
  // additional-stroke-data 0x0036
  strokeCaloricBurnRate?: number;
  projectedWorkTime?: number;
  projectedWorkDistance?: number;
  // end-of-workout-summary 0x0039 (#1714 FR1)
  avgStrokeRate?: number;
  endingHeartRate?: number;
  averageHeartRate?: number;
  minHeartRate?: number;
  maxHeartRate?: number;
  recoveryHeartRate?: number;
  logEntryDate?: number;
  logEntryTime?: number;
  summaryAveragePace?: number;
  // split-data 0x0037 (#1714 FR1)
  splitTime?: number;
  splitDistance?: number;
  splitRestTime?: number;
  splitRestDistance?: number;
  splitType?: number;
  splitNumber?: number;
  // additional-split-data 0x0038 (#1714 FR1)
  splitAvgStrokeRate?: number;
  splitWorkHeartRate?: number;
  splitRestHeartRate?: number;
  splitAvgPace?: number;
  splitTotalCalories?: number;
  splitAvgCaloriesPerHour?: number;
  splitSpeed?: number;
  splitPower?: number;
  splitDragFactor?: number;
  // additional-workout-summary 0x003A (#1714 FR1)
  summarySplitType?: number;
  summarySplitSize?: number;
  summarySplitCount?: number;
  summaryTotalCalories?: number;
  summaryWatts?: number;
  summaryTotalRestDistance?: number;
  summaryIntervalRestTime?: number;
  summaryAverageCaloriesPerHour?: number;
  // additional-workout-summary2 0x003C (#1714 FR1)
  gameId?: number;
  gameScore?: number;
  /** Any other PM5 field passed through verbatim by the wrapper. */
  [key: string]: unknown;
}

/** Envelope passed to the multiplexed `cb_message` callback. */
export interface PM5Message {
  type?: string;
  data?: PM5MessageData;
}

/** Event payload delivered to characteristic-specific listeners. */
export interface PM5Event {
  type: string;
  data: PM5MessageData;
}

/** Identifier shape for a PM5 BLE characteristic. */
export interface CharacteristicId {
  id: string;
  service: { id: string };
}

/**
 * Minimal subset of the upstream `PM5` class used by `bluetoothService.ts`.
 * Additional methods exist on the wrapper but are intentionally omitted to
 * keep this surface honest and easy to maintain.
 */
export default class PM5 {
  constructor(
    cb_connecting: () => void,
    cb_connected: () => void,
    cb_disconnected: () => void,
    cb_message: (msg: PM5Message) => void,
  );

  /** The underlying Web Bluetooth device once connected. */
  device: BluetoothDevice | null;

  /** Initiate the BLE pairing + GATT connection sequence. */
  doConnect(device?: BluetoothDevice): Promise<void>;

  /** Tear down the GATT connection (idempotent). */
  doDisconnect(): void;

  /** Whether the GATT server is currently connected. */
  connected(): boolean;

  /** Subscribe to a named PM5 characteristic-derived event. */
  addEventListener(
    type:
      | 'multiplexed-information'
      | 'general-status'
      | 'additional-status'
      | 'additional-status2'
      | 'stroke-data'
      | 'additional-stroke-data'
      | 'end-of-workout-summary'
      | 'force-curve'
      | 'force-curve-distance'
      | 'split-data'
      | 'additional-split-data'
      | 'additional-workout-summary'
      | 'additional-workout-summary2'
      | 'disconnect'
      | string,
    callback: (event: PM5Event) => void,
  ): Promise<void>;

  /** Send a raw buffer to the PM5 control-service transmit characteristic. */
  writeTransmit(value: ArrayBuffer | ArrayBufferView): Promise<void>;

  /**
   * Internal helper to fetch a GATT characteristic. Marked optional here
   * because the wrapper does not formally export it as part of its public
   * API — callers must guard with a runtime check.
   */
  _getCharacteristic?(
    characteristic: CharacteristicId,
  ): Promise<BluetoothRemoteGATTCharacteristic>;

  // Exposed for the parser unit tests (#999 FR1). Not part of the production
  // surface the app calls — subscribe to `stroke-data` / `additional-status2`
  // and read the parsed values from the event payload instead.
  _extractGeneralStatus(e: { target: { value: DataView } }, multiplexed?: boolean): PM5MessageData;
  _extractStrokeData(e: { target: { value: DataView } }, multiplexed?: boolean): PM5MessageData;
  _extractAdditionalStatus2(e: { target: { value: DataView } }, multiplexed?: boolean): PM5MessageData;
  _extractEndOfWorkoutSummary(e: { target: { value: DataView } }, multiplexed?: boolean): PM5MessageData;
  _extractAdditionalStatus(e: { target: { value: DataView } }, multiplexed?: boolean): PM5MessageData;
  _extractAdditionalStrokeData(e: { target: { value: DataView } }, multiplexed?: boolean): PM5MessageData;
  _extractSplitData(e: { target: { value: DataView } }): PM5MessageData;
  _extractAdditionalSplitData(e: { target: { value: DataView } }): PM5MessageData;
  _extractAdditionalWorkoutSummary(e: { target: { value: DataView } }): PM5MessageData;
  _extractAdditionalWorkoutSummary2(e: { target: { value: DataView } }): PM5MessageData;

  /** #1714 FR10 — the PM5's Device Information strings; a missing one is left out. Never rejects. */
  readDeviceInformation(): Promise<Partial<Record<'modelNumber' | 'serialNumber' | 'hardwareRevision' | 'firmwareRevision' | 'manufacturerName', string>>>;
}
