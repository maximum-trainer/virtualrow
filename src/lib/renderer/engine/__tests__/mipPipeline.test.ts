import { describe, expect, it } from 'vitest';
import { generateMips, lateMipPipelineCompiles, warmMipPipelines } from '../textures';

// #1222 (#1189 FR5) — every kit texture upload used to compile a fresh
// mip-generation shader and pipeline with the synchronous entry point, in
// the middle of the row. The pipeline is now made once per format, with
// `createRenderPipelineAsync`, while the loading screen is up.

const mockDevice = () => {
  const calls = { sync: 0, async: 0, modules: 0, submits: 0 };
  const pipeline = { getBindGroupLayout: () => ({}) };
  const device = {
    createShaderModule: () => {
      calls.modules += 1;
      return {};
    },
    createRenderPipeline: () => {
      calls.sync += 1;
      return pipeline;
    },
    createRenderPipelineAsync: async () => {
      calls.async += 1;
      return pipeline;
    },
    createSampler: () => ({}),
    createBindGroup: () => ({}),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, draw() {}, end() {} }),
      finish: () => ({}),
    }),
    queue: {
      submit: () => {
        calls.submits += 1;
      },
    },
  } as unknown as GPUDevice;
  const texture = { createView: () => ({}) } as unknown as GPUTexture;
  return { device, texture, calls };
};

describe('mip-generation pipelines (#1222)', () => {
  it('warms one pipeline per format with the async entry point', async () => {
    const { device, calls } = mockDevice();
    await warmMipPipelines(device, ['rgba8unorm-srgb', 'rgba8unorm']);
    expect(calls.async).toBe(2);
    expect(calls.sync).toBe(0);
  });

  it('compiles nothing when a warmed format is uploaded', async () => {
    const { device, texture, calls } = mockDevice();
    await warmMipPipelines(device, ['rgba8unorm-srgb']);
    const before = lateMipPipelineCompiles(device);
    for (let i = 0; i < 5; i += 1) generateMips(device, texture, 256, 256, 9, 'rgba8unorm-srgb');
    expect(calls.sync).toBe(0);
    expect(calls.modules).toBe(1);
    expect(lateMipPipelineCompiles(device)).toBe(before);
    expect(calls.submits).toBe(5);
  });

  it('compiles an unwarmed format once, then reuses it, and counts the late compile', () => {
    const { device, texture, calls } = mockDevice();
    generateMips(device, texture, 64, 64, 7, 'rgba16float');
    generateMips(device, texture, 64, 64, 7, 'rgba16float');
    expect(calls.sync).toBe(1);
    expect(lateMipPipelineCompiles(device)).toBe(1);
  });

  it('keeps pipelines per device', async () => {
    const a = mockDevice();
    const b = mockDevice();
    await warmMipPipelines(a.device, ['rgba8unorm-srgb']);
    generateMips(b.device, b.texture, 64, 64, 7, 'rgba8unorm-srgb');
    expect(b.calls.sync).toBe(1);
    expect(a.calls.sync).toBe(0);
  });

  it('does nothing for a single-level texture', () => {
    const { device, texture, calls } = mockDevice();
    generateMips(device, texture, 1, 1, 1, 'rgba8unorm-srgb');
    expect(calls.sync + calls.async + calls.modules).toBe(0);
  });
});
