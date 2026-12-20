/// <reference types="vite/client" />
/**
 * Reads the graphics-overhaul flags (docs/graphics-roadmap.md) from this
 * bundle and browser: `VITE_GFX_FEATURES` at build time, then, outside
 * production, the 🐛 panel's stored pin and the `?gfx=` URL switch. The
 * parsing and layering rules live in `scene/graphicsFeatures.ts`.
 */
import { DEBUG_TOOLS } from '../deployEnv';
import {
  GRAPHICS_FEATURES_GLOBAL,
  enabledGraphicsFeatures,
  readStoredGraphicsFeatureSpec,
  readUrlGraphicsFeatureSpec,
  resolveGraphicsFeatures,
  type GraphicsFeatureFlags,
  type GraphicsFeatureHost,
  type GraphicsFeatureSpecApplied,
} from '../scene/graphicsFeatures';

declare global {
  interface ImportMetaEnv {
    /** Graphics flags a deploy turns on for everyone, e.g. `scenery-pbr,sky-ibl`. */
    readonly VITE_GFX_FEATURES?: string;
  }
}

export const BUILD_GRAPHICS_FEATURES: string | undefined = import.meta.env.VITE_GFX_FEATURES;

export const readGraphicsFeatures = (
  host: GraphicsFeatureHost | undefined,
  tier: string | undefined,
  debugTools: boolean = DEBUG_TOOLS,
  build: string | undefined = BUILD_GRAPHICS_FEATURES,
): GraphicsFeatureSpecApplied =>
  resolveGraphicsFeatures({
    tier,
    build,
    stored: readStoredGraphicsFeatureSpec(host),
    url: readUrlGraphicsFeatureSpec(host),
    debugTools,
  });

/** What a debug build publishes on `window.__VIRTUALROW_GFX_FEATURES`. */
export interface PublishedGraphicsFeatures {
  readonly enabled: readonly string[];
  readonly unknown: readonly string[];
}

/**
 * Publish the resolved set so the capture tooling can prove which variant it
 * photographed. A no-op in production, where there is no tooling to read it.
 */
export const publishGraphicsFeatures = (
  target: object | undefined,
  applied: { readonly flags: GraphicsFeatureFlags; readonly unknown: readonly string[] },
  debugTools: boolean = DEBUG_TOOLS,
): void => {
  if (!debugTools || !target) return;
  const published: PublishedGraphicsFeatures = {
    enabled: enabledGraphicsFeatures(applied.flags),
    unknown: applied.unknown,
  };
  Reflect.set(target, GRAPHICS_FEATURES_GLOBAL, published);
};
