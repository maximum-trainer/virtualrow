/**
 * #726 VP-08 FR3 — the fade-in of a kit model registered mid-ride.
 *
 * A model used to appear at full opacity on the frame its fetch, decode
 * and upload finished, wherever the boat was. Each registered mesh now
 * carries a reveal uniform (`packRevealUniform`), and the fragment stage
 * of `sceneryMesh.wgsl` dithers its instances in over
 * `SCENERY_REVEAL_SECONDS` from that time. `revealAlpha` is the same
 * curve on the CPU, for telemetry and tests.
 *
 * The fade is skipped beyond `SCENERY_VISIBILITY_METRES`, the camera's far
 * plane: nothing out there is drawn, so it needs no fade.
 */
import { sceneryFogTransmittance } from '../engine/shaderSnippets';

/**
 * #1189 FR2 — a 1.5 s fade with a coarse screen-door dither was captured
 * mid-ride as a stippled grey block across the river. A 4 s fade with the
 * same shader hides the transition against the row's natural scroll, so a
 * reveal that does land inside the frustum is read as fog settling rather
 * than a model arriving.
 */
export const SCENERY_REVEAL_SECONDS = 4;

/** The ride camera's far plane (`projectionWithInsets(..., 0.1, 2000)`). */
export const SCENERY_VISIBILITY_METRES = 2000;

/** Reveal time for a mesh that should draw fully from its first frame. */
export const ALWAYS_REVEALED = -1e9;

/** Bytes of the per-mesh reveal uniform: {revealTime, fadeSeconds, visibility, drawDistance}. */
export const SCENERY_REVEAL_UNIFORM_BYTES = 16;

export interface RevealOptions {
  fadeSeconds?: number;
  visibilityMetres?: number;
}

/**
 * Opacity of an instance `distanceMetres` from the camera at frame time
 * `now` (seconds), for a mesh revealed at `revealTime`.
 */
export const revealAlpha = (
  now: number,
  revealTime: number,
  distanceMetres: number,
  { fadeSeconds = SCENERY_REVEAL_SECONDS, visibilityMetres = SCENERY_VISIBILITY_METRES }: RevealOptions = {},
): number => {
  if (distanceMetres > visibilityMetres) return 1;
  return Math.min(1, Math.max(0, (now - revealTime) / fadeSeconds));
};

/**
 * #1189 FR6 — the transmittance below which a model is read as hidden by
 * fog. Mirrors the shader's own fade-out threshold, so a reveal flagged
 * `visibleAtReveal: false` under this value is one that the shader itself
 * draws invisibly.
 */
export const FOG_HIDDEN_TRANSMITTANCE = 0.05;

export interface RevealVisibilityInput {
  /** Camera (or boat-chase proxy) world position XZ. */
  readonly eyeX: number;
  readonly eyeZ: number;
  /** Unit forward direction XZ (what the camera looks at). */
  readonly forwardX: number;
  readonly forwardZ: number;
  /** Half of the horizontal field of view, radians. */
  readonly halfFovRadians: number;
  /** The aerial fog density, `frame.fog[1]` (`frame.fog.y`). */
  readonly fogDensity: number;
  /** A distant silhouette is drawn without the ground haze (#725 FR9). */
  readonly fogExempt?: boolean;
  /**
   * The model's instances' XZ, as `SceneryStreamEntry.instanceXZ`. The
   * nearest-to-the-eye instance is the one tested.
   */
  readonly instanceXZ: Float32Array | ArrayLike<number>;
  /** The model's own draw distance (`revealDrawDistance`), 0 for none. */
  readonly drawDistance?: number;
}

export interface RevealVisibility {
  /** Distance to the nearest instance, metres. Infinity when there is none. */
  readonly distanceMeters: number;
  /** True when the nearest instance's bearing from the eye is inside the frustum. */
  readonly inFrustum: boolean;
  /** Haze transmittance at `distanceMeters` (`sceneryFogTransmittance`), 0..1. */
  readonly fogTransmittance: number;
  /** True when the model is drawn visibly at reveal: in frustum, fog ≥ 5%, inside draw distance. */
  readonly visibleAtReveal: boolean;
}

/**
 * #1189 FR6 — compute a reveal's visibility at register time. The haze is
 * the mesh shader's own (`sceneryFogTransmittance`, #1221). The frustum test is a dot-product against the camera forward,
 * a conservative proxy that only accepts instances squarely ahead of the
 * boat; it rejects every instance behind, which is what matters for pop-in.
 */
export const computeRevealVisibility = (input: RevealVisibilityInput): RevealVisibility => {
  const { eyeX, eyeZ, forwardX, forwardZ, halfFovRadians, fogDensity, fogExempt = false, instanceXZ, drawDistance = 0 } = input;
  let best = Infinity;
  let bestDx = 0;
  let bestDz = 0;
  for (let i = 0; i + 1 < instanceXZ.length; i += 2) {
    const px = instanceXZ[i];
    const pz = instanceXZ[i + 1];
    if (px === undefined || pz === undefined) continue;
    const dx = px - eyeX;
    const dz = pz - eyeZ;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) {
      best = d2;
      bestDx = dx;
      bestDz = dz;
    }
  }
  if (!Number.isFinite(best)) {
    return { distanceMeters: Infinity, inFrustum: false, fogTransmittance: 0, visibleAtReveal: false };
  }
  const distance = Math.sqrt(best);
  // Dot with forward against the bearing cosine threshold.
  const forwardLen = Math.hypot(forwardX, forwardZ) || 1;
  const fx = forwardX / forwardLen;
  const fz = forwardZ / forwardLen;
  const bearingCos = distance > 0 ? (bestDx * fx + bestDz * fz) / distance : 1;
  const cosHalfFov = Math.cos(Math.max(0, halfFovRadians));
  const inFrustum = bearingCos >= cosHalfFov;
  // #1221 — the haze the mesh shader really applies. `frame.fog` holds
  // densities, not near/far metres: read as metres it left every reveal at
  // transmittance 0, so `visibleReveals` could never count one.
  const fogTransmittance = fogExempt ? 1 : sceneryFogTransmittance(distance, fogDensity);
  const beyondDraw = drawDistance > 0 && distance > drawDistance;
  const visibleAtReveal = inFrustum && !beyondDraw && fogTransmittance >= FOG_HIDDEN_TRANSMITTANCE;
  return { distanceMeters: distance, inFrustum, fogTransmittance, visibleAtReveal };
};

/**
 * `drawDistance` (#725 FR7): metres beyond which the mesh is not drawn, 0 for
 * no limit. The shader dithers it out over the last fifth of that distance.
 */
export const packRevealUniform = (revealTime: number, out = new Float32Array(4), drawDistance = 0): Float32Array => {
  out[0] = revealTime;
  out[1] = SCENERY_REVEAL_SECONDS;
  out[2] = SCENERY_VISIBILITY_METRES;
  out[3] = drawDistance;
  return out;
};
