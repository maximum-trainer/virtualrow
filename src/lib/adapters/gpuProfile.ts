/**
 * #1691 FR2 / FR4 — ask the browser about the GPU once, before the device
 * check builds anything: the adapter's vendor and family, its texture limit,
 * the pixels the scene will draw, and whether this is a phone or tablet.
 *
 * Never fails: no WebGPU, no adapter, a rejected request or a slow one all
 * read as `null`, and the check starts where it always did. The engine still
 * requests its own adapter when it attaches.
 */
import { Effect } from 'effect';
import type { GpuProfile } from '../domain/gpuStartTier';

/** The adapter fields read here, as the browser may or may not give them. */
interface AdapterLike {
  readonly info?: { readonly vendor?: string; readonly architecture?: string; readonly device?: string; readonly description?: string };
  readonly limits?: { readonly maxTextureDimension2D?: number };
}

/** What `readGpuProfile` reads from the page (a seam for tests). */
export interface GpuProfileHost {
  readonly gpu: { requestAdapter(): Promise<AdapterLike | null> } | undefined;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly devicePixelRatio: number;
  /** `(pointer: coarse)`: the main pointer is a finger. */
  readonly coarsePointer: boolean;
}

/** Long enough for any adapter request; short enough that a stalled one does not hold the loading screen. */
export const GPU_PROFILE_TIMEOUT_MS = 1_500;

/**
 * The pixel ratio the estimate counts pixels at: `medium`'s cap
 * (`tierCaps.maxPixelRatio`), where an unrecognised device starts. Counting
 * at the top tiers' 2x would mark down every high-density tablet and Mac for
 * pixels its starting tier never draws.
 */
export const ESTIMATE_PIXEL_RATIO = 1.5;

/** The page's own host. */
export const pageGpuProfileHost = (win: Window): GpuProfileHost => ({
  gpu: win.navigator.gpu,
  innerWidth: win.innerWidth,
  innerHeight: win.innerHeight,
  devicePixelRatio: win.devicePixelRatio || 1,
  coarsePointer: typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches,
});

const toProfile = (adapter: AdapterLike, host: GpuProfileHost): GpuProfile => {
  const ratio = Math.min(Math.max(host.devicePixelRatio, 1), ESTIMATE_PIXEL_RATIO);
  return {
    vendor: adapter.info?.vendor ?? '',
    architecture: adapter.info?.architecture ?? '',
    device: adapter.info?.device ?? '',
    description: adapter.info?.description ?? '',
    maxTextureDimension2D: adapter.limits?.maxTextureDimension2D ?? 8192,
    backingPixels: host.innerWidth * host.innerHeight * ratio * ratio,
    handheld: host.coarsePointer,
  };
};

export const readGpuProfile = (host: GpuProfileHost, timeoutMs: number = GPU_PROFILE_TIMEOUT_MS): Effect.Effect<GpuProfile | null> => {
  const gpu = host.gpu;
  if (!gpu) return Effect.succeed(null);
  return Effect.tryPromise(() => gpu.requestAdapter()).pipe(
    Effect.map((adapter) => (adapter ? toProfile(adapter, host) : null)),
    Effect.timeout(timeoutMs),
    Effect.orElseSucceed(() => null),
  );
};
