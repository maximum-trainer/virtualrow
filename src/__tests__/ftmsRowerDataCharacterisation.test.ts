/**
 * Pins `FTMSBluetoothService.parseRowerData` over 600 seeded random Rower
 * Data frames — every combination of flag bits, and payloads cut short at
 * every length — fed in order to one service, so the readings carried from
 * frame to frame are pinned too. Recorded before the parser was split into
 * a field table, so the split can be shown to change no output, no key and
 * no `data` event.
 */
import { describe, it, expect } from 'vitest';
import { FTMSBluetoothService } from '../lib/adapters/ftmsBluetoothService';

/** mulberry32: a small seeded generator, so the frames are the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomFrame(next: () => number): DataView {
  const flags = Math.floor(next() * 0x2000);
  const payload = Math.floor(next() * 32);
  const view = new DataView(new ArrayBuffer(2 + payload));
  view.setUint16(0, flags, true);
  for (let i = 0; i < payload; i++) view.setUint8(2 + i, Math.floor(next() * 256));
  return view;
}

/** Keeps a key whose value is `undefined`, which JSON would drop. */
function describeReading(reading: object): string {
  return JSON.stringify(reading, (_key, value: unknown) => (value === undefined ? '<undefined>' : value));
}

describe('FTMS Rower Data parser — characterisation', () => {
  it('gives the recorded reading, keys and data events for 600 seeded frames', () => {
    const service = new FTMSBluetoothService();
    let events = 0;
    service.on('data', () => {
      events += 1;
    });
    const next = seeded(1123);
    const lines: string[] = [];
    for (let i = 0; i < 600; i++) {
      const before = events;
      const reading = service.parseRowerData(randomFrame(next));
      lines.push(`${i} ${events - before} ${describeReading(reading)}`);
    }
    expect(lines.join('\n')).toMatchSnapshot();
  });
});
