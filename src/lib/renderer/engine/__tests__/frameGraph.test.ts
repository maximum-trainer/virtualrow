import { describe, expect, it } from 'vitest';
import {
  createFrameGraph,
  FRAME_IN_FLIGHT_TIMEOUT_MS,
  MAX_FRAMES_IN_FLIGHT,
  MAX_FRAMES_IN_FLIGHT_KEY,
  maxFramesInFlight,
  type FrameUniforms,
  type Pass,
} from '../frameGraph';
import type { GpuFrameTimer } from '../gpuFrameTimer';
import { mat4 } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';

const makePass = (name: string, calls: string[]): Pass => ({
  name,
  encode: () => calls.push(name),
  dispose: () => calls.push(`${name}:dispose`),
});

const frame = (): FrameUniforms => ({
  view: mat4(),
  proj: mat4(),
  viewProj: mat4(),
  camPos: vec3(),
  sunDir: vec3(0, 1, 0),
  fog: new Float32Array(4),
  time: 0,
});

describe('frameGraph', () => {
  it('runs passes in order and submits once per frame', () => {
    const device = makeMockDevice();
    const calls: string[] = [];
    const graph = createFrameGraph([
      makePass('sky', calls),
      makePass('bank', calls),
      makePass('water', calls),
    ]);
    const view = {} as GPUTextureView;
    const depth = {} as GPUTextureView;
    graph.run(device, view, depth, 10, 10, frame());
    expect(calls).toEqual(['sky', 'bank', 'water']);
    expect(device.__log.submits).toBe(1);
    graph.dispose();
    expect(calls).toContain('sky:dispose');
  });

  it('brackets the pass loop with the GPU timer and reads back after submit (#584 AC3)', () => {
    const device = makeMockDevice();
    const calls: string[] = [];
    const timer: GpuFrameTimer = {
      writeBegin: () => calls.push('timer:begin'),
      writeEnd: () => calls.push('timer:end'),
      resolve: () => calls.push('timer:resolve'),
      readback: () => calls.push('timer:readback'),
      gpuMs: 0,
      dispose: () => calls.push('timer:dispose'),
    };
    const graph = createFrameGraph([makePass('sky', calls), makePass('postfx', calls)], timer);
    graph.run(device, {} as GPUTextureView, {} as GPUTextureView, 10, 10, frame());
    // begin stamps before the first pass; end + resolve after the last pass
    // (both before submit); readback kicks after the single submit.
    expect(calls).toEqual([
      'timer:begin',
      'sky',
      'postfx',
      'timer:end',
      'timer:resolve',
      'timer:readback',
    ]);
    expect(device.__log.submits).toBe(1);
  });

  it('tells each pass once the frame is submitted (#737 FR4)', () => {
    const device = makeMockDevice();
    const calls: string[] = [];
    const reading: Pass = {
      name: 'scenery',
      encode: () => calls.push('encode'),
      afterSubmit: () => calls.push(`afterSubmit@${device.__log.submits}`),
      dispose: () => undefined,
    };
    const graph = createFrameGraph([makePass('sky', calls), reading]);
    graph.run(device, {} as GPUTextureView, {} as GPUTextureView, 10, 10, frame());
    expect(calls).toEqual(['sky', 'encode', 'afterSubmit@1']);
  });

  it('ignores runs after dispose', () => {
    const device = makeMockDevice();
    const calls: string[] = [];
    const graph = createFrameGraph([makePass('sky', calls)]);
    graph.dispose();
    graph.run(device, {} as GPUTextureView, {} as GPUTextureView, 1, 1, frame());
    expect(device.__log.submits).toBe(0);
    graph.dispose();
  });

  it('accepts a FrameUniforms with the optional wind field (#567)', () => {
    // The wind field was added for the animated cloud flow. Lift it through
    // the frame-graph plumbing without a type-check hiccup; the pass sees
    // the same `FrameContext.frame` and can read wind if it wants.
    const device = makeMockDevice();
    const seen: Array<FrameUniforms['wind']> = [];
    const graph = createFrameGraph([
      {
        name: 'wind-sniff',
        encode: (ctx) => {
          seen.push(ctx.frame.wind);
        },
        dispose: () => undefined,
      },
    ]);
    const windy: FrameUniforms = { ...frame(), wind: new Float32Array([0.018, 0.006]) };
    graph.run(device, {} as GPUTextureView, {} as GPUTextureView, 1, 1, windy);
    expect(seen.length).toBe(1);
    expect(seen[0]?.[0]).toBeCloseTo(0.018, 6);
    expect(seen[0]?.[1]).toBeCloseTo(0.006, 6);
    graph.dispose();
  });
});

describe('frames in flight (#1184 / #1146)', () => {
  /** A device whose GPU finishes each frame only when the test says so. */
  const slowGpu = () => {
    const device = makeMockDevice();
    const done: (() => void)[] = [];
    (device.queue as unknown as { onSubmittedWorkDone: () => Promise<undefined> }).onSubmittedWorkDone = () =>
      new Promise<undefined>((resolve) => done.push(() => resolve(undefined)));
    return { device, finishOldest: () => done.shift()?.() };
  };
  const view = {} as GPUTextureView;

  it(`is busy once ${MAX_FRAMES_IN_FLIGHT} submitted frames are still on the GPU, and frees a slot when one finishes`, async () => {
    const now = 0;
    const { device, finishOldest } = slowGpu();
    const graph = createFrameGraph([], null, () => now);
    expect(graph.busy(now)).toBe(false);
    for (let i = 1; i < MAX_FRAMES_IN_FLIGHT; i += 1) {
      graph.run(device, view, view, 4, 4, frame());
      expect(graph.busy(now)).toBe(false);
    }
    graph.run(device, view, view, 4, 4, frame());
    expect(graph.busy(now)).toBe(true);
    finishOldest();
    await Promise.resolve();
    expect(graph.busy(now)).toBe(false);
  });

  it('stops counting a frame the GPU never reports done, so the row cannot freeze', () => {
    const now = 0;
    const { device } = slowGpu();
    const graph = createFrameGraph([], null, () => now);
    for (let i = 0; i < MAX_FRAMES_IN_FLIGHT; i += 1) graph.run(device, view, view, 4, 4, frame());
    expect(graph.busy(now + FRAME_IN_FLIGHT_TIMEOUT_MS)).toBe(true);
    expect(graph.busy(now + FRAME_IN_FLIGHT_TIMEOUT_MS + 1)).toBe(false);
  });

  it('never holds back a device without onSubmittedWorkDone', () => {
    const device = makeMockDevice();
    delete (device.queue as unknown as { onSubmittedWorkDone?: unknown }).onSubmittedWorkDone;
    const graph = createFrameGraph([]);
    for (let i = 0; i < MAX_FRAMES_IN_FLIGHT + 2; i += 1) graph.run(device, view, view, 4, 4, frame());
    expect(graph.busy(0)).toBe(false);
  });
});

describe('frames-in-flight test seam (#1184)', () => {
  it('reads an override only where test seams are on, and 0 turns the cap off', () => {
    expect(maxFramesInFlight({ __PLAYWRIGHT_TESTING: true, [MAX_FRAMES_IN_FLIGHT_KEY]: 5 })).toBe(5);
    expect(maxFramesInFlight({ __PLAYWRIGHT_TESTING: true, [MAX_FRAMES_IN_FLIGHT_KEY]: 0 })).toBe(0);
    expect(maxFramesInFlight({ __PLAYWRIGHT_TESTING: true, [MAX_FRAMES_IN_FLIGHT_KEY]: 'x' })).toBe(MAX_FRAMES_IN_FLIGHT);
    expect(maxFramesInFlight({ [MAX_FRAMES_IN_FLIGHT_KEY]: 5 })).toBe(MAX_FRAMES_IN_FLIGHT);
  });
});
