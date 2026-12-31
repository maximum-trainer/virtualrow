/**
 * #1146 RV-27 — the life on and by the water, as one engine module, so
 * `rideScene.ts` only wires it in (it must stay under 1,500 lines, #1141):
 *
 * - FR2: ducks and swans that scatter from the boat (`wildlifeScene.ts`).
 * - FR4: the coach launch beside a structured workout (`plan/coachLaunch.ts`),
 *   with the coach aboard at the helm, turned to watch the boat (#1324).
 * - FR3: walkers, runners and cyclists on the OSM towpaths (`figuresScene.ts`).
 * - FR7: boathouse activity when the start is a club (`scenery/startVenue.ts`).
 *
 * Each kit GLB loads in the background and registers as a dynamic mesh on
 * the scenery-mesh pass; until it has, its creatures still step (so the
 * telemetry and the specs see them) but nothing draws.
 */
import type { RouteCurve, CurvePoint } from '../math/curve';
import { mat4, type Mat4 } from '../math/mat4';
import { LIFE_LOD1_METRES, lifeLodId, splitByDistance } from '../plan/lifeLod';
import { vec3 } from '../math/vec3';
import type { SceneryMeshInput, SceneryInstance } from '../passes/sceneryMesh';
import type { TelemetryHandles } from './telemetry';
import type { Furniture, SceneryModelId } from '../../scenery/courseFurniture';
import type { RowingClub } from '../../utils/rowingClubs';
import type { TowpathSample } from '../../utils/towpaths';
import {
  COACH_LAUNCH_HOLD_M,
  COACH_LAUNCH_KIT_ID,
  COACH_LAUNCH_MESH_ID,
  COACH_STATION_M,
  coachYawToBoat,
  createCoachLaunch,
  stepCoachLaunch,
} from '../plan/coachLaunch';
import { COACH_PARTS, buildCoachMeshes, coachArmTransform, coachMeshId, megaphoneRaise, type CoachPart, type CoachPrimitive } from '../plan/coachCrew';
import type { CrewPalette } from '../plan/crewPalette';
import { figurePose, phaseStep } from '../../scenery/figurePose';
import { BANK_LIFT_METRES } from '../plan/bankStrip';
import { bankReliefAt } from '../plan/bankRelief';
import { FIGURE_SHORE_CLEARANCE_M, dryBankOffset } from '../plan/dryBank';
import {
  BIRD_KIT_IDS,
  WILDLIFE_DRAW_AHEAD_M,
  WILDLIFE_MAX_INSTANCES,
  createWildlifeScene,
  routeFrameMatrix,
} from './wildlifeScene';
import {
  COACH_FIGURE_KIT_IDS,
  FIGURE_DRAW_AHEAD_M,
  FIGURE_KIT_IDS,
  createFiguresScene,
  figureMeshCapacity,
  yawChild,
  type FigureKitId,
  type FigureRider,
} from './figuresScene';
import { LANDING_STAGE, planStartVenueFigures, startClubFor, type VenueKitPlacement } from '../../scenery/startVenue';

/** A decoded kit model, as the scene's loader returns it. */
export interface SceneLifeModel {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  colors: Float32Array;
  baseColor: [number, number, number, number];
  /** Its LOD1, when the manifest lists one (`life-lod`). */
  lod1?: Omit<SceneLifeModel, 'lod1'> | undefined;
}

export interface SceneLifeInput {
  routeCurve: RouteCurve;
  totalDistanceMeters: number;
  routeKey: string;
  /** The render tier (the towpath figures draw at medium and above). */
  tier: string;
  waterEdgesForProgress?: ((progress: number) => { left: number; right: number }) | undefined;
  reliefForProgress?: ((progress: number) => number) | undefined;
  towpathForProgress?: ((progress: number, side: 'left' | 'right') => TowpathSample | null) | undefined;
  /**
   * Whether scene (x, z) is on water the scene draws: the route's strip on
   * every leg (bridged where legs run side by side), its basins and its lake
   * polygons. People on the bank stand clear of it. Omitted: the measured
   * shore (`waterEdgesForProgress`) is the only water.
   */
  onDrawnWater?: ((x: number, z: number) => boolean) | undefined;
  rowingClubs?: readonly RowingClub[] | undefined;
  telemetry: Pick<TelemetryHandles, 'wildlife' | 'coachLaunch' | 'figures'>;
  /** `life-lod` — figures and birds past `LIFE_LOD1_METRES` draw from their LOD1. */
  lifeLod?: boolean | undefined;
  /** `puppet-rower` — the coach and launch in the crew's style, in place of the kit's; fetched when the launch first comes out. */
  coachCrew?: { load: () => Promise<{ primitives: readonly CoachPrimitive[] }>; palette: () => CrewPalette } | undefined;
}

export interface SceneLifeFrame {
  /** Scene clock, seconds. */
  time: number;
  /** The player's boat, metres along the course, and its direction of travel. */
  boatS: number;
  direction: 1 | -1;
  /** A structured workout is running (the coach launch comes out). */
  structuredWorkout: boolean;
  finished: boolean;
  /** A frozen frame wants the launch at its station, mid-call. */
  coachPosed?: boolean | undefined;
}

export interface SceneLife {
  /**
   * #1146 FR7 — given the route's composed venue-kit placements, find a club
   * at the start; if there is one, add its people and return the furniture
   * (pontoon, moored launch, boat rack) to place with the course's.
   */
  startVenueFurniture(placements: readonly VenueKitPlacement[]): Furniture[];
  /** Loads and registers every kit the life needs. */
  loadKits(
    load: (id: string) => Promise<SceneLifeModel>,
    pass: { register(input: SceneryMeshInput): void },
    isDisposed: () => boolean,
  ): void;
  /** Steps everything and hands this frame's instances to the pass. */
  update(frame: SceneLifeFrame, pass: { setInstances(id: string, instances: readonly SceneryInstance[]): void }): void;
  /** Test seam: put a bird `aheadM` in front of the boat, `lateralM` off the line. */
  placeBird(kind: 'duck' | 'swan', boatS: number, aheadM: number, lateralM: number): void;
}

const edgeOn = (
  edges: SceneLifeInput['waterEdgesForProgress'],
  progress: number,
  side: 'left' | 'right',
): number => {
  const e = edges?.(progress);
  return e ? (side === 'left' ? e.left : e.right) : 10;
};

export const createSceneLife = (input: SceneLifeInput): SceneLife => {
  const { routeCurve, totalDistanceMeters, telemetry } = input;
  const wildlife = createWildlifeScene(routeCurve, totalDistanceMeters, input.routeKey);
  telemetry.wildlife.total = wildlife.telemetry.total;
  const coachLaunch = createCoachLaunch();
  const coachLaunchMat = [mat4()];
  // #1324 — the coach: the launch's frame in metres, the coach's root in it,
  // and where the boat is, to face it.
  const launchFrame = mat4();
  const boatFrame = mat4();
  const coach: FigureRider = { root: mat4(), kind: 'coach', pose: figurePose('coach', 0) };
  const coachRiders: readonly FigureRider[] = [coach];
  const noRiders: readonly FigureRider[] = [];
  let coachPhase = 0;
  /** Set by loadKits when the coach's parts are still to fetch; called once, when the launch first comes out. */
  let loadCoachParts: (() => void) | null = null;
  let loadCrew: (() => void) | null = null;
  const scratch: CurvePoint = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const towpathForProgress = input.towpathForProgress;
  const onDrawnWater = input.onDrawnWater;
  const bankPoint: CurvePoint = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  // The ray out across the bank `dryOut` tests, kept here so a frame allocates no closure.
  const ray = { x: 0, z: 0, nx: 0, nz: 0 };
  const wetAlongRay = (o: number): boolean => onDrawnWater?.(ray.x + ray.nx * o, ray.z + ray.nz * o) ?? false;
  /** The lateral distance a figure at `from` stands at, clear of the drawn water; null where no land is near. */
  const dryOut = (progress: number, side: 'left' | 'right', from: number): number | null => {
    if (!onDrawnWater) return from;
    const p = routeCurve.sample(progress, bankPoint);
    const [ptx = 0, , ptz = -1] = p.tangent;
    const len = Math.hypot(ptx, ptz) || 1;
    // placeBoat's + lateral side (routeFrameMatrix): the right bank.
    const sign = side === 'left' ? -1 : 1;
    ray.x = p.position[0] ?? 0;
    ray.z = p.position[2] ?? 0;
    ray.nx = (-ptz / len) * sign;
    ray.nz = (ptx / len) * sign;
    return dryBankOffset(wetAlongRay, from);
  };
  const figures = createFiguresScene({
    curve: routeCurve,
    totalMetres: totalDistanceMeters,
    routeKey: input.routeKey,
    towpathAt: towpathForProgress ? (s, side) => towpathForProgress(s / totalDistanceMeters, side) : undefined,
    // Past the measured shore and clear of any water the scene draws there,
    // on the bank's relief.
    placeOnBank: (s, side, offsetMeters) => {
      const progress = Math.max(0, Math.min(1, s / totalDistanceMeters));
      const edge = edgeOn(input.waterEdgesForProgress, progress, side);
      const out = dryOut(progress, side, Math.max(offsetMeters, edge + FIGURE_SHORE_CLEARANCE_M));
      if (out === null) return null;
      return {
        d: side === 'left' ? -out : out,
        y: BANK_LIFT_METRES + bankReliefAt(input.reliefForProgress?.(progress) ?? 0, out - edge),
      };
    },
    tier: input.tier,
  });
  telemetry.figures.total = figures.telemetry.total;
  telemetry.figures.startVenue = null;
  const registered = new Set<string>();
  let coachLaunchRegistered = false;
  // `puppet-rower` — the launch, the coach and the megaphone arm, a mesh each.
  const coachCrew = input.coachCrew;
  const crewMats: Readonly<Record<CoachPart, Mat4[]>> = { launch: [mat4()], body: [mat4()], arm: [mat4()] };
  const drawCrew = (pass: { setInstances(id: string, instances: readonly SceneryInstance[]): void }, yaw: number): void => {
    // The models face -Z; the launch's frame has +X forward.
    const body = yawChild(crewMats.body[0]!, launchFrame, COACH_STATION_M[0], COACH_STATION_M[1], COACH_STATION_M[2], yaw + Math.PI / 2);
    yawChild(crewMats.launch[0]!, launchFrame, 0, 0, 0, Math.PI / 2);
    coachArmTransform(crewMats.arm[0]!, body, megaphoneRaise(coach.pose.shoulderL));
    for (const part of COACH_PARTS) pass.setInstances(coachMeshId(part), crewMats[part]);
  };
  let lastTime = -1;

  const registerDynamic = (
    pass: { register(input: SceneryMeshInput): void },
    id: string,
    m: SceneLifeModel,
    maxInstances: number,
    drawDistanceMetres?: number,
  ): void => {
    const rungs: [string, Omit<SceneLifeModel, 'lod1'>][] = [[id, m]];
    if (input.lifeLod === true && m.lod1) {
      rungs.push([lifeLodId(id), m.lod1]);
      lodded.set(id, { near: [], far: [] });
    }
    for (const [rungId, g] of rungs) {
      pass.register({
        id: rungId,
        positions: g.positions,
        normals: g.normals,
        indices: g.indices,
        colors: g.colors,
        baseColor: g.baseColor,
        maxInstances,
        // Small, and moving every frame: no shadow, drawn near only.
        castsShadow: false,
        dynamic: true,
        sway: 'none',
        ...(drawDistanceMetres !== undefined ? { drawDistanceMetres } : {}),
      });
    }
  };
  /** `life-lod` — this frame's instances, split near and far of the boat where the model has an LOD1. */
  const lodded = new Map<string, { near: Mat4[]; far: Mat4[] }>();
  const boatAt = mat4();
  const setLife = (pass: { setInstances(id: string, instances: readonly SceneryInstance[]): void }, id: string, mats: Mat4[]): void => {
    const split = lodded.get(id);
    if (!split) {
      pass.setInstances(id, mats);
      return;
    }
    splitByDistance(mats, boatAt[12] ?? 0, boatAt[14] ?? 0, LIFE_LOD1_METRES, split.near, split.far);
    pass.setInstances(id, split.near);
    pass.setInstances(lifeLodId(id), split.far);
  };

  return {
    startVenueFurniture(placements) {
      const club = startClubFor({ placements, clubs: input.rowingClubs, routeMeters: totalDistanceMeters });
      telemetry.figures.startVenue = club ? { name: club.name, side: club.side, source: club.source } : null;
      if (!club) return [];
      const stageMid = (LANDING_STAGE[0] + LANDING_STAGE[1]) / 2;
      const at = (m: number) => Math.min(1, m / totalDistanceMeters);
      const edge = edgeOn(input.waterEdgesForProgress, at(stageMid), club.side);
      figures.add(planStartVenueFigures(club.side, edge, BANK_LIFT_METRES));
      telemetry.figures.total = figures.telemetry.total;
      return [
        { id: 'a03-pontoon-floating-dock' as SceneryModelId, progress: at(stageMid), side: club.side, kind: 'furniture' },
        { id: 'a08-umpire-launch' as SceneryModelId, progress: at(stageMid + 8), side: club.side, kind: 'furniture' },
        {
          id: 'b04-boat-rack-outdoor' as SceneryModelId,
          progress: at(LANDING_STAGE[1] + 6),
          side: club.side,
          kind: 'furniture',
          lateralOffsetMeters: edge + 14,
        },
      ];
    },
    loadKits(load, pass, isDisposed) {
      // The coach launch: the a08 kit as its own dynamic mesh (the
      // course-furniture a08 instances stay static and cull-celled).
      if (coachCrew) {
        loadCrew = () => {
          coachCrew
            .load()
            .then((m) => {
              if (isDisposed()) return;
              for (const [part, mesh] of buildCoachMeshes(m.primitives, coachCrew.palette())) {
                pass.register({ id: coachMeshId(part), ...mesh, baseColor: [1, 1, 1, 1], maxInstances: 1, dynamic: true, sway: 'none' });
              }
              coachLaunchRegistered = true;
            })
            .catch(() => {
              telemetry.coachLaunch.kitFailed = true;
            });
        };
      } else void load(COACH_LAUNCH_KIT_ID)
        .then((m) => {
          if (isDisposed()) return;
          pass.register({
            id: COACH_LAUNCH_MESH_ID,
            positions: m.positions,
            normals: m.normals,
            indices: m.indices,
            colors: m.colors,
            baseColor: m.baseColor,
            maxInstances: 1,
            dynamic: true,
            sway: 'none',
          });
          coachLaunchRegistered = true;
        })
        .catch(() => {
          telemetry.coachLaunch.kitFailed = true;
        });
      for (const id of Object.values(BIRD_KIT_IDS)) {
        void load(id)
          .then((m) => {
            if (isDisposed()) return;
            registerDynamic(pass, id, m, WILDLIFE_MAX_INSTANCES, WILDLIFE_DRAW_AHEAD_M);
            registered.add(id);
          })
          .catch(() => {
            // The birds are life, not furniture: a failed kit leaves them undrawn.
            telemetry.wildlife.kitFailed += 1;
          });
      }
      const loadParts = (ids: readonly FigureKitId[]): void => {
        for (const id of ids) {
          void load(id)
            .then((m) => {
              if (isDisposed()) return;
              registerDynamic(pass, id, m, figureMeshCapacity(id), FIGURE_DRAW_AHEAD_M);
              registered.add(id);
            })
            .catch(() => {
              telemetry.figures.kitFailed += 1;
            });
        }
      };
      // The figure parts load at the start only where someone will be drawn
      // on the bank. Otherwise the coach's parts (#1324) wait until the
      // launch first comes out, so a free row fetches nothing extra and the
      // start keeps inside the host fetch cap (#1221).
      if (figures.figures.length > 0) loadParts(Object.values(FIGURE_KIT_IDS));
      else if (!coachCrew) loadCoachParts = () => loadParts(COACH_FIGURE_KIT_IDS);
    },
    update(frame, pass) {
      const dt = lastTime < 0 ? 0 : Math.max(0, frame.time - lastTime);
      lastTime = frame.time;
      // FR4 — the coach launch holds station on the stroke side.
      stepCoachLaunch(coachLaunch, frame.structuredWorkout && !frame.finished, frame.boatS, frame.direction, dt);
      if (frame.coachPosed) coachLaunch.s = frame.boatS + frame.direction * COACH_LAUNCH_HOLD_M;
      if (coachLaunch.visible && loadCrew) {
        loadCrew();
        loadCrew = null;
      }
      if (coachLaunch.visible && loadCoachParts) {
        loadCoachParts();
        loadCoachParts = null;
      }
      const heading = frame.direction === 1 ? 0 : Math.PI;
      const lift = 0.03 * Math.sin(frame.time * 1.7);
      if (coachLaunchRegistered) {
        if (coachCrew) {
          if (!coachLaunch.visible) for (const part of COACH_PARTS) pass.setInstances(coachMeshId(part), []);
        } else if (coachLaunch.visible) {
          routeFrameMatrix(coachLaunchMat[0]!, routeCurve, totalDistanceMeters, coachLaunch.s, coachLaunch.d, heading, lift, scratch);
          pass.setInstances(COACH_LAUNCH_MESH_ID, coachLaunchMat);
        } else {
          pass.setInstances(COACH_LAUNCH_MESH_ID, []);
        }
      }
      // #1324 — the coach rides in the launch: its root is composed from the
      // launch's own frame every frame (same course point, heading and bob),
      // so it can never lag the hull or slide through it.
      const ct = telemetry.coachLaunch;
      const coachAboard = coachLaunch.visible && coachLaunchRegistered;
      if (coachAboard) {
        routeFrameMatrix(launchFrame, routeCurve, totalDistanceMeters, coachLaunch.s, coachLaunch.d, heading, lift, scratch, 1);
        const yaw = coachYawToBoat(coachLaunch, frame.boatS, frame.direction);
        yawChild(coach.root, launchFrame, COACH_STATION_M[0], COACH_STATION_M[1], COACH_STATION_M[2], yaw);
        coachPhase += phaseStep('coach', dt);
        // A quarter through its cycle the megaphone is at the mouth.
        figurePose('coach', frame.coachPosed ? 0.25 : coachPhase, coach.pose);
        if (coachCrew) drawCrew(pass, yaw);
        // How far the coach faces off the boat, measured in the world (bends included).
        routeFrameMatrix(boatFrame, routeCurve, totalDistanceMeters, frame.boatS, 0, heading, 0, scratch, 1);
        const r = coach.root;
        const bx = (boatFrame[12] ?? 0) - (r[12] ?? 0);
        const bz = (boatFrame[14] ?? 0) - (r[14] ?? 0);
        const fx = r[0] ?? 0;
        const fz = r[2] ?? 0;
        const cos = (bx * fx + bz * fz) / ((Math.hypot(bx, bz) || 1) * (Math.hypot(fx, fz) || 1));
        ct.coach.facingErrorDeg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      }
      ct.coach.drawn = coachAboard;
      ct.visible = coachLaunch.visible;
      ct.s = coachLaunch.s;
      ct.lateral = coachLaunch.d;
      ct.gapM = coachLaunch.s - frame.boatS;
      // FR2 — the birds near the boat scatter from it.
      if (lodded.size > 0) routeFrameMatrix(boatAt, routeCurve, totalDistanceMeters, frame.boatS, 0, heading, 0, scratch, 1);
      for (const [id, mats] of wildlife.update(frame.boatS, frame.time, dt)) {
        if (registered.has(id)) setLife(pass, id, mats);
      }
      const wt = telemetry.wildlife;
      wt.total = wildlife.telemetry.total;
      wt.drawn = wildlife.telemetry.drawn;
      wt.scattered = wildlife.telemetry.scattered;
      wt.near = wildlife.telemetry.near.map((n) => ({ ...n }));
      // FR3 / FR7 — the people on the bank.
      for (const [id, mats] of figures.update(frame.boatS, dt, coachAboard && !coachCrew ? coachRiders : noRiders)) {
        if (registered.has(id)) setLife(pass, id, mats);
      }
      const ft = telemetry.figures;
      ft.total = figures.telemetry.total;
      ft.drawn = figures.telemetry.drawn;
      ft.parts = figures.telemetry.parts;
      ft.near = figures.telemetry.near.slice(0, 8).map((n) => ({ ...n }));
    },
    placeBird(kind, boatS, aheadM, lateralM) {
      wildlife.place(kind, boatS, aheadM, lateralM);
    },
  };
};
