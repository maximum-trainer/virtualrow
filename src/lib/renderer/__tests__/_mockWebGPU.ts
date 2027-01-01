/**
 * Minimal in-memory WebGPU mock for Vitest. The engine's calls land here;
 * nothing is validated against the WebGPU spec. Device methods record calls
 * so a spec can assert pass order and the "one submit per frame" invariant.
 */

/// <reference types="@webgpu/types" />

// `GPUBufferUsage` / `GPUTextureUsage` / `GPUShaderStage` are globals at
// runtime in a WebGPU browser; jsdom doesn't define them, so the engine's
// references throw `ReferenceError` under Vitest. Shim them with the usage
// values from the WebGPU spec so the engine can be loaded without touching
// the real driver.
const g = globalThis as unknown as Record<string, unknown>;
if (!g['GPUBufferUsage']) {
  g['GPUBufferUsage'] = {
    MAP_READ: 0x0001,
    MAP_WRITE: 0x0002,
    COPY_SRC: 0x0004,
    COPY_DST: 0x0008,
    INDEX: 0x0010,
    VERTEX: 0x0020,
    UNIFORM: 0x0040,
    STORAGE: 0x0080,
    INDIRECT: 0x0100,
    QUERY_RESOLVE: 0x0200,
  };
}
if (!g['GPUTextureUsage']) {
  g['GPUTextureUsage'] = {
    COPY_SRC: 0x01,
    COPY_DST: 0x02,
    TEXTURE_BINDING: 0x04,
    STORAGE_BINDING: 0x08,
    RENDER_ATTACHMENT: 0x10,
  };
}
if (!g['GPUShaderStage']) {
  g['GPUShaderStage'] = {
    VERTEX: 0x1,
    FRAGMENT: 0x2,
    COMPUTE: 0x4,
  };
}
if (!g['GPUMapMode']) {
  g['GPUMapMode'] = {
    READ: 0x0001,
    WRITE: 0x0002,
  };
}

export interface MockGPULog {
  submits: number;
  encoderPasses: string[];
  computePasses: string[];
  createdPipelines: string[];
  createdComputePipelines: string[];
  destroyedBuffers: number;
  computeDispatches: number;
  indirectDraws: number;
  /** #803 — `log.submits` at each `queue.onSubmittedWorkDone()` call. */
  drainedAfterSubmits: number[];
  /** #731 — (label, sampleCount) of every texture created. */
  createdTextures: { label: string; sampleCount: number }[];
  /** #731 — (label, multisample count) of every render pipeline created. */
  pipelineSampleCounts: { label: string; count: number }[];
  /** Every shader module created: its label and WGSL. */
  shaderModules: { label: string; code: string }[];
  /** #731 — render passes that resolve a colour attachment, by label. */
  resolvingPasses: string[];
  /** `taa` — texture-to-texture copies encoded. */
  textureCopies: number;
  /** #1599 — every render pipeline descriptor, as passed. */
  renderPipelineDescriptors: GPURenderPipelineDescriptor[];
  /** #1599 — every bind group: its label, the group index of its auto layout and its binding numbers. */
  bindGroups: { label: string; group: number; bindings: number[] }[];
  /** #1658 — render passes whose colour attachment is a canvas view from a
   *  context configured with another device (Chrome: "cannot be used with
   *  [Device]"). Only views tagged `__device` by a test canvas count. */
  crossDeviceAttachments: string[];
}

export interface MockDevice extends GPUDevice {
  __log: MockGPULog;
  __triggerLost(message?: string): void;
}

export const makeMockDevice = (): MockDevice => {
  const log: MockGPULog = {
    submits: 0,
    encoderPasses: [],
    computePasses: [],
    createdPipelines: [],
    createdComputePipelines: [],
    destroyedBuffers: 0,
    drainedAfterSubmits: [],
    computeDispatches: 0,
    indirectDraws: 0,
    createdTextures: [],
    pipelineSampleCounts: [],
    shaderModules: [],
    resolvingPasses: [],
    textureCopies: 0,
    renderPipelineDescriptors: [],
    bindGroups: [],
    crossDeviceAttachments: [],
  };

  let resolveLost: (reason: GPUDeviceLostInfo) => void = () => undefined;
  const lost = new Promise<GPUDeviceLostInfo>((resolve) => {
    resolveLost = resolve;
  });

  const makeBuffer = (desc?: GPUBufferDescriptor): GPUBuffer => ({
    destroy: () => {
      log.destroyedBuffers += 1;
    },
    mapAsync: async () => undefined,
    getMappedRange: () => new ArrayBuffer(0),
    unmap: () => undefined,
    size: desc?.size ?? 0,
    usage: desc?.usage ?? 0,
    mapState: 'unmapped',
    label: desc?.label ?? '',
  }) as unknown as GPUBuffer;

  const makePipeline = (label: string): GPURenderPipeline =>
    ({
      label,
      getBindGroupLayout: (group: number) => ({ label: 'auto', __group: group }) as unknown as GPUBindGroupLayout,
    }) as unknown as GPURenderPipeline;

  const makeComputePipeline = (label: string): GPUComputePipeline =>
    ({
      label,
      getBindGroupLayout: () => ({ label: 'auto-compute' }) as GPUBindGroupLayout,
    }) as unknown as GPUComputePipeline;

  const makePass = (name: string): GPURenderPassEncoder => {
    log.encoderPasses.push(name);
    return {
      setPipeline: () => undefined,
      setBindGroup: () => undefined,
      setVertexBuffer: () => undefined,
      setIndexBuffer: () => undefined,
      draw: () => undefined,
      drawIndexed: () => undefined,
      drawIndirect: () => {
        log.indirectDraws += 1;
      },
      drawIndexedIndirect: () => {
        log.indirectDraws += 1;
      },
      setViewport: () => undefined,
      setScissorRect: () => undefined,
      end: () => undefined,
    } as unknown as GPURenderPassEncoder;
  };

  const makeComputePassEncoder = (name: string): GPUComputePassEncoder => {
    log.computePasses.push(name);
    return {
      setPipeline: () => undefined,
      setBindGroup: () => undefined,
      dispatchWorkgroups: () => {
        log.computeDispatches += 1;
      },
      dispatchWorkgroupsIndirect: () => {
        log.computeDispatches += 1;
      },
      end: () => undefined,
    } as unknown as GPUComputePassEncoder;
  };

  const encoder = {
    beginRenderPass: (desc: GPURenderPassDescriptor) => {
      const colours = [...(desc.colorAttachments ?? [])] as (GPURenderPassColorAttachment | null)[];
      if (colours.some((c) => c?.resolveTarget)) log.resolvingPasses.push((desc.label ?? 'pass') as string);
      for (const c of colours) {
        const owner = (c?.view as { __device?: unknown } | undefined)?.__device;
        if (owner !== undefined && owner !== device) log.crossDeviceAttachments.push((desc.label ?? 'pass') as string);
      }
      return makePass((desc.label ?? 'pass') as string);
    },
    beginComputePass: (desc?: GPUComputePassDescriptor) =>
      makeComputePassEncoder((desc?.label ?? 'compute') as string),
    copyBufferToBuffer: () => undefined,
    copyTextureToTexture: () => {
      log.textureCopies += 1;
    },
    finish: () => ({} as GPUCommandBuffer),
    label: '',
  } as unknown as GPUCommandEncoder;

  const device: Partial<MockDevice> = {
    __log: log,
    __triggerLost(message = 'test') {
      resolveLost({ reason: 'unknown', message } as GPUDeviceLostInfo);
    },
    lost,
    // No optional features by default, so the GPU frame timer (#584 AC3) and
    // anything else gated on `device.features.has(...)` takes its absent path.
    features: new Set() as unknown as GPUSupportedFeatures,
    createBuffer: (desc: GPUBufferDescriptor) => makeBuffer(desc),
    createShaderModule: (desc: GPUShaderModuleDescriptor) => {
      log.shaderModules.push({ label: (desc?.label ?? '') as string, code: (desc?.code ?? '') as string });
      return { label: desc?.label ?? '' } as unknown as GPUShaderModule;
    },
    createBindGroupLayout: () => ({}) as unknown as GPUBindGroupLayout,
    createPipelineLayout: () => ({}) as unknown as GPUPipelineLayout,
    createRenderPipeline: (desc: GPURenderPipelineDescriptor) => {
      const p = makePipeline((desc.label ?? '') as string);
      log.createdPipelines.push((desc.label ?? '') as string);
      log.renderPipelineDescriptors.push(desc);
      log.pipelineSampleCounts.push({ label: (desc.label ?? '') as string, count: desc.multisample?.count ?? 1 });
      return p;
    },
    createComputePipeline: (desc: GPUComputePipelineDescriptor) => {
      const p = makeComputePipeline((desc.label ?? '') as string);
      log.createdComputePipelines.push((desc.label ?? '') as string);
      return p;
    },
    createBindGroup: (desc: GPUBindGroupDescriptor) => {
      const layout = desc?.layout as unknown as { __group?: number } | undefined;
      log.bindGroups.push({
        label: (desc?.label ?? '') as string,
        group: layout?.__group ?? -1,
        bindings: [...(desc?.entries ?? [])].map((e) => e.binding),
      });
      return {} as unknown as GPUBindGroup;
    },
    createTexture: (desc?: GPUTextureDescriptor) => {
      log.createdTextures.push({ label: (desc?.label ?? '') as string, sampleCount: desc?.sampleCount ?? 1 });
      return ({
        createView: () => ({}) as GPUTextureView,
        destroy: () => undefined,
      }) as unknown as GPUTexture;
    },
    createSampler: () => ({ label: 'sampler' }) as unknown as GPUSampler,
    createCommandEncoder: () => encoder,
    destroy: () => undefined,
    queue: {
      writeBuffer: () => undefined,
      writeTexture: () => undefined,
      // The XR HUD panel uploads its 2D canvas through this (WebGPU spec:
      // GPUQueue.copyExternalImageToTexture). The engine never reads back.
      copyExternalImageToTexture: () => undefined,
      submit: () => {
        log.submits += 1;
      },
      onSubmittedWorkDone: () => {
        log.drainedAfterSubmits.push(log.submits);
        // The mock GPU finishes at once: a thenable that settles in the same
        // tick, so the frame graph's in-flight cap (#1184) never holds back
        // a test that draws frames in a synchronous loop.
        return {
          then(onDone?: (v: undefined) => unknown) {
            return Promise.resolve(onDone?.(undefined));
          },
        } as unknown as Promise<undefined>;
      },
    } as unknown as GPUQueue,
    label: 'mock-device',
  };

  return device as MockDevice;
};

export interface MockAdapterOpts {
  software?: boolean;
  info?: Partial<GPUAdapterInfo>;
  deviceFails?: boolean;
}

export const makeMockAdapter = (opts: MockAdapterOpts = {}): GPUAdapter => {
  const info: Partial<GPUAdapterInfo> = {
    vendor: opts.software ? 'swiftshader' : 'mock',
    architecture: opts.software ? 'swiftshader' : 'mock-arch',
    device: 'mock-device',
    description: 'mock',
    ...opts.info,
  };
  return {
    info: info as GPUAdapterInfo,
    isFallbackAdapter: !!opts.software,
    requestDevice: async () => {
      if (opts.deviceFails) throw new Error('device-request-failed');
      return makeMockDevice();
    },
    features: new Set() as unknown as GPUSupportedFeatures,
    limits: {} as GPUSupportedLimits,
  } as unknown as GPUAdapter;
};

export const makeMockGPU = (adapterOrNull: GPUAdapter | null | 'throw'): GPU => ({
  requestAdapter: async () => {
    if (adapterOrNull === 'throw') throw new Error('adapter-request-failed');
    return adapterOrNull;
  },
  getPreferredCanvasFormat: () => 'bgra8unorm' as GPUTextureFormat,
}) as unknown as GPU;

export const installGPUStub = (gpu: GPU | undefined): void => {
  const win = globalThis as unknown as { navigator: Navigator };
  Object.defineProperty(win.navigator, 'gpu', {
    configurable: true,
    get: () => gpu,
  });
};

export const makeMockCanvas = (device?: MockDevice): HTMLCanvasElement => {
  const attrs: Record<string, string> = {};
  const canvas = {
    width: 320,
    height: 240,
    clientWidth: 320,
    clientHeight: 240,
    setAttribute(k: string, v: string) {
      attrs[k] = v;
    },
    removeAttribute(k: string) {
      delete attrs[k];
    },
    getAttribute(k: string) {
      return attrs[k] ?? null;
    },
    getContext(kind: string) {
      if (kind !== 'webgpu') return null;
      return {
        configure: () => undefined,
        getCurrentTexture: () =>
          ({
            createView: () => ({}),
          }) as unknown as GPUTexture,
        device,
      } as unknown as GPUCanvasContext;
    },
  } as unknown as HTMLCanvasElement;
  return canvas;
};
