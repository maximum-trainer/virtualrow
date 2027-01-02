/**
 * `boat-lod` — the models a crew's boat is drawn from: the near one the player
 * rows, lighter ones for boats further off, and one that only casts shadows.
 * Which file each is, how they load, and how a posed boat casts from the last.
 */
import { mat4, type Mat4 } from '../math/mat4';
import type { BoatRungs } from '../plan/boatLod';
import { scullPrimitiveTransform, type ScullPose } from '../plan/scullInstances';
import type { BoatScullPrimitive } from './scullPosing';

export interface CrewModels extends BoatRungs<BoatScullPrimitive> {
  readonly near: BoatScullPrimitive[];
  readonly mid: BoatScullPrimitive[];
  readonly far: BoatScullPrimitive[];
  readonly shadow: BoatScullPrimitive[];
}
export type CrewModel = keyof CrewModels;
/** The player's crew, and the other crew of a mixed field. */
export interface Crews {
  readonly own: CrewModels;
  readonly alt: CrewModels;
}

const noModels = (): CrewModels => ({ near: [], mid: [], far: [], shadow: [] });
export const createCrews = (): Crews => ({ own: noModels(), alt: noModels() });

const SUFFIX: Readonly<Record<Exclude<CrewModel, 'near'>, string>> = { mid: '.lod1.glb', far: '-far.glb', shadow: '-shadow.glb' };

/**
 * The file of a crew's `model`, given its near one, or null where there is
 * none: the first crews have no lighter models, and below high the near model
 * is the light one already. Pure.
 */
export const crewModelFile = (nearGlb: string, model: CrewModel): string | null => {
  if (model === 'near') return nearGlb;
  const name = /^(scull-puppet-\w+?)(\.lod1)?\.glb$/.exec(nearGlb);
  if (!name || (model === 'mid' && name[2] !== undefined)) return null;
  return `${name[1]}${SUFFIX[model]}`;
};

const MODELS: readonly CrewModel[] = ['near', 'mid', 'far', 'shadow'];
/** The models a crew loads: the near one alone without `boat-lod`. */
export const crewModelsFor = (boatLod: boolean): readonly CrewModel[] => (boatLod ? MODELS : ['near']);

export interface ShadowCasters {
  /** A new frame: nobody casts yet. */
  begin(): void;
  /** One boat's shadow, as it is posed now. */
  cast(pose: ScullPose): void;
}

/** Casts boats from a crew's shadow model, in matrices kept from frame to frame. */
export const createShadowCasters = (parts: readonly BoatScullPrimitive[]): ShadowCasters => {
  const placed: Mat4[][] = parts.map(() => []);
  let boats = 0;
  return {
    begin() {
      boats = 0;
      for (const part of parts) part.instances.length = 0;
    },
    cast(pose) {
      parts.forEach((part, k) => {
        const own = placed[k] ?? [];
        const at = own[boats] ?? (own[boats] = mat4());
        part.instances.push(scullPrimitiveTransform(at, part, pose));
      });
      boats += 1;
    },
  };
};
