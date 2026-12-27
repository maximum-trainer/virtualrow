/**
 * Shader-grass enable predicate (#496 Phase 2) ported from
 * `src/lib/scene/canvasSurface.ts` `drawsShaderGrass` /
 * `isShaderGrassEnabled`. Decides whether the bank pass should mount its
 * biome-density grass modulation on a given tier, honouring the global
 * `window.__VIRTUALROW_SHADER_GRASS = false` kill switch.
 *
 * Three-free so the renderer can import it directly, and separated from the
 * pre-#542 copy so the two engines can't drift. The predicate shape (medium+,
 * default on) matches the pre-#542 scene's Phase 2 state.
 */
import type { PerformanceMode } from '../../domain/performanceTier';

/** The biome tint's strength per tier; 0 where the tier runs no shader grass. */
const SHADER_GRASS_STRENGTH: Readonly<Record<PerformanceMode, number>> = {
  basic: 0,
  low: 0,
  medium: 0.6,
  high: 0.85,
  'extra-high': 1,
  ultra: 1,
};

/** Which tiers run the biome-density grass contribution at all. */
export const drawsShaderGrass = (mode: PerformanceMode): boolean => SHADER_GRASS_STRENGTH[mode] > 0;

/**
 * Whether this tier actually mounts shader grass right now. True unless the
 * tier predicate rules it out OR the global kill switch has been set to
 * `false`; `undefined` reads as on (Phase 2 flipped the default).
 */
export const isShaderGrassEnabled = (mode: PerformanceMode): boolean => {
  if (!drawsShaderGrass(mode)) return false;
  if (typeof window === 'undefined') return true;
  const g = (window as unknown as { __VIRTUALROW_SHADER_GRASS?: boolean }).__VIRTUALROW_SHADER_GRASS;
  return g !== false;
};

/**
 * The modulation strength for the bank's density chunk at this tier. Zero on
 * the two lowest tiers / when the kill switch is set, so the pass can keep
 * its pipeline but skip the chunk at the shader level; a smaller value on
 * medium than on high so a weaker rig gets a lighter touch of the biome
 * tint, matching the tier scaling the pre-#542 scene's #496 Phase 2 rolls out through
 * `densityScale`.
 */
export const shaderGrassStrengthFor = (mode: PerformanceMode): number => {
  return isShaderGrassEnabled(mode) ? SHADER_GRASS_STRENGTH[mode] : 0;
};
