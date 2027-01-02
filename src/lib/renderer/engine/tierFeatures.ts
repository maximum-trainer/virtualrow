/**
 * #1764 Phase 7 — what a tier draws, in plain words, from the engine's own
 * tier tables. The website quotes it; it reaches the website repository
 * through `@virtualrow/domain/siteFacts.generated` (scripts/generate-site-facts.ts).
 */
import type { PerformanceMode } from '../../domain/performanceTier';
import { shadowConfigFor } from './shadowConfig';
import { tierCapsFor } from './tierCaps';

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
