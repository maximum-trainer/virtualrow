// ============================================================================
// GRAPHICS-QUALITY PREFERENCE (#455 FR5), ported to runes for #542 P1 and
// split into TWO independent axes for #591-fu P2c:
//
//   `quality`  — shader features / shadows / SSAO / DOF / crew & cloud gates.
//   `distance` — scenery LOD / fog + sprout window / stream look-ahead.
//
// Mirrors Biketerra's "View distance" vs "View quality" split so a rig with
// headroom for geometry but little for post-fx can push distance up without
// paying the SSAO cost, and vice versa. Each axis stores under its own
// localStorage key with the same five-tier + `auto` scheme + the same
// legacy-value migration the single pre-split axis used (#455 D3), so an
// existing user carries their old `virtualrow:graphics-quality` setting
// over as the DEFAULT for both axes on first boot.
// ============================================================================

import { TIER_LABELS, isPerformanceMode, type PerformanceMode } from '../domain/performanceTier';

/** The rower's graphics-quality choice: `auto`, or one of the tiers. */
export type GraphicsQuality = 'auto' | PerformanceMode;

/** Legacy key — read on first boot to seed both axes, written to for back-compat. */
export const GRAPHICS_QUALITY_STORAGE_KEY = 'virtualrow:graphics-quality';
/** #591-fu P2c: new per-axis keys. */
export const GRAPHICS_QUALITY_KEY = 'virtualrow:graphics-quality';
export const GRAPHICS_DISTANCE_KEY = 'virtualrow:graphics-distance';

export const GRAPHICS_QUALITY_OPTIONS: ReadonlyArray<{
  value: GraphicsQuality;
  label: string;
  hint: string;
}> = [
  { value: 'auto', label: 'Auto', hint: 'Match the graphics card' },
  { value: 'basic', label: TIER_LABELS.basic, hint: 'No shadows or effects' },
  { value: 'low', label: TIER_LABELS.low, hint: 'No shadows, simpler water' },
  { value: 'medium', label: TIER_LABELS.medium, hint: 'Shadows, normal maps and colour grade' },
  { value: 'high', label: TIER_LABELS.high, hint: 'SSAO, and the detailed water, trees and towns' },
  { value: 'extra-high', label: TIER_LABELS['extra-high'], hint: 'Depth of field and more of everything' },
  { value: 'ultra', label: TIER_LABELS.ultra, hint: 'Furthest and sharpest, for a fast desktop GPU' },
];

export const isGraphicsQuality = (value: unknown): value is GraphicsQuality =>
  value === 'auto' || isPerformanceMode(value);

/**
 * #455 D3 / FR5 storage migration.
 *
 * Reads a localStorage value and maps legacy three-tier values to the
 * five-tier scheme:
 *   - `'low'`  → `'basic'`      (today's lowest tier keeps its pixels)
 *   - `'high'` → `'extra-high'` (today's top tier keeps its pixels)
 *   - `'auto'` → `'auto'`       (still the picker's "let the app decide")
 *   - new five-tier values pass through
 *   - anything else → `'auto'`
 */
export const migrateLegacyQuality = (stored: unknown): GraphicsQuality => {
  if (stored === 'low') return 'basic';
  if (stored === 'high') return 'extra-high';
  if (isGraphicsQuality(stored)) return stored;
  return 'auto';
};

/**
 * #1548: marks storage whose values are already five-tier. Without it a
 * five-tier `low`/`high` was re-read as the legacy three-tier value on every
 * load (Low came back Basic, High came back Extra High). Storage without the
 * marker is migrated once, written back, and marked.
 */
export const GRAPHICS_SCHEME_KEY = 'virtualrow:graphics-scheme';
const FIVE_TIER_SCHEME = '5';

const readRaw = (key: string): GraphicsQuality | null => {
  const stored = localStorage.getItem(key);
  return isGraphicsQuality(stored) ? stored : null;
};

/** Both axes as stored, with any pre-#455 value migrated exactly once. */
const readStoredAxes = (): { quality: GraphicsQuality; distance: GraphicsQuality } => {
  try {
    if (localStorage.getItem(GRAPHICS_SCHEME_KEY) === FIVE_TIER_SCHEME) {
      return {
        quality: readRaw(GRAPHICS_QUALITY_KEY) ?? 'auto',
        distance: readRaw(GRAPHICS_DISTANCE_KEY) ?? 'auto',
      };
    }
    const quality = migrateLegacyQuality(localStorage.getItem(GRAPHICS_QUALITY_KEY));
    const distance = migrateLegacyQuality(localStorage.getItem(GRAPHICS_DISTANCE_KEY));
    for (const [key, value] of [
      [GRAPHICS_QUALITY_KEY, quality],
      [GRAPHICS_DISTANCE_KEY, distance],
    ] as const) {
      if (localStorage.getItem(key) !== null) localStorage.setItem(key, value);
    }
    localStorage.setItem(GRAPHICS_SCHEME_KEY, FIVE_TIER_SCHEME);
    return { quality, distance };
  } catch {
    // Private browsing, or storage disabled. The default is no worse for it.
    return { quality: 'auto', distance: 'auto' };
  }
};

const persist = (key: string, value: GraphicsQuality): void => {
  try {
    localStorage.setItem(key, value);
    localStorage.setItem(GRAPHICS_SCHEME_KEY, FIVE_TIER_SCHEME);
  } catch {
    // Nothing to do; the choice still applies for this session.
  }
};

/**
 * Remembered across sessions: the rower sets quality AND distance once, not
 * every row. Each axis defaults to `auto`, which hands the engine `undefined`
 * so it can keep using the device-probed tier. A user who already stored a
 * single `virtualrow:graphics-quality` value seeds BOTH axes with it on
 * first construction so the UX is unchanged until they move either slider.
 */
export class GraphicsQualityStore {
  #stored = readStoredAxes();
  quality = $state<GraphicsQuality>(this.#stored.quality);
  distance = $state<GraphicsQuality>(this.#stored.distance);

  /**
   * What to hand the engine's TIER (quality axis). `auto` becomes
   * `undefined` so the engine falls back to its own hardware detection
   * rather than being pinned to a tier.
   */
  readonly performanceMode = $derived<PerformanceMode | undefined>(
    this.quality === 'auto' ? undefined : this.quality,
  );

  /**
   * What to hand the engine's DISTANCE tier. Same `auto` → `undefined`
   * convention as `performanceMode`.
   */
  readonly distanceMode = $derived<PerformanceMode | undefined>(
    this.distance === 'auto' ? undefined : this.distance,
  );

  setQuality = (next: GraphicsQuality): void => {
    if (!isGraphicsQuality(next)) return;
    this.quality = next;
    persist(GRAPHICS_QUALITY_KEY, next);
  };

  setDistance = (next: GraphicsQuality): void => {
    if (!isGraphicsQuality(next)) return;
    this.distance = next;
    persist(GRAPHICS_DISTANCE_KEY, next);
  };
}
