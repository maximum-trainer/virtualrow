import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createGlbDecoderPool } from '../glbDecoderPool';
import { VEGETATION_ALBEDO_GAIN } from '../../renderer/engine/sceneryMeshBuffers';

const readAsset = (file: string): Uint8Array =>
  new Uint8Array(readFileSync(path.join(process.cwd(), 'public/assets/scenery', file)));

const fetchFromDisk: typeof fetch = async (input) => {
  const url = typeof input === 'string' ? input : (input as URL).toString();
  // Pool paths look like `/assets/scenery/tier-x/foo.glb`; strip the base prefix.
  const marker = '/assets/scenery/';
  const idx = url.indexOf(marker);
  if (idx < 0) throw new Error(`unexpected test URL: ${url}`);
  const rel = url.slice(idx + marker.length);
  const bytes = readAsset(rel);
  // Copy so each test gets a fresh buffer — `decode` detaches on the worker
  // path, and we want the inline path to behave the same for the test.
  const copy = new Uint8Array(bytes);
  return new Response(copy, { status: 200 });
};

const fetchFromBoat: typeof fetch = async (input) => {
  const url = typeof input === 'string' ? input : (input as URL).toString();
  const file = url.split('/assets/boat/')[1];
  if (!file) throw new Error(`unexpected test URL: ${url}`);
  return new Response(new Uint8Array(readFileSync(path.join(process.cwd(), 'public/assets/boat', file))), { status: 200 });
};

describe('createGlbDecoderPool (inline fallback)', () => {
  it('fetches a scenery GLB and returns the merged mesh', async () => {
    const pool = createGlbDecoderPool({ fetchImpl: fetchFromDisk });
    const decoded = await pool.decode(
      'a01-buoy-lane-sphere',
      '/assets/scenery/tier-a/a01-buoy-lane-sphere.glb',
      'none',
    );
    expect(decoded.positions.length).toBeGreaterThan(0);
    expect(decoded.normals.length).toBe(decoded.positions.length);
    expect(decoded.colors.length).toBe((decoded.positions.length / 3) * 4);
    expect(decoded.indices.length % 3).toBe(0);
    expect(decoded.baseColor).toHaveLength(4);
  });

  it('applies the vegetation gain in-worker when requested', async () => {
    const pool = createGlbDecoderPool({ fetchImpl: fetchFromDisk });
    // Pick any tier-a asset — the gain path is independent of the tier,
    // scaleMeshColors just multiplies RGB. Compare un-gained vs gained.
    const url = '/assets/scenery/tier-a/a01-buoy-lane-sphere.glb';
    const plain = await pool.decode('x', url, 'none');
    const gained = await pool.decode('y', url, 'vegetation');
    expect(gained.colors.length).toBe(plain.colors.length);
    // Spot-check: RGB channels are scaled by the gain, alpha is preserved.
    for (let i = 0; i + 3 < plain.colors.length; i += 4) {
      expect(gained.colors[i]).toBeCloseTo(plain.colors[i]! * VEGETATION_ALBEDO_GAIN, 5);
      expect(gained.colors[i + 1]).toBeCloseTo(plain.colors[i + 1]! * VEGETATION_ALBEDO_GAIN, 5);
      expect(gained.colors[i + 2]).toBeCloseTo(plain.colors[i + 2]! * VEGETATION_ALBEDO_GAIN, 5);
      expect(gained.colors[i + 3]).toBe(plain.colors[i + 3]);
    }
  });

  // #729 FR4 — the scull decodes through the pool too, keeping its
  // primitives and node transforms (the oars and the crew articulate).
  it('decodes a whole model with its node transforms (#729 FR4)', async () => {
    const pool = createGlbDecoderPool({ fetchImpl: fetchFromBoat });
    const model = await pool.decodeModel('/assets/boat/scull-male.glb', { preserveNodeTransforms: true });
    expect(model.primitives.length).toBeGreaterThan(1);
    expect(model.primitives.some((p) => p.nodeName !== undefined)).toBe(true);
    expect(model.primitives.every((p) => p.nodeWorldMatrix?.length === 16)).toBe(true);
  });

  it('rejects a whole-model decode when the fetch returns non-OK', async () => {
    const pool = createGlbDecoderPool({ fetchImpl: async () => new Response(null, { status: 503 }) });
    await expect(pool.decodeModel('/any', { preserveNodeTransforms: true })).rejects.toThrow(/503/);
  });

  it('rejects when the fetch returns non-OK', async () => {
    const pool = createGlbDecoderPool({
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
    await expect(pool.decode('missing', '/any', 'none')).rejects.toThrow(/404/);
  });
});

describe('createGlbDecoderPool (worker-backed)', () => {
  it('routes decode + response through the Worker and rebuilds the typed arrays', async () => {
    // Stand up a stub Worker that replies as the real worker would: with
    // transferred ArrayBuffers wrapped by `indicesIs32`. The stub reuses
    // the inline decoder so the pipeline matches the production worker.
    const pool = createGlbDecoderPool({
      workerFactory: () => new StubWorker(),
    });
    const decoded = await pool.decode(
      'a01-buoy-lane-sphere',
      '/assets/scenery/tier-a/a01-buoy-lane-sphere.glb',
      'none',
    );
    expect(decoded.positions.length).toBeGreaterThan(0);
    expect(decoded.colors.length).toBe((decoded.positions.length / 3) * 4);
    expect(decoded.indices instanceof Uint16Array || decoded.indices instanceof Uint32Array).toBe(
      true,
    );
    pool.dispose();
  });

  it('decodes a whole model in the Worker and hands back the primitives (#729 FR4)', async () => {
    const worker = new StubWorker();
    const pool = createGlbDecoderPool({ workerFactory: () => worker });
    const model = await pool.decodeModel('/assets/boat/scull-male.glb', { preserveNodeTransforms: true });
    expect(worker.requests.map((r) => r.type)).toEqual(['decode-model']);
    expect(model.primitives.length).toBeGreaterThan(1);
    expect(model.primitives[0]!.positions).toBeInstanceOf(Float32Array);
    expect(model.primitives.every((p) => p.nodeWorldMatrix instanceof Float32Array)).toBe(true);
    pool.dispose();
  });

  it('rejects pending requests when the worker emits an error event', async () => {
    const pool = createGlbDecoderPool({
      workerFactory: () => new ThrowingWorker(),
    });
    await expect(pool.decode('x', '/assets/scenery/tier-a/anything.glb', 'none')).rejects.toThrow();
    pool.dispose();
  });
});

type MessageHandler = (event: MessageEvent) => void;

class StubWorker implements Worker {
  onmessage: ((this: Worker, ev: MessageEvent) => unknown) | null = null;
  onmessageerror: ((this: Worker, ev: MessageEvent) => unknown) | null = null;
  onerror: ((this: AbstractWorker, ev: ErrorEvent) => unknown) | null = null;
  private listeners: MessageHandler[] = [];
  readonly requests: { type: string }[] = [];

  addEventListener(type: string, listener: EventListener | EventListenerObject): void {
    if (type === 'message') this.listeners.push(listener as MessageHandler);
  }
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return false;
  }
  terminate(): void {}

  postMessage(message: unknown): void {
    this.requests.push(message as { type: string });
    if ((message as { type: string }).type === 'decode-model') {
      const req = message as { requestId: number; url: string; preserveNodeTransforms: boolean };
      void (async () => {
        const bytes = new Uint8Array(
          readFileSync(path.join(process.cwd(), 'public/assets/boat', req.url.split('/assets/boat/')[1]!)),
        );
        const { decodeModelGlb } = await import('../glbDecodeWorker');
        const model = await decodeModelGlb(bytes, req.preserveNodeTransforms);
        this.dispatch({ data: { type: 'model-ok', requestId: req.requestId, model } } as MessageEvent);
      })();
      return;
    }
    const req = message as { requestId: number; id: string; url: string; look: 'none' | 'vegetation' | 'tier-f' };
    void (async () => {
      try {
        const bytes = readAsset(req.url.split('/assets/scenery/')[1]!);
        const { decodeSceneryGlb } = await import('../glbDecodeWorker');
        const decoded = await decodeSceneryGlb(bytes, req.look);
        const data = {
          type: 'ok' as const,
          requestId: req.requestId,
          id: req.id,
          positions: decoded.positions.buffer,
          normals: decoded.normals.buffer,
          indices: decoded.indices.buffer,
          indicesIs32: decoded.indices instanceof Uint32Array,
          colors: decoded.colors.buffer,
          baseColor: decoded.baseColor,
        };
        this.dispatch({ data } as MessageEvent);
      } catch (err) {
        const data = {
          type: 'err' as const,
          requestId: req.requestId,
          id: req.id,
          message: (err as Error).message,
        };
        this.dispatch({ data } as MessageEvent);
      }
    })();
  }
  private dispatch(event: MessageEvent): void {
    for (const l of this.listeners) l(event);
    this.onmessage?.(event);
  }
}

class ThrowingWorker implements Worker {
  onmessage = null;
  onmessageerror = null;
  onerror = null;
  private errorListeners: ((event: ErrorEvent) => void)[] = [];
  addEventListener(type: string, listener: EventListener | EventListenerObject): void {
    if (type === 'error') this.errorListeners.push(listener as (event: ErrorEvent) => void);
  }
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return false;
  }
  terminate(): void {}
  postMessage(): void {
    setTimeout(() => {
      const event = new ErrorEvent('error', { message: 'simulated worker crash' });
      for (const l of this.errorListeners) l(event);
    }, 0);
  }
}

describe('glbDecoderPool / glbDecodeWorker carry kit textures (#846 FR5)', () => {
  it('hands back the UVs and the albedo a textured GLB names, on the inline path', async () => {
    const { texturedWallGlb } = await import('./_texturedGlb');
    const bytes = texturedWallGlb();
    const fetchImpl = (async () => new Response(new Uint8Array(bytes))) as unknown as typeof fetch;
    const pool = createGlbDecoderPool({ fetchImpl });
    const decoded = await pool.decode('house', '/kit/house.glb', 'none');
    expect(decoded.uvs).toHaveLength(8 * 3);
    expect(decoded.uvs[2]).toBe(1);
    expect(decoded.albedo?.uri).toBe('wall_brick.ktx2');
  });

  it('posts the UVs and the albedo across from the worker', async () => {
    const { texturedWallGlb } = await import('./_texturedGlb');
    const { decodeSceneryGlb } = await import('../glbDecodeWorker');
    let handler: ((e: MessageEvent) => void) | null = null;
    const bytes = texturedWallGlb();
    const fakeWorker = {
      addEventListener: (type: string, h: (e: MessageEvent) => void) => {
        if (type === 'message') handler = h;
      },
      postMessage: async (req: { requestId: number; id: string }) => {
        const d = await decodeSceneryGlb(bytes, 'none');
        handler!({
          data: {
            type: 'ok', requestId: req.requestId, id: req.id,
            positions: d.positions.buffer, normals: d.normals.buffer, indices: d.indices.buffer,
            indicesIs32: false, colors: d.colors.buffer, baseColor: d.baseColor, uvs: d.uvs.buffer, albedo: d.albedo,
          },
        } as MessageEvent);
      },
      terminate: () => undefined,
    } as unknown as Worker;
    const pool = createGlbDecoderPool({ workerFactory: () => fakeWorker });
    const decoded = await pool.decode('house', '/kit/house.glb', 'none');
    expect(decoded.uvs[0]).toBe(0);
    expect(decoded.uvs[2]).toBe(1);
    expect(decoded.albedo?.uri).toBe('wall_brick.ktx2');
  });
});

describe('glbDecodeWorker trees (#847 FR3, FR4)', () => {
  it('flags an evergreen kit tree by its id and a deciduous one otherwise', async () => {
    const pool = createGlbDecoderPool({ fetchImpl: fetchFromDisk });
    const pine = await pool.decode('e08-scots-pine', '/assets/scenery/tier-e/e08-scots-pine.glb', 'vegetation');
    const oak = await pool.decode('e04-english-oak', '/assets/scenery/tier-e/e04-english-oak.glb', 'vegetation');
    const codes = (uvs: Float32Array) => new Set(Array.from({ length: uvs.length / 3 }, (_, v) => uvs[v * 3 + 2]));
    expect(codes(pine.uvs).has(3)).toBe(true);
    expect(codes(oak.uvs).has(2)).toBe(true);
    expect(codes(oak.uvs).has(3)).toBe(false);
  });
});

describe('baked AO (#1040 FR1, `baked-ao`)', () => {
  const TREE = 'tier-e/e01-london-plane.glb';

  it('hands back the merged mesh\'s per-vertex AO on the inline path: one value a vertex, in [0, 1], not all open', async () => {
    const pool = createGlbDecoderPool({ fetchImpl: fetchFromDisk });
    const decoded = await pool.decode('e01-london-plane', `/assets/scenery/${TREE}`, 'vegetation');
    expect(decoded.ao).toBeInstanceOf(Float32Array);
    expect(decoded.ao!.length).toBe(decoded.positions.length / 3);
    expect(Math.min(...decoded.ao!)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...decoded.ao!)).toBeLessThanOrEqual(1);
    expect(Math.min(...decoded.ao!)).toBeLessThan(0.9);
  });

  it('the worker posts the AO across, in its transfer list', async () => {
    const { decodeSceneryGlb, decodeOkPayload } = await import('../glbDecodeWorker');
    const decoded = await decodeSceneryGlb(readAsset(TREE), 'vegetation', 'e01-london-plane');
    const { payload, transfers } = decodeOkPayload(7, 'e01-london-plane', decoded);
    expect(payload.type).toBe('ok');
    expect(payload.requestId).toBe(7);
    expect(payload.ao).toBe(decoded.ao.buffer);
    expect(transfers).toContain(decoded.ao.buffer);
    expect(new Set(transfers).size).toBe(transfers.length);
  });

  it('the pool rebuilds the AO a worker posts, and leaves it out when none came', async () => {
    const { decodeSceneryGlb, decodeOkPayload } = await import('../glbDecodeWorker');
    const decoded = await decodeSceneryGlb(readAsset(TREE), 'vegetation', 'e01-london-plane');
    const expected = Array.from(decoded.ao);
    let handler: ((e: MessageEvent) => void) | null = null;
    let withAo = true;
    const fakeWorker = {
      addEventListener: (type: string, h: (e: MessageEvent) => void) => {
        if (type === 'message') handler = h;
      },
      postMessage: (req: { requestId: number; id: string }) => {
        const { payload } = decodeOkPayload(req.requestId, req.id, { ...decoded, ao: new Float32Array(expected) });
        if (!withAo) delete (payload as { ao?: unknown }).ao;
        handler!({ data: payload } as MessageEvent);
      },
      terminate: () => undefined,
    } as unknown as Worker;
    const pool = createGlbDecoderPool({ workerFactory: () => fakeWorker });
    expect(Array.from((await pool.decode('a', '/x.glb', 'vegetation')).ao!)).toEqual(expected);
    withAo = false;
    expect((await pool.decode('b', '/y.glb', 'vegetation')).ao).toBeUndefined();
    pool.dispose();
  });
});
