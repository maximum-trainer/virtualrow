import { pulleyClient } from '../vendor/rowing-bridge.js';

type Client = InstanceType<ReturnType<typeof pulleyClient>>;

const packetTypes: Record<string, string> = {
  a: 'a Time', b: 'b Work/length', c: 'c Power', d: 'd Stroke rate/count',
  e: 'e Pace', f: 'f Force', x: 'x Curve 1/3', y: 'y Curve 2/3', z: 'z Curve 3/3',
};

function packetType(packet: string): string {
  if (!packet) return 'Empty';
  const type = packetTypes[packet.charAt(0)];
  // V3 uses the high bits of the five distance digits for flags.
  if (type && /^.[0-9@A-IP-Y]{5}/.test(packet)) return type;
  const version = packet.match(/\bV\d+\.\d+\b/);
  if (version) return 'Version ' + version[0];
  // The client's ASCII decoder can remap non-ASCII bytes to Unicode.
  const first = packet.charCodeAt(0);
  return first > 127 ? 'Binary' : '0x' + first.toString(16).toUpperCase().padStart(2, '0');
}

/** Keep only metadata for the last connection, even if Debug opens later. */
export class SmartRowTrace {
  packets = 0;
  types = new Map<string, number>();
  bytes = 0;
  writes = 0;
  failed = 0;
  connectedAt = 0;
  lastPacket = 0;
  awaitingResetPacket = false;
  measured = false;
  curve = false;
  events: string[] = [];

  log(text: string) {
    this.events.unshift(new Date().toTimeString().slice(0, 8) + '  ' + text);
    this.events.length = Math.min(this.events.length, 30);
  }

  packet(packet: string) {
    const bytes = packet.length;
    const type = packetType(packet);
    const count = (this.types.get(type) ?? 0) + 1;
    this.types.set(type, count);
    const now = Date.now();
    if (this.lastPacket && now - this.lastPacket >= 10_000) this.log('Signal resumed');
    this.lastPacket = now;
    this.bytes = bytes;
    if (++this.packets <= 4 || count === 1) this.log(`Packet ${this.packets} · ${bytes} bytes · ${type}`);
    if (this.awaitingResetPacket) {
      this.awaitingResetPacket = false;
      this.log(`First packet after reset · ${bytes} bytes · ${type}`);
    }
  }
}

/**
 * Keep the chooser user-driven and bound the whole GATT setup, not the
 * time spent picking a device. Retrying after a drop would use a cleared device.
 * `chosenDevice` (#1738) is a pulley already picked in the one rower chooser: no second picker.
 */
export function createSmartRowClient(
  callbacks: ConstructorParameters<ReturnType<typeof pulleyClient>>[0],
  current: () => Client | null,
  hasReading: () => boolean,
  trace?: SmartRowTrace, chosenDevice?: BluetoothDevice,
): Client {
  class DirectClient extends pulleyClient() {
    protected override findPreviousDevice() { return Promise.resolve(chosenDevice ?? null); }

    protected override writeToCharacteristic(name: string, data: Uint8Array) {
      return super.writeToCharacteristic(name, data).then(() => {
        if (trace && current() === this && ++trace.writes === 1) trace.log('First write OK');
      }, (error: unknown) => {
        if (trace && current() === this && ++trace.failed === 1) {
          const name = error instanceof DOMException || error instanceof Error ? error.name : 'Error';
          trace.log('Write failed · ' + name);
        }
        throw error;
      });
    }

    protected override performConnection() {
      this.emitStatus('connecting');
      const device = this.device;
      const gatt = device?.gatt;
      if (!device || !gatt) throw new Error('Bluetooth is unavailable on this device.');
      const config = this.getServiceConfig();
      let stage = '';
      let rejectSetup: (error: Error) => void;
      const interrupted = new Promise<never>((_, reject) => { rejectSetup = reject; });
      const lost = () => new DOMException('SmartRow disconnected during setup.', 'NetworkError');
      const onDrop = () => rejectSetup(lost());
      device.addEventListener('gattserverdisconnected', onDrop);
      const timer = setTimeout(() => {
        rejectSetup(new DOMException('Timed out while ' + stage + '. Pull the handle and reconnect.', 'TimeoutError'));
      }, 15_000);
      const step = <T>(label: string, operation: () => Promise<T>) => {
        stage = label;
        trace?.log(label);
        return Promise.race([interrupted, operation()]);
      };
      return step('connecting to the pulley', () => gatt.connect().then((server) => {
        // A previous attempt can finish after the timeout, even after a retry.
        if (current() !== this && current()?.device?.gatt !== gatt) server.disconnect();
        return server;
      })).then((server) => {
        if (!server || !this.isConnected) throw lost();
        this.server = server;
        return step('finding the SmartRow service', () => server.getPrimaryService(config.serviceUuid));
      }).then((service) => step('opening the data channels', () => this.setupCharacteristics(service, config)))
        .then(() => step('subscribing to measurements', () => this.setupNotifications()))
        .then(() => {
          if (!this.isConnected) throw lost();
          return this.initializeProtocol();
        })
        .then(() => step('polling the pulley', () => this.writeToCharacteristic('write', new Uint8Array([0x24]))))
        .then(() => {
          if (hasReading()) return;
          return step('starting measurements', () => this.reset()).then(() => trace?.log('Automatic reset sent'));
        })
        .catch((error: unknown) => {
          this.characteristics.clear();
          gatt.disconnect();
          throw error;
        })
        .finally(() => {
          clearTimeout(timer);
          device.removeEventListener('gattserverdisconnected', onDrop);
        });
    }
  }
  return new DirectClient(callbacks);
}
