// #892 AC5 / FR5: the contract every HeartRateBluetoothPort adapter must meet.
//
// The port is fed through a rig: the rig owns the transport (a fake Web
// Bluetooth GATT tree for the real adapter) and hands the contract a way to
// connect and to replay raw Heart Rate Measurement frames (0x2A37) exactly as
// a strap sends them. Every law below is stated over the port's own surface,
// so a second adapter (a native bridge, say) runs the same suite unchanged.

import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { HeartRateBluetoothPort } from '../../lib/ports/index';
import type { HeartRateSample } from '../../lib/types/index';

export interface HeartRateRig {
  /** A fresh, disconnected port. */
  readonly makePort: () => HeartRateBluetoothPort;
  /** Drive `port.connect()` against a device that accepts. */
  readonly connect: (port: HeartRateBluetoothPort) => Promise<boolean>;
  /** Drive `port.connect()` where the platform has no Web Bluetooth. */
  readonly connectUnsupported: (port: HeartRateBluetoothPort) => Promise<boolean>;
  /** Replay one raw 0x2A37 notification on the connected port. */
  readonly replay: (port: HeartRateBluetoothPort, frame: DataView) => void;
  /** Let the post-connect disconnect suppression window pass. */
  readonly passSuppressionWindow: () => void;
  readonly cleanup: () => void;
}

/** A Heart Rate Measurement frame per the Bluetooth GATT spec (0x2A37). */
export const hrFrame = (bpm: number, opts: { uint16?: boolean; energy?: number; rr?: readonly number[] } = {}): DataView => {
  const bytes: number[] = [];
  let flags = 0;
  if (opts.uint16) flags |= 0x01;
  if (opts.energy !== undefined) flags |= 0x08;
  if (opts.rr && opts.rr.length > 0) flags |= 0x10;
  bytes.push(flags);
  if (opts.uint16) bytes.push(bpm & 0xff, (bpm >> 8) & 0xff);
  else bytes.push(bpm & 0xff);
  if (opts.energy !== undefined) bytes.push(opts.energy & 0xff, (opts.energy >> 8) & 0xff);
  for (const rr of opts.rr ?? []) bytes.push(rr & 0xff, (rr >> 8) & 0xff);
  return new DataView(Uint8Array.from(bytes).buffer);
};

export function describeHeartRateBluetoothPortContract(name: string, rig: HeartRateRig): void {
  describe(`HeartRateBluetoothPort contract: ${name}`, () => {
    afterEach(() => rig.cleanup());

    it('connects, reports connected and names the device', async () => {
      const port = rig.makePort();
      const names: unknown[] = [];
      port.on('connected', (e: { name?: string }) => names.push(e.name));
      await expect(rig.connect(port)).resolves.toBe(true);
      expect(port.isConnected()).toBe(true);
      expect(names).toEqual(['Contract Strap']);
    });

    it('declines without Web Bluetooth: resolves false and raises an error event', async () => {
      const port = rig.makePort();
      const errors: unknown[] = [];
      port.on('error', (e) => errors.push(e));
      await expect(rig.connectUnsupported(port)).resolves.toBe(false);
      expect(port.isConnected()).toBe(false);
      expect(errors).toHaveLength(1);
    });

    it('emits one sample per frame carrying the encoded bpm, in either width, with optional trailing fields (property)', async () => {
      const port = rig.makePort();
      await rig.connect(port);
      fc.assert(
        fc.property(
          fc.boolean(),
          fc.integer({ min: 0, max: 0xffff }),
          fc.option(fc.integer({ min: 0, max: 0xffff }), { nil: undefined }),
          fc.array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 4 }),
          (uint16, raw, energy, rr) => {
            const bpm = uint16 ? raw : raw & 0xff;
            const seen: number[] = [];
            const listener = (s: HeartRateSample) => seen.push(s.bpm);
            port.on('heartRate', listener);
            rig.replay(port, hrFrame(bpm, { uint16, ...(energy === undefined ? {} : { energy }), rr }));
            port.off('heartRate', listener);
            expect(seen).toEqual([bpm]);
          },
        ),
      );
    });

    it('keeps samples in arrival order and hands out a copy', async () => {
      const port = rig.makePort();
      await rig.connect(port);
      for (const bpm of [61, 72, 140, 190]) rig.replay(port, hrFrame(bpm, { uint16: bpm > 150 }));
      const samples = port.getSamples();
      expect(samples.map((s) => s.bpm)).toEqual([61, 72, 140, 190]);
      samples.length = 0;
      expect(port.getSamples()).toHaveLength(4);
    });

    it('ignores truncated frames', async () => {
      const port = rig.makePort();
      await rig.connect(port);
      rig.replay(port, new DataView(Uint8Array.from([0x00]).buffer));
      rig.replay(port, new DataView(Uint8Array.from([0x01, 0x48]).buffer));
      expect(port.getSamples()).toEqual([]);
    });

    it('stops delivering to a listener after off()', async () => {
      const port = rig.makePort();
      await rig.connect(port);
      const seen: number[] = [];
      const listener = (s: HeartRateSample) => seen.push(s.bpm);
      port.on('heartRate', listener);
      rig.replay(port, hrFrame(70));
      port.off('heartRate', listener);
      rig.replay(port, hrFrame(71));
      expect(seen).toEqual([70]);
    });

    it('disconnects once the suppression window has passed', async () => {
      const port = rig.makePort();
      await rig.connect(port);
      let disconnected = 0;
      port.on('disconnected', () => (disconnected += 1));
      rig.passSuppressionWindow();
      await port.disconnect();
      expect(port.isConnected()).toBe(false);
      expect(disconnected).toBe(1);
    });
  });
}
