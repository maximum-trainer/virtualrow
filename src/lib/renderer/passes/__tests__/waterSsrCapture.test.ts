import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createWaterSsrCapturePass, ssrCaptureWgsl } from '../waterSsrCapture';

const targets = (device: GPUDevice, w = 64, h = 32) => ({
  colour: device.createTexture({ label: 'scene', size: { width: w, height: h }, format: 'rgba16float', usage: 0 }),
  depth: device.createTexture({ label: 'depth', size: { width: w, height: h }, format: 'depth32float', usage: 0 }),
  width: w,
  height: h,
});

describe('waterSsrCapture (#894 FR4)', () => {
  it('reads sample 0 of a multisampled scene, or the plain one', () => {
    expect(ssrCaptureWgsl(true)).toContain('texture_multisampled_2d<f32>');
    expect(ssrCaptureWgsl(true)).toContain('texture_depth_multisampled_2d');
    expect(ssrCaptureWgsl(false)).toContain('texture_depth_2d');
  });

  it('builds a colour and an r32float depth capture, hands them to the water, and rebuilds them on resize', async () => {
    const device = makeMockDevice();
    const onTargets = vi.fn();
    const pass = await createWaterSsrCapturePass(device, 'rgba16float', true, targets(device), onTargets);
    const made = () => device.__log.createdTextures.map((t) => t.label).filter((l) => l.startsWith('water-ssr'));
    expect(made()).toEqual(['water-ssr-colour', 'water-ssr-depth']);
    expect(onTargets).toHaveBeenCalledTimes(1);
    pass.setTargets(targets(device, 128, 64));
    expect(made()).toHaveLength(4);
    expect(onTargets).toHaveBeenCalledTimes(2);
    pass.dispose();
  });

  it('draws one full-screen triangle into both captures', async () => {
    const device = makeMockDevice();
    const pass = await createWaterSsrCapturePass(device, 'rgba16float', false, targets(device));
    const draw = vi.fn();
    const rp = { setPipeline: vi.fn(), setBindGroup: vi.fn(), draw, end: vi.fn() };
    const beginRenderPass = vi.fn(() => rp);
    pass.encode({ encoder: { beginRenderPass } } as never);
    expect(draw).toHaveBeenCalledWith(3);
    const desc = (beginRenderPass.mock.calls[0] as unknown as [GPURenderPassDescriptor])[0];
    expect([...desc.colorAttachments]).toHaveLength(2);
  });
});
