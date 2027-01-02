/**
 * #1141 FR1 — the scene's render targets and the canvas they are sized from:
 * the HDR colour and depth textures (#573), the 4x MSAA pair at medium and up
 * (#731 FR3), the backing-store size from the CSS size, the device pixel
 * ratio and the governor's render scale (#731 VP-13, #1187 FR5), and the
 * rebuild when that size changes.
 *
 * Split out of `rideScene.ts`. Built before the passes (the sample count must
 * be recorded before any pipeline is made); `connect` hands it the passes that
 * read the targets, so a resize rewires them as the single-file scene did.
 */

/// <reference types="@webgpu/types" />

import type { WaterSsrCapturePass } from '../passes/waterSsrCapture';
import { antialiasWithTaa, createMsaaResolvePass, sceneSampleCountFor, setSceneSampleCount, taaOn, type MsaaResolvePass } from './msaa';
import type { PostFxHandle } from './postFx';
import type { RideSceneOpts } from './rideSceneTypes';
import { backingSizeFor, backingSizeForObserved, observeCanvasSize, outputSizeFor, withDprCap, type BackingSize, type ObservedCanvasSize, type SurfaceCaps } from './surface';
import { createUpscalePass, type UpscalePass } from './upscale';
import type { TelemetryHandles } from './telemetry';
import { tierCapsFor } from './tierCaps';

export interface RenderTargetsDeps {
  canvas: HTMLCanvasElement;
  device: GPUDevice;
  /** The lit passes' HDR format. */
  format: GPUTextureFormat;
  /** The canvas's format: the `upscale-sharp` source is drawn in it. */
  outputFormat: GPUTextureFormat;
  telemetry: TelemetryHandles;
  opts: Pick<RideSceneOpts, 'tier' | 'graphicsFeatures'>;
  /**
   * Overrides the canvas as the size source (the immersive projection layer's
   * per-eye pixels). Null sends the targets back to the canvas-derived size.
   */
  fixedSize?: () => { readonly width: number; readonly height: number } | null;
}

export type RenderTargets = Awaited<ReturnType<typeof createRenderTargets>>;

const devicePixelRatioNow = (): number => {
  const r = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
  return typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : 1;
};

/** An immersive frame is sized by the headset's eye, not the page's canvas. */
const fixedBacking = (fixedSize: RenderTargetsDeps['fixedSize']): BackingSize | null => {
  const size = fixedSize?.() ?? null;
  return size
    ? { width: Math.max(1, Math.round(size.width)), height: Math.max(1, Math.round(size.height)), scale: 1 }
    : null;
};

/** The canvas's CSS size (`last` while it has none) and the backing store it asks for. */
const canvasBacking = (
  canvas: HTMLCanvasElement,
  observed: ObservedCanvasSize | null,
  last: { readonly width: number; readonly height: number },
  dpr: number,
  caps: SurfaceCaps,
): { cssW: number; cssH: number; backing: BackingSize } => {
  const cssW = Math.max(1, Math.floor(observed?.cssWidth || canvas.clientWidth || last.width));
  const cssH = Math.max(1, Math.floor(observed?.cssHeight || canvas.clientHeight || last.height));
  const backing = observed
    ? backingSizeForObserved({ ...observed, cssWidth: cssW, cssHeight: cssH }, dpr, caps)
    : backingSizeFor(cssW, cssH, dpr, caps);
  return { cssW, cssH, backing };
};

export const createRenderTargets = (deps: RenderTargetsDeps) => {
  const { canvas, device, format, outputFormat, telemetry, opts } = deps;
  // #731 VP-13 — `width`/`height` are the canvas's CSS size (camera framing,
  // HUD insets, screen-space telemetry); `pixelWidth`/`pixelHeight` are its
  // backing store, CSS size x the tier-capped device pixel ratio, which the
  // render targets and the frame graph use.
  // FR8 — `__VIRTUALROW_DPR_CAP` replaces the tier's ratio cap, for tests.
  const tierCaps = tierCapsFor(opts.tier);
  const surfaceCaps = withDprCap(
    { ...tierCaps, antialias: antialiasWithTaa(tierCaps.antialias, taaOn(opts.graphicsFeatures)) },
    (globalThis as { __VIRTUALROW_DPR_CAP?: unknown }).__VIRTUALROW_DPR_CAP,
  );
  let observedSize: ObservedCanvasSize | null = null;
  const stopObserving = observeCanvasSize(canvas, (size) => {
    observedSize = size;
  });
  const initialFixed = fixedBacking(deps.fixedSize);
  let width = initialFixed?.width ?? Math.max(1, Math.floor(canvas.clientWidth || canvas.width || 320));
  let height = initialFixed?.height ?? Math.max(1, Math.floor(canvas.clientHeight || canvas.height || 240));
  const initialBacking = initialFixed ?? backingSizeFor(width, height, devicePixelRatioNow(), surfaceCaps);
  let pixelWidth = initialBacking.width;
  let pixelHeight = initialBacking.height;
  // `upscale-sharp` — the canvas at the screen's pixels, the scene at the
  // tier's; post-FX finishes into `presentTexture` and `upscalePass` draws it
  // up to the canvas. Off: the canvas is the scene's size, as before.
  const upscaleOn = opts.graphicsFeatures?.['upscale-sharp'] === true;
  const outputFor = (cssW: number, cssH: number, internal: { width: number; height: number }) =>
    upscaleOn ? outputSizeFor(cssW, cssH, devicePixelRatioNow(), internal) : internal;
  const initialOutput = outputFor(width, height, initialBacking);
  if (!initialFixed) {
    canvas.width = initialOutput.width;
    canvas.height = initialOutput.height;
  }
  telemetry.surface.outputWidth = initialOutput.width;
  telemetry.surface.outputHeight = initialOutput.height;
  const createPresent = (w: number, h: number): GPUTexture | null =>
    upscaleOn
      ? device.createTexture({
          label: 'present',
          size: { width: w, height: h },
          format: outputFormat,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        })
      : null;
  let presentTexture = createPresent(pixelWidth, pixelHeight);
  let presentTextureView = presentTexture?.createView() ?? null;
  let upscalePass: UpscalePass | null = null;
  const upscaling = (): boolean => canvas.width > pixelWidth || canvas.height > pixelHeight;

  // Scene HDR colour target (#573 FR1 / D1-a).
  let sceneTexture = device.createTexture({
    label: 'scene-hdr',
    size: { width: pixelWidth, height: pixelHeight },
    format,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });

  // Depth is `depth32float` from P8 so SSAO + DOF can sample it (#573 FR9).
  let depthTexture = device.createTexture({
    label: 'depth',
    size: { width: pixelWidth, height: pixelHeight },
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });

  // #731 FR3 — 4x MSAA at medium and up: the scene passes draw into these
  // 4-sample targets, and `msaaResolvePass` resolves them into the
  // single-sample HDR and depth textures above before post-FX. Every scene
  // pipeline reads the count through `sceneMultisample(device)`, so it is
  // recorded before any pass is built.
  const sceneSampleCount = sceneSampleCountFor(surfaceCaps.antialias);
  setSceneSampleCount(device, sceneSampleCount);
  const createMsaaTargets = (w: number, h: number) =>
    sceneSampleCount > 1
      ? {
          colour: device.createTexture({
            label: 'scene-hdr-msaa',
            size: { width: w, height: h },
            format,
            sampleCount: sceneSampleCount,
            // #894 FR4 — the water's reflection capture reads it at extra-high.
            usage: GPUTextureUsage.RENDER_ATTACHMENT | (surfaceCaps.drawWaterSsr ? GPUTextureUsage.TEXTURE_BINDING : 0),
          }),
          depth: device.createTexture({
            label: 'depth-msaa',
            size: { width: w, height: h },
            format: 'depth32float',
            sampleCount: sceneSampleCount,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
          }),
        }
      : null;
  let msaaTargets = createMsaaTargets(pixelWidth, pixelHeight);
  const ssrTargets = (w: number, h: number) => ({
    colour: msaaTargets?.colour ?? sceneTexture,
    depth: msaaTargets?.depth ?? depthTexture,
    width: w,
    height: h,
  });

  let postFx: Pick<PostFxHandle, 'setInputs'> | null = null;
  let msaaResolvePass: MsaaResolvePass | null = null;
  let waterSsrCapture: Pick<WaterSsrCapturePass, 'setTargets'> | null = null;

  /** The MSAA resolve pass, where the tier draws 4x MSAA. */
  const createResolvePass = async (): Promise<MsaaResolvePass | null> => {
    // `upscale-sharp` — built with the resolve pass, the other target-owned pass.
    const upscaleReady = upscaleOn
      ? createUpscalePass(device, outputFormat).then((pass) => {
          upscalePass = pass;
          if (presentTextureView) pass.setSource(presentTextureView, pixelWidth, pixelHeight);
        })
      : Promise.resolve();
    [msaaResolvePass] = await Promise.all([msaaTargets ? createMsaaResolvePass(device, !surfaceCaps.leanPasses || surfaceCaps.drawSsao || surfaceCaps.drawDof) : Promise.resolve(null), upscaleReady]);
    msaaResolvePass?.setTargets({
      sceneView: sceneTexture.createView(),
      msaaDepthTexture: msaaTargets!.depth,
      depthView: depthTexture.createView(),
    });
    return msaaResolvePass;
  };

  /** Point post-FX at the targets, and publish the surface telemetry. */
  const connect = (post: Pick<PostFxHandle, 'setInputs'>): void => {
    postFx = post;
    post.setInputs({
      sceneView: sceneTexture.createView(),
      sceneTexture,
      depthView: depthTexture.createView(),
      width: pixelWidth,
      height: pixelHeight,
    });
    telemetry.surface.cssWidth = width;
    telemetry.surface.cssHeight = height;
    telemetry.surface.devicePixelRatio = devicePixelRatioNow();
    telemetry.surface.scale = initialBacking.scale;
    telemetry.surface.width = pixelWidth;
    telemetry.surface.height = pixelHeight;
    telemetry.surface.outputWidth = canvas.width;
    telemetry.surface.outputHeight = canvas.height;
    telemetry.surface.antialias = surfaceCaps.antialias;
  };

  /** #894 FR4 — the water's reflection capture reads the targets too. */
  const connectSsr = (capture: Pick<WaterSsrCapturePass, 'setTargets'> | null): void => {
    waterSsrCapture = capture;
  };

  // #731 FR2 — read once a frame: the ResizeObserver's last report where
  // there is one, the element's client size otherwise. Targets are rebuilt
  // only when the backing size changes, so at most once a frame.
  let lastCssW = 0;
  let lastCssH = 0;
  /**
   * Size the targets for this frame at `drawnScale`. `onCssResize` runs when
   * the CSS box itself changed after the first frame (a fullscreen toggle or
   * a window resize), so the governor re-reads the frame cost.
   */
  const resize = (drawnScale: number, onCssResize: () => void): void => {
    const dpr = devicePixelRatioNow();
    const fixedNow = fixedBacking(deps.fixedSize);
    const { cssW, cssH, backing } = fixedNow
      ? { cssW: fixedNow.width, cssH: fixedNow.height, backing: fixedNow }
      : canvasBacking(canvas, observedSize, { width, height }, dpr, surfaceCaps);
    width = cssW;
    height = cssH;
    telemetry.surface.cssWidth = cssW;
    telemetry.surface.cssHeight = cssH;
    telemetry.surface.devicePixelRatio = dpr;
    telemetry.surface.scale = backing.scale;
    // #1187 FR5 — the governor's render scale; the canvas CSS box is unchanged,
    // so the browser stretches the smaller backing store over it.
    const w = Math.max(1, Math.round(backing.width * drawnScale));
    const h = Math.max(1, Math.round(backing.height * drawnScale));
    if (cssW !== lastCssW || cssH !== lastCssH) {
      // A fullscreen toggle or a window resize: re-read the frame cost.
      if (lastCssW !== 0) onCssResize();
      lastCssW = cssW;
      lastCssH = cssH;
    }
    // The canvas follows the screen, not the governor's scale; a fixed size
    // (the headset's eye) leaves it alone.
    const output = fixedNow ?? outputFor(cssW, cssH, upscaleOn ? backing : { width: w, height: h });
    if (!fixedNow && (canvas.width !== output.width || canvas.height !== output.height)) {
      canvas.width = output.width;
      canvas.height = output.height;
    }
    telemetry.surface.outputWidth = output.width;
    telemetry.surface.outputHeight = output.height;
    if (w === pixelWidth && h === pixelHeight) return;
    pixelWidth = w;
    pixelHeight = h;
    telemetry.surface.width = w;
    telemetry.surface.height = h;
    if (presentTexture) {
      presentTexture.destroy();
      presentTexture = createPresent(w, h);
      presentTextureView = presentTexture?.createView() ?? null;
      if (presentTextureView) upscalePass?.setSource(presentTextureView, w, h);
    }
    depthTexture.destroy();
    depthTexture = device.createTexture({
      label: 'depth',
      size: { width: w, height: h },
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    sceneTexture.destroy();
    sceneTexture = device.createTexture({
      label: 'scene-hdr',
      size: { width: w, height: h },
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    postFx?.setInputs({
      sceneView: sceneTexture.createView(),
      sceneTexture,
      depthView: depthTexture.createView(),
      width: w,
      height: h,
    });
    if (msaaTargets) {
      msaaTargets.colour.destroy();
      msaaTargets.depth.destroy();
      msaaTargets = createMsaaTargets(w, h);
      msaaResolvePass?.setTargets({
        sceneView: sceneTexture.createView(),
        msaaDepthTexture: msaaTargets!.depth,
        depthView: depthTexture.createView(),
      });
    }
    waterSsrCapture?.setTargets(ssrTargets(w, h));
  };

  return {
    surfaceCaps,
    get width(): number {
      return width;
    },
    get height(): number {
      return height;
    },
    get pixelWidth(): number {
      return pixelWidth;
    },
    get pixelHeight(): number {
      return pixelHeight;
    },
    /** The colour target the scene passes draw into (the MSAA one where there is one). */
    get colourTarget(): GPUTexture {
      return msaaTargets ? msaaTargets.colour : sceneTexture;
    },
    get depthTarget(): GPUTexture {
      return msaaTargets ? msaaTargets.depth : depthTexture;
    },
    get multisampled(): boolean {
      return !!msaaTargets;
    },
    ssrTargets,
    createResolvePass,
    /** `upscale-sharp` — the frame's last pass, or null without the flag. */
    get upscalePass(): UpscalePass | null {
      return upscalePass;
    },
    /**
     * Where post-FX writes this frame: the canvas view, or with
     * `upscale-sharp` (and fewer pixels drawn than shown) the present texture,
     * which the upscale pass then draws up to `canvasView`.
     */
    presentView(canvasView: GPUTextureView): GPUTextureView {
      if (!presentTextureView || !upscaling()) {
        upscalePass?.setTarget(null);
        return canvasView;
      }
      upscalePass?.setTarget(canvasView);
      return presentTextureView;
    },
    connect,
    connectSsr,
    resize,
    dispose(): void {
      stopObserving();
      sceneTexture.destroy();
      depthTexture.destroy();
      msaaTargets?.colour.destroy();
      msaaTargets?.depth.destroy();
      presentTexture?.destroy();
      upscalePass?.dispose();
    },
  };
};
