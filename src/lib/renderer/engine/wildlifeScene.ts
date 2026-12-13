/**
 * #1146 RV-27 FR2 — the engine side of the ducks and swans.
 *
 * Holds the route's birds (`scenery/wildlife.ts`), steps them each frame
 * against the player's boat, and turns the ones near the boat into
 * instance matrices for the `w01-mallard-duck` / `w02-mute-swan` kit GLBs,
 * which `rideScene.ts` registers on the scenery-mesh pass as dynamic meshes
 * (moved every frame, no cull cells). The kit's forward is +X and its
 * waterline Z = 0, which the importer turns into engine +X and y = 0.
 */
import type { RouteCurve, CurvePoint } from '../math/curve';
import { mat4, type Mat4 } from '../math/mat4';
import { vec3 } from '../math/vec3';
import {
  makeBird,
  planWildlife,
  stepWildlife,
  type Bird,
  type BirdKind,
} from '../../scenery/wildlife';

export const BIRD_KIT_IDS: Readonly<Record<BirdKind, string>> = {
  duck: 'w01-mallard-duck',
  swan: 'w02-mute-swan',
};

/** Birds drawn this far ahead of the boat (metres along the course). */
export const WILDLIFE_DRAW_AHEAD_M = 220;
/** ...and this far behind. */
export const WILDLIFE_DRAW_BEHIND_M = 80;
/** Upper bound on drawn birds of one kind, for the instance buffer. */
export const WILDLIFE_MAX_INSTANCES = 32;

export interface WildlifeTelemetry {
  total: number;
  drawn: number;
  scattered: number;
  /** Birds within 60 m of the boat, nearest first. */
  near: { kind: BirdKind; s: number; d: number; mode: string; gapM: number }[];
}

export interface WildlifeScene {
  readonly birds: Bird[];
  /**
   * Step the birds and return the instance matrices per kit id. `boatS` is
   * the boat's metres along the course; `t` the scene clock, `dt` seconds.
   */
  update(boatS: number, t: number, dt: number): ReadonlyMap<string, Mat4[]>;
  /** Test seam: put a bird `aheadM` in front of the boat, `lateralM` off the line. */
  place(kind: BirdKind, boatS: number, aheadM: number, lateralM: number): Bird;
  readonly telemetry: WildlifeTelemetry;
}

/**
 * The bird's model matrix: on the water at the course point `s`, `d`
 * metres off the line on `placeBoat`'s positive lateral side, facing its swim heading, bobbing a
 * couple of centimetres.
 */
export const birdMatrix = (
  out: Mat4,
  curve: RouteCurve,
  totalMetres: number,
  bird: Bird,
  t: number,
  scratch: CurvePoint,
): Mat4 =>
  routeFrameMatrix(out, curve, totalMetres, bird.s, bird.d, bird.heading, 0.02 * Math.sin(t * 2.1 + bird.seed * 6.283), scratch);

/** Kit GLBs are authored in millimetres (as `ASSET_SCALE` in rideScene). */
export const KIT_MM_TO_M = 0.001;

/**
 * A kit model's matrix at course point `s`, `d` metres off the line (the
 * side `placeBoat` puts a positive lateral offset), its +X turned
 * `heading` radians from the course direction, lifted `lift` metres. Used
 * by the birds (#1146 FR2) and the coach launch (FR4), scaled from the
 * kit's millimetres; the figures (FR3) pass `scale` 1 for a metre skeleton.
 */
export const routeFrameMatrix = (
  out: Mat4,
  curve: RouteCurve,
  totalMetres: number,
  s: number,
  d: number,
  heading: number,
  lift: number,
  scratch: CurvePoint,
  scale = KIT_MM_TO_M,
): Mat4 => {
  const progress = Math.max(0, Math.min(1, s / (totalMetres > 0 ? totalMetres : 1)));
  const p = curve.sample(progress, scratch);
  const [ptx = 0, , ptz = -1] = p.tangent;
  const [px = 0, py = 0, pz = 0] = p.position;
  const len = Math.hypot(ptx, ptz) || 1;
  const tx = ptx / len;
  const tz = ptz / len;
  // The side `placeBoat` puts a positive lateral offset on.
  const nx = -tz;
  const nz = tx;
  const fx = tx * Math.cos(heading) + nx * Math.sin(heading);
  const fz = tz * Math.cos(heading) + nz * Math.sin(heading);
  // Columns: X → forward, Y → up, Z → X × Y.
  // `scale` takes the kit's millimetres to metres (1 for a parent frame in metres).
  out[0] = fx * scale; out[1] = 0; out[2] = fz * scale; out[3] = 0;
  out[4] = 0; out[5] = scale; out[6] = 0; out[7] = 0;
  out[8] = -fz * scale; out[9] = 0; out[10] = fx * scale; out[11] = 0;
  out[12] = px + nx * d;
  out[13] = py + lift;
  out[14] = pz + nz * d;
  out[15] = 1;
  return out;
};

export const createWildlifeScene = (curve: RouteCurve, totalMetres: number, routeKey: string): WildlifeScene => {
  const birds = planWildlife(totalMetres, routeKey);
  const scratch: CurvePoint = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const pools = new Map<string, Mat4[]>();
  const out = new Map<string, Mat4[]>();
  for (const id of Object.values(BIRD_KIT_IDS)) {
    pools.set(id, Array.from({ length: WILDLIFE_MAX_INSTANCES }, () => mat4()));
    out.set(id, []);
  }
  const telemetry: WildlifeTelemetry = { total: birds.length, drawn: 0, scattered: 0, near: [] };
  return {
    birds,
    telemetry,
    place(kind, boatS, aheadM, lateralM) {
      const b = makeBird(kind, boatS + aheadM, lateralM, 0.3);
      birds.push(b);
      telemetry.total = birds.length;
      return b;
    },
    update(boatS, t, dt) {
      stepWildlife(birds, { s: boatS, d: 0 }, dt, t, WILDLIFE_DRAW_AHEAD_M + 50);
      for (const list of out.values()) list.length = 0;
      let scattered = 0;
      telemetry.near.length = 0;
      for (const b of birds) {
        if (b.mode !== 'idle') scattered += 1;
        const gap = b.s - boatS;
        if (gap > WILDLIFE_DRAW_AHEAD_M || gap < -WILDLIFE_DRAW_BEHIND_M) continue;
        const id = BIRD_KIT_IDS[b.kind];
        const list = out.get(id)!;
        const pool = pools.get(id)!;
        if (list.length >= pool.length) continue;
        list.push(birdMatrix(pool[list.length]!, curve, totalMetres, b, t, scratch));
        const gapM = Math.hypot(gap, b.d);
        if (gapM <= 60) telemetry.near.push({ kind: b.kind, s: b.s, d: b.d, mode: b.mode, gapM });
      }
      telemetry.near.sort((a, b) => a.gapM - b.gapM);
      telemetry.scattered = scattered;
      telemetry.drawn = [...out.values()].reduce((n, l) => n + l.length, 0);
      return out;
    },
  };
};
