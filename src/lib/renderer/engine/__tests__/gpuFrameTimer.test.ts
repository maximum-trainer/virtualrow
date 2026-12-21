/// <reference types="@webgpu/types" />
import { describe, expect, it, vi } from 'vitest';
import '../../__tests__/_mockWebGPU'; // installs GPUBufferUsage globals
import { createGpuFrameTimer } from '../gpuFrameTimer';

/**
 * A device whose `timestamp-query` support and timestamp readings are
 * controllable, plus spies over the query/encoder calls the timer makes.
 */
const makeTimerDevice = (opts: { feature: boolean; t0?: bigint; t1?: bigint; stamps?: bigint[] }) => {
  const calls = {
    renderPasses: [] as GPURenderPassTimestampWrites[],
    resolves: 0,
    resolved: 0,
    copies: 0,
    destroyed: 0,
  };
  const stamps = new BigUint64Array(opts.stamps ?? [opts.t0 ?? 0n, opts.t1 ?? 0n]);

  const encoder = {
    beginRenderPass: (desc: GPURenderPassDescriptor) => {
      if (desc.timestampWrites) calls.renderPasses.push(desc.timestampWrites);
      return { end: () => undefined } as unknown as GPURenderPassEncoder;
    },
    resolveQuerySet: (_set: GPUQuerySet, _first: number, count: number) => {
      calls.resolves += 1;
      calls.resolved = count;
    },
    copyBufferToBuffer: () => {
      calls.copies += 1;
    },
  } as unknown as GPUCommandEncoder;

  const readBuffer = {
    mapAsync: () => Promise.resolve(),
    // slice(0) is called by the timer; return the bytes backing `stamps`.
    getMappedRange: () => stamps.buffer,
    unmap: () => undefined,
    destroy: () => {
      calls.destroyed += 1;
    },
  } as unknown as GPUBuffer;

  const device = {
    features: { has: (f: string) => opts.feature && f === 'timestamp-query' },
    createQuerySet: () => ({ destroy: () => { calls.destroyed += 1; } }) as unknown as GPUQuerySet,
    createBuffer: (desc: GPUBufferDescriptor) =>
      ((desc.usage & GPUBufferUsage.MAP_READ)
        ? readBuffer
        : { destroy: () => { calls.destroyed += 1; } }) as unknown as GPUBuffer,
  } as unknown as GPUDevice;

  return { device, encoder, calls };
};

describe('gpuFrameTimer', () => {
  it('is null on an adapter without timestamp-query', () => {
    const { device } = makeTimerDevice({ feature: false });
    expect(createGpuFrameTimer(device)).toBeNull();
  });

  it('brackets the frame with begin/end timestamp writes and resolves before submit', () => {
    const { device, encoder, calls } = makeTimerDevice({ feature: true });
    const timer = createGpuFrameTimer(device)!;
    expect(timer).not.toBeNull();
    expect(timer.gpuMs).toBe(0);

    const view = {} as GPUTextureView;
    timer.writeBegin(encoder, view);
    timer.writeEnd(encoder, view);
    timer.resolve(encoder);

    expect(calls.renderPasses).toHaveLength(2);
    expect(calls.renderPasses[0]).toMatchObject({ beginningOfPassWriteIndex: 0 });
    expect(calls.renderPasses[1]).toMatchObject({ endOfPassWriteIndex: 1 });
    expect(calls.resolves).toBe(1);
    expect(calls.copies).toBe(1);
  });

  it('reads back the GPU delta in milliseconds (nanosecond timestamps)', async () => {
    // 3_000_000 ns - 1_000_000 ns = 2_000_000 ns = 2 ms.
    const { device, calls } = makeTimerDevice({ feature: true, t0: 1_000_000n, t1: 3_000_000n });
    const timer = createGpuFrameTimer(device)!;
    timer.readback();
    await vi.waitFor(() => expect(timer.gpuMs).toBeCloseTo(2, 5));
    expect(calls).toBeTruthy();
  });

  it('does not start a second readback while one is in flight', async () => {
    let resolveMap: () => void = () => undefined;
    const stamps = new BigUint64Array([0n, 5_000_000n]);
    const readBuffer = {
      mapAsync: () => new Promise<void>((r) => { resolveMap = r; }),
      getMappedRange: () => stamps.buffer,
      unmap: () => undefined,
      destroy: () => undefined,
    } as unknown as GPUBuffer;
    const device = {
      features: { has: () => true },
      createQuerySet: () => ({ destroy: () => undefined }) as unknown as GPUQuerySet,
      createBuffer: (desc: GPUBufferDescriptor) =>
        ((desc.usage & GPUBufferUsage.MAP_READ) ? readBuffer : { destroy: () => undefined }) as unknown as GPUBuffer,
    } as unknown as GPUDevice;

    const timer = createGpuFrameTimer(device)!;
    timer.readback(); // starts a map that hasn't resolved
    timer.readback(); // must be a no-op while mapping
    expect(timer.gpuMs).toBe(0);
    resolveMap();
    await vi.waitFor(() => expect(timer.gpuMs).toBeCloseTo(5, 5));
  });

  it('frees its GPU resources on dispose', () => {
    const { device, calls } = makeTimerDevice({ feature: true });
    const timer = createGpuFrameTimer(device)!;
    timer.dispose();
    // query set + resolve buffer + read buffer.
    expect(calls.destroyed).toBe(3);
  });
});

// Gfx lab: which pass costs what. Off unless asked for (a test seam): each
// mark is an empty render pass, which a phone's tiler pays for.
describe('gpuFrameTimer per pass', () => {
  const view = {} as GPUTextureView;

  it('marks nothing and reports no passes unless asked', () => {
    const { device } = makeTimerDevice({ feature: true });
    const timer = createGpuFrameTimer(device)!;
    expect(timer.perPass).toBe(false);
    expect(timer.passMs).toEqual({});
  });

  it('stamps after each pass and reads each pass\'s time back by name', async () => {
    // begin 0, sky ends at 1 ms, water at 3.5 ms, post at 4 ms, end 4.1 ms.
    const { device, encoder, calls } = makeTimerDevice({ feature: true, stamps: [0n, 1_000_000n, 3_500_000n, 4_000_000n, 4_100_000n] });
    const timer = createGpuFrameTimer(device, { perPass: true })!;
    expect(timer.perPass).toBe(true);
    timer.writeBegin(encoder, view);
    timer.writeMark(encoder, view, 'sky');
    timer.writeMark(encoder, view, 'water');
    timer.writeMark(encoder, view, 'post');
    timer.writeEnd(encoder, view);
    expect(calls.renderPasses.map((w) => w.beginningOfPassWriteIndex ?? w.endOfPassWriteIndex)).toEqual([0, 1, 2, 3, 4]);
    timer.resolve(encoder);
    expect(calls.resolved).toBe(5);
    timer.readback();
    await vi.waitFor(() => expect(timer.gpuMs).toBeCloseTo(4.1, 6));
    expect(timer.passMs['sky']).toBeCloseTo(1, 6);
    expect(timer.passMs['water']).toBeCloseTo(2.5, 6);
    expect(timer.passMs['post']).toBeCloseTo(0.5, 6);
  });

  it('starts its marks again every frame', () => {
    const { device, encoder, calls } = makeTimerDevice({ feature: true, stamps: [0n, 1n, 2n] });
    const timer = createGpuFrameTimer(device, { perPass: true })!;
    for (let frame = 0; frame < 2; frame += 1) {
      timer.writeBegin(encoder, view);
      timer.writeMark(encoder, view, 'sky');
      timer.writeEnd(encoder, view);
    }
    expect(calls.renderPasses.map((w) => w.beginningOfPassWriteIndex ?? w.endOfPassWriteIndex)).toEqual([0, 1, 2, 0, 1, 2]);
  });
});
