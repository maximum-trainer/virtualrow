import { Data, Effect } from 'effect';
import type { PM5Data } from '../types/index';
import type { PulleyCurve, PulleyReading } from '../vendor/rowing-bridge.js';
import { createSmartRowClient, SmartRowTrace } from './smartRowClient';
import { DEBUG_TOOLS } from '../deployEnv';

export interface SmartRowSnapshot {
  status: 'disconnected' | 'connecting' | 'connected' | 'resetting';
  reading: PM5Data | null;
  /** Display only. These samples have no calibrated Newton scale. */
  relativeCurve: readonly number[] | null;
  error: string | null;
}

const idle: SmartRowSnapshot = { status: 'disconnected', reading: null, relativeCurve: null, error: null };

class SmartRowError extends Data.TaggedError('SmartRowError')<{ message: string }> {}

function message(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotFoundError') {
    return 'No SmartRow pulley found or selected. Close the SmartRow app and pull the handle.';
  }
  if (error instanceof DOMException) return error.name + ' · ' + error.message;
  return error instanceof Error ? error.message : 'SmartRow connection failed. Please reconnect.';
}

function reading(t: PulleyReading): PM5Data {
  return {
    elapsedTime: t.elapsedTimeSeconds,
    distance: t.distanceMeters,
    cadence: t.strokeRateSpm,
    strokeCount: t.strokeCount,
    pace: t.paceSecondsPer500m || undefined,
    power: t.powerWatts,
    // The V3 field labelled energy by Rowing Bridge contains elapsed time.
    ...(t.strokeLengthMeters > 0 && { driveLength: t.strokeLengthMeters }),
    ...(t.workJoules > 0 && { workPerStroke: t.workJoules }),
  };
}

type Events = { state: SmartRowSnapshot; data: PM5Data };

export class SmartRowBluetoothService {
  #client: ReturnType<typeof createSmartRowClient> | null = null;
  #state = idle;
  #trace: SmartRowTrace | undefined;
  // Rowing Bridge starts its elapsed clock over on every BLE connection.
  #elapsed = 0;
  #listeners: { [K in keyof Events]: Set<(value: Events[K]) => void> } = {
    state: new Set(), data: new Set(),
  };

  get snapshot() { return this.#state; }

  diagnostics(): string {
    const trace = this.#trace;
    if (!trace) return '';
    const age = Math.floor((Date.now() - (trace.lastPacket || trace.connectedAt)) / 1000);
    const signal = this.#state.status !== 'connected' ? this.#state.status
      : age >= 10 ? `No signal · ${age} s`
      : !trace.packets ? 'Waiting for first packet'
      : trace.measured ? 'Measurements received' : 'Waiting for measurements';
    const last = trace.packets ? ` · ${trace.bytes} bytes · ${age} s ago` : '';
    return [
      signal,
      `Packets ${trace.packets}${last}`,
      `Writes ${trace.writes} OK · ${trace.failed} failed`,
      'Types · ' + (Array.from(trace.types, ([type, count]) => `${type} ×${count}`).join(' · ') || '—'),
      '', ...trace.events,
    ].join('\n');
  }

  on<K extends keyof Events>(event: K, listener: (value: Events[K]) => void) {
    this.#listeners[event].add(listener);
  }

  off<K extends keyof Events>(event: K, listener: (value: Events[K]) => void) {
    this.#listeners[event].delete(listener);
  }

  #emit<K extends keyof Events>(event: K, value: Events[K]) {
    for (const listener of this.#listeners[event]) listener(value);
  }

  #publish(state: SmartRowSnapshot) {
    this.#state = state;
    this.#emit('state', state);
  }

  /** #1738 — `device` is a pulley already picked in the one rower chooser. */
  connect(device?: BluetoothDevice) {
    return Effect.tryPromise({
      try: () => {
        if (this.#client) return Promise.resolve();
        const trace = DEBUG_TOOLS ? new SmartRowTrace() : undefined;
        this.#trace = trace;
        trace?.log('Selecting pulley');
        if (!navigator.bluetooth) throw new Error('Open VirtualRow in Chrome or Edge with Bluetooth enabled.');
        const elapsedBeforeConnect = this.#elapsed;
        let lastCurve: PulleyCurve | undefined;
        const client = createSmartRowClient({
          onEvent: (event) => {
            if (trace && client === this.#client && event.startsWith('RX: ')) trace.packet(event.slice(4));
          },
          onStatus: (status) => {
            if (client !== this.#client) return;
            if (status === 'disconnected') {
              trace?.log('Disconnected');
              this.#client = null;
              this.#publish(idle);
            }
          },
          onError: (error) => {
            if (client !== this.#client) return;
            const detail = message(error);
            if (this.#state.error !== detail) trace?.log(detail);
            this.#publish({ ...this.#state, error: detail });
          },
          onTelemetry: (t) => {
            // Notifications can arrive before connection setup finishes.
            if (client !== this.#client || this.#state.status === 'resetting') return;
            // Rowing Bridge emits its initial all-zero snapshot even on a greeting.
            if (!t.distanceMeters && !t.strokeCount && !t.powerWatts && !t.strokeRateSpm) return;
            if (trace && !trace.measured) {
              trace.measured = true;
              trace.log('First measurement');
            }
            const data = reading(t);
            data.elapsedTime += elapsedBeforeConnect;
            this.#elapsed = data.elapsedTime;
            this.#publish({ ...this.#state, reading: data });
            this.#emit('data', data);
          },
          onForceCurve: (curve) => {
            if (client !== this.#client || this.#state.status === 'resetting' || lastCurve === curve) return;
            if (!curve.isComplete || curve.samples.length !== 24) return;
            lastCurve = curve;
            const relativeCurve = curve.samples.map((sample) => sample.force);
            if (!relativeCurve.some((n) => n > 0)) return;
            if (trace && !trace.curve) {
              trace.curve = true;
              trace.log('First complete force curve');
            }
            this.#publish({ ...this.#state, relativeCurve });
          },
        }, () => this.#client, () => this.#state.reading !== null, trace, device);
        this.#client = client;
        this.#publish({ ...idle, status: 'connecting' });
        return client.connect().then(() => {
          if (!client.isConnected || this.#client !== client) throw new Error('SmartRow disconnected during setup.');
          if (trace) {
            trace.connectedAt = Date.now();
            trace.log('Connected');
          }
          this.#publish({ ...this.#state, status: 'connected' });
        });
      },
      catch: (error) => {
        this.#trace?.log(message(error));
        this.#client = null;
        this.#publish({ ...idle, error: message(error) });
        return new SmartRowError({ message: message(error) });
      },
    });
  }

  reset() {
    return Effect.tryPromise({
      try: () => {
        const client = this.#client;
        if (!client || this.#state.status !== 'connected') throw new Error('Connect SmartRow first.');
        const trace = this.#trace;
        if (trace) {
          trace.awaitingResetPacket = true;
          trace.measured = false;
          trace.curve = false;
          trace.log(`Reset requested · ${trace.packets} packets`);
        }
        this.#publish({ ...idle, status: 'resetting' });
        return client.reset().then(() => trace?.log('Reset sent')).finally(() => {
          if (client === this.#client) this.#publish({ ...this.#state, status: 'connected' });
        });
      },
      catch: (error) => {
        this.#trace?.log('Reset failed · ' + message(error));
        this.#publish({ ...this.#state, error: message(error) });
        return new SmartRowError({ message: message(error) });
      },
    });
  }

  disconnect() {
    return Effect.tryPromise({
      try: () => this.#client?.disconnect() ?? Promise.resolve(),
      catch: (error) => new SmartRowError({ message: message(error) }),
    });
  }
}

export const smartRowBluetoothService = new SmartRowBluetoothService();
