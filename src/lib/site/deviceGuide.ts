/**
 * #1691 FR7 — the website's device guide: what each graphics tier draws, and
 * the tier a range of phones, tablets and laptops from 2020 on start at.
 *
 * Nothing here is typed by hand twice. A tier's features are read from the
 * engine's own tables (`tierCapsFor`, `shadowConfigFor`), and a device's tier
 * is the app's own starting estimate (`estimateStartTier`) unless a real run
 * of the device check is recorded for it in `docs/site/devices.json`.
 *
 * Pure: the page's server load reads the JSON and calls these.
 */
import { TIER_LABELS, isPerformanceMode, tierBelow, type PerformanceMode } from '../domain/performanceTier';
import { estimateStartTier } from '../domain/gpuStartTier';
import { ESTIMATE_PIXEL_RATIO } from '../adapters/gpuProfile';
import { tierCapsFor } from '../renderer/engine/tierCaps';
import { shadowConfigFor } from '../renderer/engine/shadowConfig';

export type DeviceForm = 'phone' | 'tablet' | 'laptop';
export type DevicePlatform = 'ios' | 'ipados' | 'android' | 'windows' | 'macos' | 'chromeos';

export interface DeviceEntry {
  readonly year: number;
  readonly form: DeviceForm;
  readonly platform: DevicePlatform;
  readonly name: string;
  readonly gpu: string;
  readonly vendor: string;
  readonly architecture: string;
  /** CSS width and height of the row page in a full-screen browser. */
  readonly viewport: readonly [number, number];
  readonly dpr: number;
  /** A real run of the device check: the tier it kept and the issue that measured it. */
  readonly measured?: { readonly tier: string; readonly by: string } | undefined;
}

export interface DeviceRow {
  readonly year: number;
  readonly form: DeviceForm;
  readonly name: string;
  readonly gpu: string;
  readonly tier: PerformanceMode;
  readonly tierLabel: string;
  /** `measured`: a device check was run on it; `estimate`: the app's starting estimate. */
  readonly basis: 'measured' | 'estimate';
  readonly measuredBy: string | null;
  /** #1691 FR5 — a phone or tablet starts one tier lower until a smooth row (null when nothing is below). */
  readonly firstRowTier: PerformanceMode | null;
  /** WebGPU in this browser and GPU, per the browsers' published support. */
  readonly webgpu: 'yes' | 'not confirmed';
  /** Web Bluetooth, to pair a rower: not in any iPhone or iPad browser. */
  readonly pairsRower: boolean;
}


const handheld = (form: DeviceForm): boolean => form !== 'laptop';

/** Chrome on Android lists Qualcomm and Arm GPUs only (web.dev, Chrome 121). */
const ANDROID_WEBGPU_VENDORS = new Set(['qualcomm', 'arm']);

export const deviceRow = (d: DeviceEntry): DeviceRow => {
  // Pixels counted as the page counts them (`readGpuProfile`).
  const ratio = Math.min(Math.max(d.dpr, 1), ESTIMATE_PIXEL_RATIO);
  const estimate = estimateStartTier({
    vendor: d.vendor,
    architecture: d.architecture,
    device: '',
    description: '',
    maxTextureDimension2D: 8192,
    backingPixels: d.viewport[0] * d.viewport[1] * ratio * ratio,
    handheld: handheld(d.form),
  });
  const measured = d.measured && isPerformanceMode(d.measured.tier) ? d.measured.tier : null;
  const tier = measured ?? estimate.tier;
  return {
    year: d.year,
    form: d.form,
    name: d.name,
    gpu: d.gpu,
    tier,
    tierLabel: TIER_LABELS[tier],
    basis: measured ? 'measured' : 'estimate',
    measuredBy: measured ? (d.measured?.by ?? null) : null,
    firstRowTier: handheld(d.form) ? tierBelow(tier) : null,
    webgpu: d.platform === 'android' && !ANDROID_WEBGPU_VENDORS.has(d.vendor) ? 'not confirmed' : 'yes',
    pairsRower: d.platform !== 'ios' && d.platform !== 'ipados',
  };
};

/** Devices by form (phones, tablets, laptops), then year, then name. */
export const deviceRows = (devices: readonly DeviceEntry[]): readonly DeviceRow[] => {
  const order: Record<DeviceForm, number> = { phone: 0, tablet: 1, laptop: 2 };
  return devices
    .map(deviceRow)
    .sort((a, b) => order[a.form] - order[b.form] || a.year - b.year || a.name.localeCompare(b.name));
};

const ANTIALIAS: Readonly<Record<string, string>> = {
  fxaa: 'FXAA edge smoothing',
  msaa: '4x MSAA edge smoothing',
  'msaa+fxaa': '4x MSAA plus FXAA edge smoothing',
};

/** What a tier draws, in plain words, from the engine's own tier tables. */
export const tierFeatures = (tier: PerformanceMode): readonly string[] => {
  const caps = tierCapsFor(tier);
  const shadows = shadowConfigFor(tier);
  const out: string[] = [];
  out.push(caps.drawShadows ? `Sun shadows (${shadows.cascades} cascades, ${shadows.atlasSize} px)` : 'No sun shadows');
  out.push(caps.drawBuildings ? 'Buildings along the bank' : 'No buildings');
  if (caps.drawClouds) out.push('Clouds');
  if (caps.drawWakeParticles) out.push('Wake and oar splashes');
  if (caps.drawWaterSsr) out.push('Reflections of the scene in the water');
  if (caps.drawSsao) out.push('Ambient occlusion (soft contact shading)');
  if (caps.drawSceneryHq) out.push('High-detail models near the boat');
  if (caps.farTreeMetres > 0) out.push(`Trees drawn out to ${(caps.farTreeMetres / 1000).toLocaleString('en-GB')} km`);
  if (caps.fleetCount > 0) out.push(`${caps.fleetCount} other boats on the water`);
  out.push(ANTIALIAS[caps.antialias] ?? caps.antialias);
  out.push(`Up to ${caps.maxPixelRatio}x screen sharpness`);
  return out;
};
