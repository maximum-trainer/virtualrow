/**
 * `puppet-rower` — the coach in the crew's style: the same carved figure or
 * person, standing at the helm of a launch in the club's colours
 * (`scripts/build_coach.py`, one GLB per build).
 *
 * The GLB's many nodes become three meshes, one per thing that moves: the
 * launch, the coach, and the arm that brings the megaphone up. Colours and
 * surface codes are laid down when it loads, as the crew's are. Pure.
 */
import { mat4, mat4FromRotationX, mat4FromRotationY, mat4Multiply, type Mat4 } from '../math/mat4';
import { BODY_PALETTE, DEFAULT_LOOK, HAIR_PALETTE, SKIN_PALETTE, type FigureId } from '../../scene/rowerAppearance';
import { boatHexToRgba, classifyPaintSlot, hexToRgba, isCrewNodeVisible, paintFor, type CrewPalette, type PaintSlot } from './crewPalette';
import { UV_CLOTH, UV_GLOSS, UV_WOOD, glossUvs, grainUvs, scullPartUvs } from './scullSurfaceUvs';
import { mergeNodeGeometry, type NodeGeometry, type NodePart } from './scullNodeMerge';
import { COACH_MEGAPHONE_RAISED_RAD, COACH_MEGAPHONE_REST_RAD } from '../../scenery/figurePose';

export type CoachPart = 'launch' | 'body' | 'arm';
export const COACH_PARTS: readonly CoachPart[] = ['launch', 'body', 'arm'];
export const coachMeshId = (part: CoachPart): string => `coach-crew:${part}`;

/** The coach's raised shoulder, metres, from between the feet: `RightShoulder` of `build_coach.py`, as shipped. */
export const COACH_SHOULDER_M: readonly [number, number, number] = [-0.17, 1.383, 0];
/** How far the arm drops, and swings out from the chest, between two calls (radians). */
const ARM_DROP_RAD = 0.8;
const ARM_OUT_RAD = 0.35;

export const coachPartOf = (nodeName: string): CoachPart =>
  nodeName.startsWith('Launch_') ? 'launch' : /^(Right(Arm|Hand)|Megaphone_)/.test(nodeName) ? 'arm' : 'body';

/** The coach's own gear, and what the blades' colour marks: the hat's belt, megaphone, life jacket, stripe and pennant. */
export const coachSlotOf = (nodeName: string): PaintSlot | undefined => {
  if (nodeName.endsWith('_Trim')) return 'trim';
  if (nodeName.endsWith('_Accent')) return 'oarBlade';
  if (nodeName.startsWith('Hat_Boonie')) return 'hat';
  if (nodeName.endsWith('_Deck')) return 'deck';
  return /^(Launch|Megaphone|Jacket)_/.test(nodeName) ? undefined : classifyPaintSlot(nodeName);
};

/** The coach's wood or skin, by palette id: the first, or the second where the rower has the first. */
const COACH_WOOD = ['walnut', 'cherry'] as const;
const COACH_SKIN = ['tan', 'light'] as const;
const coachFigure = (rower: CrewPalette): Pick<CrewPalette, 'body' | 'joints'> => {
  const tones = rower.look === 'human'
    ? COACH_SKIN.flatMap((id) => SKIN_PALETTE.filter((o) => o.id === id).map((o) => ({ body: boatHexToRgba(o.hex) })))
    : COACH_WOOD.flatMap((id) => BODY_PALETTE.filter((o) => o.id === id).map((o) => ({ body: boatHexToRgba(o.hex), joints: boatHexToRgba(o.joints) })));
  return tones.find(({ body }) => body.some((c, k) => c !== rower.body?.[k])) ?? {};
};
const COACH_HAIR = HAIR_PALETTE.find((o) => o.id === 'grey')?.hex ?? '#B8B8B4';

type Rgba = readonly [number, number, number, number];
const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const asSrgb = (c: Rgba): Rgba => [linearToSrgb(c[0]), linearToSrgb(c[1]), linearToSrgb(c[2]), c[3]];
/** Two cloths that read as one colour across the water (sRGB). */
export const alike = (a: Rgba, b: Rgba): boolean => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.2;

const WHITE = hexToRgba('#F2F2F0');
const CHARCOAL = hexToRgba('#2E3135');

/**
 * The coach's jacket (sRGB): the rower's kit turned over, so their trousers'
 * colour. A one-colour kit has nothing to turn, so its trim, then white or
 * charcoal: never the rower's shirt.
 */
const coachJacket = (rower: CrewPalette): Rgba =>
  [rower.shorts, ...(rower.trim ? [asSrgb(rower.trim)] : []), WHITE, CHARCOAL].find((c) => !alike(c, rower.top)) ?? rower.shorts;

/** A white hat, so its belt shows the blades' colour; charcoal under blades that are white themselves. */
const coachHat = (rower: CrewPalette): Rgba => (rower.oarBlade && alike(asSrgb(rower.oarBlade), WHITE) ? CHARCOAL : WHITE);

/** The coach's colours, from the rower's: the kit turned over, the same deck and blades; grey hair and a boonie. */
export const coachPalette = (rower: CrewPalette, figure: FigureId): CrewPalette => ({
  ...rower,
  ...coachFigure(rower),
  top: coachJacket(rower),
  shorts: rower.top,
  // Collar and chest band in the rower's shirt colour: one club.
  trim: paintFor(rower, 'top') ?? rower.top,
  shoes: hexToRgba('#2A2A28'),
  hair: hexToRgba(COACH_HAIR),
  // The styles each build's GLB carries.
  hairstyle: figure === 'female' ? 'long' : 'short',
  hat: coachHat(rower),
  // The boonie is the coach's alone, so none of the rowers' hats.
  hatStyle: 'none',
  sleeves: 'long',
  legs: 'trousers',
});

export interface CoachPrimitive extends NodePart {
  readonly nodeName?: string | undefined;
  readonly nodeWorldMatrix?: ArrayLike<number> | undefined;
}

export type CoachMesh = NodeGeometry & { uvs: Float32Array };

const surfaceUvs = (nodeName: string, positions: Float32Array, nodeWorld: ArrayLike<number>, look: CrewPalette['look']): Float32Array => {
  if (nodeName.endsWith('_Deck')) return grainUvs(positions, nodeWorld, UV_WOOD);
  if (nodeName.startsWith('Jacket_Life')) return grainUvs(positions, nodeWorld, UV_CLOTH);
  if (/^(Launch_(Hull|Stripe|Name|Console|Engine|Screen)|Megaphone_)/.test(nodeName)) return glossUvs(positions.length / 3, UV_GLOSS);
  return scullPartUvs({ positions, nodeWorld, nodeName, look: look ?? DEFAULT_LOOK }) ?? new Float32Array(positions.length);
};

/** A vector through a node's matrix; `w` 0 turns a direction, 1 moves a point. */
const through = (m: ArrayLike<number>, v: Float32Array, w: 0 | 1): Float32Array => {
  const out = new Float32Array(v.length);
  for (let i = 0; i + 2 < v.length; i += 3) {
    const [x, y, z] = [v[i]!, v[i + 1]!, v[i + 2]!];
    const p = [0, 1, 2].map((k) => m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]! * w);
    const length = w === 1 ? 1 : Math.hypot(p[0]!, p[1]!, p[2]!) || 1;
    for (let k = 0; k < 3; k += 1) out[i + k] = p[k]! / length;
  }
  return out;
};

/** The GLB's nodes, painted and joined into the three meshes that move. */
export const buildCoachMeshes = (primitives: readonly CoachPrimitive[], palette: CrewPalette): ReadonlyMap<CoachPart, CoachMesh> => {
  const parts = new Map<CoachPart, { nodes: NodePart[]; uvs: Float32Array[] }>();
  for (const prim of primitives) {
    const { nodeName, nodeWorldMatrix: world } = prim;
    if (!nodeName || !world || !isCrewNodeVisible(nodeName, palette)) continue;
    const slot = coachSlotOf(nodeName);
    const part = coachPartOf(nodeName);
    const list = parts.get(part) ?? { nodes: [], uvs: [] };
    parts.set(part, list);
    list.nodes.push({
      positions: through(world, prim.positions, 1),
      normals: through(world, prim.normals, 0),
      indices: prim.indices,
      baseColor: (slot && paintFor(palette, slot)) ?? prim.baseColor,
    });
    list.uvs.push(surfaceUvs(nodeName, prim.positions, world, palette.look));
  }
  const out = new Map<CoachPart, CoachMesh>();
  for (const [part, { nodes, uvs }] of parts) {
    const merged = mergeNodeGeometry(nodes);
    const joined = new Float32Array(merged.positions.length);
    let at = 0;
    for (const uv of uvs) {
      joined.set(uv, at);
      at += uv.length;
    }
    out.set(part, { ...merged, uvs: joined });
  }
  return out;
};

const [turnX, turnY, turn] = [mat4(), mat4(), mat4()];

/** The arm's matrix in the coach's: `raise` 1 has the megaphone at the mouth, 0 has it lowered. */
export const coachArmTransform = (out: Mat4, body: Mat4, raise: number): Mat4 => {
  const down = 1 - Math.max(0, Math.min(1, raise));
  mat4Multiply(turn, mat4FromRotationY(turnY, ARM_OUT_RAD * down), mat4FromRotationX(turnX, -ARM_DROP_RAD * down));
  // About the shoulder, not the feet.
  const [x, y, z] = COACH_SHOULDER_M;
  for (let k = 0; k < 3; k += 1) turn[12 + k] = COACH_SHOULDER_M[k]! - (turn[k]! * x + turn[4 + k]! * y + turn[8 + k]! * z);
  return mat4Multiply(out, body, turn);
};

/** How far up the megaphone is, 0..1, from the pose's shoulder angle. */
export const megaphoneRaise = (shoulderRad: number): number =>
  (shoulderRad - COACH_MEGAPHONE_REST_RAD) / (COACH_MEGAPHONE_RAISED_RAD - COACH_MEGAPHONE_REST_RAD);
