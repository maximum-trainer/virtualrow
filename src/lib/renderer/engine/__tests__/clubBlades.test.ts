// #1142 FR3 / FR4 / FR5 — the engine paints each boat's own club blades, the
// remote rower's hull, and the player's stroke coach.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';
import { releaseTelemetry } from '../telemetry';
import type { RemoteRower } from '../../../adapters/presenceService';
import { packSrgb, hexToSrgb, bladePatternCode } from '../../../domain/bladePattern';
import { paletteFromPreference, srgbToLinear } from '../../plan/crewPalette';
import { DEFAULT_ROWER_APPEARANCE } from '../../../adapters/rowerAppearanceService';

type Harness = { _frameOnce: () => void; _liveDevice: GPUDevice; dispose(): void };

const glbs: Record<string, Buffer> = {
  'scull-male.glb': readFileSync(resolve(process.cwd(), 'public/assets/boat/scull-male.glb')),
  'scull-female.glb': readFileSync(resolve(process.cwd(), 'public/assets/boat/scull-female.glb')),
};
const originalFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    const bytes = glbs[url.split('/').pop() ?? ''];
    return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});
beforeEach(() => {
  installGPUStub(makeMockGPU(makeMockAdapter()));
  resetWebGPUHealth();
});
afterEach(() => {
  installGPUStub(undefined);
  releaseTelemetry();
});

const GREEN = hexToSrgb('#1F4D35');
const WHITE = hexToSrgb('#F2F2F0');
const ORANGE = [0.95, 0.45, 0.1] as const;

const remote = (t: number): RemoteRower => ({
  playerId: 'club-rower',
  displayName: 'Club rower',
  routeId: 'r',
  distanceM: 52,
  speedMps: 4,
  strokeRate: 24,
  strokePhase: 0,
  appearance: {
    crew: 'male',
    top: [0.1, 0.3, 0.2],
    shorts: [0.1, 0.3, 0.2],
    shoes: [0.1, 0.1, 0.1],
    hair: [0.2, 0.15, 0.1],
    hat: [0.1, 0.1, 0.1],
    boat: { hull: ORANGE, blade: GREEN, bladeAccent: WHITE, bladePattern: 'tipBand' },
  },
  tClient: t,
  tReceived: t,
});

/** Every [code, base, accent] paint record written to the scull's instance groups. */
const paintRecords = (writes: unknown[][]): number[][] => {
  const out: number[][] = [];
  for (const [buffer, , data] of writes) {
    if (!/^sceneryMesh:.*boat-scull/.test((buffer as GPUBuffer).label ?? '')) continue;
    const f = data as Float32Array;
    for (let k = 0; k + 2 < f.length; k += 1) {
      if (f[k]! >= 1 && f[k]! <= 5 && Number.isInteger(f[k]) && f[k + 1]! >= 0x10000 && f[k + 2]! >= 0x10000) {
        out.push([f[k]!, f[k + 1]!, f[k + 2]!]);
      }
    }
  }
  return out;
};

describe('Scenario: Club colours appear for others (#1142 AC)', () => {
  it('Given a remote rower with a green and white tip band blade, their boat renders those blade colours', async () => {
    const t0 = Date.now();
    // `remoteRowersSource` rides through attach to the scene (Canvas3DHost passes it).
    const opts = {
      testMode: true,
      tier: 'medium',
      remoteRowersSource: () => [remote(t0)],
      appearance: paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, bladePattern: 'chevron', bladeAccent: 'sunburst' }),
      getFrame: () => ({
        paceSPer500: 118,
        distanceMeters: 40,
        cadence: 24,
        isPlaying: true,
        holdBoat: false,
        finished: false,
        intensityFactor: 1,
        elapsedSeconds: 10,
        ghost: null,
      }),
    };
    const renderer = (await attach(makeMockCanvas(), opts as Parameters<typeof attach>[1])) as unknown as Harness;
    const write = vi.spyOn(renderer._liveDevice.queue, 'writeBuffer');
    for (let i = 0; i < 10; i += 1) renderer._frameOnce();
    const records = paintRecords(write.mock.calls as unknown[][]);
    // #1142 FR4 — and their hull in their own colour, not the hashed hue.
    const hull = ORANGE.map(srgbToLinear);
    const hullTinted = (write.mock.calls as unknown[][]).some(([buffer, , data]) => {
      if (!/boat-scull/.test((buffer as GPUBuffer).label ?? '')) return false;
      const f = data as Float32Array;
      for (let k = 0; k + 3 < f.length; k += 1) {
        if (Math.abs(f[k]! - hull[0]!) < 1e-4 && Math.abs(f[k + 1]! - hull[1]!) < 1e-4 && Math.abs(f[k + 2]! - hull[2]!) < 1e-4) return true;
      }
      return false;
    });
    write.mockRestore();
    expect(hullTinted, 'the remote hull takes the colour they sent').toBe(true);

    const theirs = [bladePatternCode('tipBand'), packSrgb(GREEN), packSrgb(WHITE)];
    expect(records, 'the remote boat wears its own green and white tip band').toContainEqual(theirs);
    // The player's blades keep the player's own: club red with a sunburst chevron.
    expect(records).toContainEqual([bladePatternCode('chevron'), packSrgb(hexToSrgb('#C8102E')), packSrgb(hexToSrgb('#F0B429'))]);

    // The stroke coach shows the live split (#1142 FR5).
    const crew = (globalThis as unknown as { window: Record<string, unknown> }).window['__ROWER3D_CREW'] as
      | { monitorSplit: string; monitorRate: string }
      | undefined;
    expect(crew?.monitorSplit).toBe('1:58');
    expect(crew?.monitorRate).toBe('24');
    renderer.dispose();
  }, 30_000);
});
