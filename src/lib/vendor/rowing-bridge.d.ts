/** Subset used by VirtualRow. Each client owns a fresh stroke decoder. */
export interface PulleyReading {
  elapsedTimeSeconds: number;
  distanceMeters: number;
  paceSecondsPer500m: number;
  powerWatts: number;
  strokeRateSpm: number;
  strokeCount: number;
  strokeLengthMeters: number;
  workJoules: number;
}
export interface PulleyCurve {
  samples: readonly { force: number }[];
  isComplete: boolean;
}
interface Callbacks {
  onEvent?(event: string): void;
  onTelemetry(data: PulleyReading): void;
  onForceCurve(curve: PulleyCurve): void;
  onStatus(status: string): void;
  onError(error: unknown): void;
}
interface ServiceConfig { serviceUuid: string }
declare class SmartRowClient {
  constructor(callbacks: Callbacks);
  readonly isConnected: boolean;
  readonly device: BluetoothDevice | null;
  protected server: BluetoothRemoteGATTServer | null;
  protected emitStatus(status: string): void;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  reset(): Promise<void>;
  protected findPreviousDevice(): Promise<BluetoothDevice | null>;
  protected performConnection(): Promise<void>;
  protected getServiceConfig(): ServiceConfig;
  protected setupCharacteristics(service: BluetoothRemoteGATTService, config: ServiceConfig): Promise<void>;
  protected setupNotifications(): Promise<void>;
  protected initializeProtocol(): Promise<void>;
  protected writeToCharacteristic(name: string, data: Uint8Array): Promise<void>;
  protected characteristics: Map<string, BluetoothRemoteGATTCharacteristic>;
}
export function pulleyClient(): typeof SmartRowClient;
