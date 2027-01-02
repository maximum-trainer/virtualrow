/**
 * #1691 FR2 — Auto's starting estimate: the tier the device check builds
 * first, from what the browser says about the GPU before a frame is drawn.
 *
 * `GPUAdapter.info` names the vendor and, in Chrome, the GPU family (Dawn's
 * `gpu_info.json`: "Gen 9", "Turing", "Adreno 7xx", reported lower-case and
 * hyphenated as `gen-9`, `turing`, `adreno-7xx`). Safari may leave the
 * family empty. Each family maps to the tier it is expected to hold at
 * 1080p; the screen's pixel count, a phone or tablet, and a GPU that cannot
 * make an 8K texture can only lower it. An adapter it does not recognise
 * starts where every device started before #1691: `medium`.
 *
 * This is a guess, and the device check still has the last word: it is only
 * where the search starts, and what Auto uses when nothing can be measured.
 *
 * Pure and framework-free.
 */
import { tierRank } from './performanceTier';
import { PROBE_TIERS, type ProbeTier } from './tierProbeSearch';

/**
 * The pixel ratio the estimate counts pixels at: `medium`'s cap
 * (`tierCaps.maxPixelRatio`), where an unrecognised device starts. Counting
 * at the top tiers' 2x would mark down every high-density tablet and Mac for
 * pixels its starting tier never draws.
 */
export const ESTIMATE_PIXEL_RATIO = 1.5;

/** What the browser says about the GPU and the screen it draws to. */
export interface GpuProfile {
  readonly vendor: string;
  readonly architecture: string;
  readonly device: string;
  readonly description: string;
  /** `adapter.limits.maxTextureDimension2D`; 8192 is WebGPU's floor for a core device. */
  readonly maxTextureDimension2D: number;
  /** CSS pixels times the device pixel ratio the scene would draw at. */
  readonly backingPixels: number;
  /** A phone or tablet: touch-first, small screen. */
  readonly handheld: boolean;
}

export type StartTierSource = 'adapter' | 'default';

export interface StartTierEstimate {
  readonly tier: ProbeTier;
  /** `adapter`: from the GPU family; `default`: unrecognised, today's `medium`. */
  readonly source: StartTierSource;
  /** The normalised `vendor/architecture` that was looked up. */
  readonly gpuClass: string;
}

/** 1920 × 1080: the screen each family's tier below is set for. */
export const REFERENCE_BACKING_PIXELS = 1920 * 1080;

/** The start when the GPU is not recognised (pre-#1691 behaviour). */
export const DEFAULT_START_TIER: ProbeTier = 'medium';

/** Highest start for a phone or tablet: they heat up over a row (#1691 FR5). */
export const HANDHELD_START_CAP: ProbeTier = 'high';

/** Below WebGPU's core limit: a compatibility-class GPU. */
const SMALL_TEXTURE_LIMIT = 8192;
const SMALL_TEXTURE_CAP: ProbeTier = 'low';

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** `vendor/architecture`, lower-case, punctuation and spaces dropped. */
export const gpuClassOf = (vendor: string, architecture: string): string => `${norm(vendor)}/${norm(architecture)}`;

/**
 * Each GPU family's expected tier at 1080p. Desktop figures follow the
 * measured test laptop (#1629: Intel gen-9 medium, NVIDIA Turing extra-high) and each
 * family's published class; phone figures are guesses until a device is
 * measured (#1691 FR6 / the website's device guide).
 */
const FAMILY_TIER: Readonly<Record<string, ProbeTier>> = {
  // Intel
  'intel/gen7': 'basic',
  'intel/gen8': 'basic',
  'intel/gen9': 'medium',
  'intel/gen11': 'medium',
  'intel/gen12lp': 'medium',
  'intel/gen12hp': 'extra-high',
  'intel/xelpg': 'high',
  'intel/xe2lpg': 'high',
  'intel/xe2hpg': 'extra-high',
  'intel/xe3lpg': 'high',
  'intel/xe3lpgxs': 'medium',
  // NVIDIA
  'nvidia/fermi': 'basic',
  'nvidia/kepler': 'low',
  'nvidia/maxwell': 'medium',
  'nvidia/pascal': 'high',
  'nvidia/volta': 'extra-high',
  'nvidia/turing': 'extra-high',
  'nvidia/ampere': 'extra-high',
  'nvidia/lovelace': 'extra-high',
  'nvidia/blackwell': 'extra-high',
  // AMD: RDNA 2/3 covers both the 680M/780M iGPUs and discrete cards, so it
  // starts at high and the check walks a discrete card up.
  'amd/terascale2': 'basic',
  'amd/gcn1': 'low',
  'amd/gcn2': 'low',
  'amd/gcn3': 'low',
  'amd/gcn4': 'low',
  'amd/gcn5': 'low',
  'amd/rdna1': 'high',
  'amd/rdna2': 'high',
  'amd/rdna3': 'high',
  'amd/rdna4': 'extra-high',
  // Qualcomm (phones, tablets, Snapdragon X laptops)
  'qualcomm/adreno4xx': 'basic',
  'qualcomm/adreno5xx': 'basic',
  'qualcomm/adreno6xx': 'low',
  'qualcomm/adreno7xx': 'medium',
  'qualcomm/adreno8xx': 'high',
  // Arm Mali
  'arm/midgard': 'basic',
  'arm/bifrost': 'basic',
  'arm/valhall': 'low',
  'arm/gen5': 'medium',
  // Imagination PowerVR
  'imgtec/rogue': 'basic',
  'imgtec/furian': 'low',
  'imgtec/bseries': 'low',
  'imgtec/dseries': 'medium',
  // Samsung Xclipse (RDNA in Exynos)
  'samsung/rdna2': 'medium',
  'samsung/rdna3': 'medium',
  'huawei/maleoon': 'low',
  'broadcom/videocore': 'basic',
};

/** Vendors whose family is often not reported (Safari): the vendor alone, desk / handheld. */
const VENDOR_TIER: Readonly<Record<string, { desk: ProbeTier; handheld: ProbeTier }>> = {
  apple: { desk: 'high', handheld: 'medium' },
};

const capAt = (tier: ProbeTier, cap: ProbeTier): ProbeTier => (tierRank(tier) > tierRank(cap) ? cap : tier);

const stepDown = (tier: ProbeTier, steps: number): ProbeTier =>
  PROBE_TIERS[Math.max(0, PROBE_TIERS.indexOf(tier) - steps)] ?? 'basic';

/** Tiers to drop for the pixel count: one past 2× 1080p (above 1440p), two from 4× (4K). */
const pixelSteps = (backingPixels: number): number => {
  const ratio = backingPixels / REFERENCE_BACKING_PIXELS;
  if (ratio >= 4) return 2;
  if (ratio > 2) return 1;
  return 0;
};

export const estimateStartTier = (p: GpuProfile): StartTierEstimate => {
  const gpuClass = gpuClassOf(p.vendor, p.architecture);
  const vendor = norm(p.vendor);
  const family = FAMILY_TIER[gpuClass];
  const byVendor = VENDOR_TIER[vendor];
  const base = family ?? (byVendor ? (p.handheld ? byVendor.handheld : byVendor.desk) : null);
  if (base === null) return { tier: DEFAULT_START_TIER, source: 'default', gpuClass };
  let tier = stepDown(base, pixelSteps(p.backingPixels));
  if (p.handheld) tier = capAt(tier, HANDHELD_START_CAP);
  if (p.maxTextureDimension2D < SMALL_TEXTURE_LIMIT) tier = capAt(tier, SMALL_TEXTURE_CAP);
  return { tier, source: 'adapter', gpuClass };
};

/**
 * #1691 FR4 — which GPU a stored Auto tier was measured on. Null when the
 * browser names nothing (a fingerprint of empty strings would match every GPU).
 */
export const adapterFingerprint = (info: Pick<GpuProfile, 'vendor' | 'architecture' | 'device' | 'description'>): string | null => {
  const parts = [info.vendor, info.architecture, info.device, info.description].map((s) => s.trim().toLowerCase());
  return parts.every((s) => s === '') ? null : parts.join('|');
};
