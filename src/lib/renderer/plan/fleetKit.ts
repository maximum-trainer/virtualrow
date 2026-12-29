/**
 * #713 D5a / #577 FR2, FR3 — what each fleet member wears, and when it rows.
 *
 * Kit: a member's top, shorts, shoes, hair, hairstyle and hat come from its
 * seed, drawn from the same palettes the player's picker offers
 * (`rowerAppearance.ts`), so a member reads as another club's rower rather
 * than a copy of the player. No member wears the player's top colour.
 *
 * Phase: member `i` rows `frac(i × φ)` of a stroke ahead of the player,
 * φ the golden ratio. A plain `i / N` spacing puts every other boat in a
 * line on the same beat, which reads as a stripe; golden-ratio steps never
 * repeat, so no two neighbours share a phase.
 */
import {
  DEFAULT_LOOK,
  HAIR_PALETTE,
  HAIRSTYLE_OPTIONS,
  HAT_OPTIONS,
  HAT_PALETTE,
  SHOES_PALETTE,
  TOP_PALETTE,
  OAR_BLADE_PALETTE,
  BODY_PALETTE,
  SKIN_PALETTE,
  TRIM_PALETTE,
  type HairstyleId,
  type HatId,
  type RowerLook,
} from '../../scene/rowerAppearance';
import { DEFAULT_ROWER_APPEARANCE, DEFAULT_SCULL_APPEARANCE, type RowerAppearancePreference } from '../../adapters/rowerAppearanceService';
import { BLADE_PATTERNS } from '../../domain/bladePattern';
import { hexToRgba, paletteFromPreference, type CrewPalette } from './crewPalette';

/** The golden ratio, φ. */
export const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2;

/** The share of a stroke (0..1) member `index` rows ahead of the player. */
export const fleetStrokeOffsetFor = (index: number): number => {
  const x = index * GOLDEN_RATIO;
  return x - Math.floor(x);
};

/**
 * #577 FR3 — boat `boatId`'s stroke angle (radians, 0..2π) at `nowSeconds`
 * rowing `ratePerMinute` strokes a minute: the shared phase plus
 * `(boatId × φ) mod 2π`.
 */
export const oarAngleFor = (boatId: number, nowSeconds: number, ratePerMinute: number): number => {
  const cycles = (ratePerMinute / 60) * nowSeconds + fleetStrokeOffsetFor(boatId);
  return 2 * Math.PI * (cycles - Math.floor(cycles));
};

/** A stable 0..1 from a seed and a salt (the fleet's PRNG, one draw a slot). */
const draw = (seed: number, salt: number): number => {
  let x = ((seed ^ salt) >>> 0) || 0x9e3779b9;
  x ^= x << 13;
  x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5;
  x >>>= 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
};

const pick = <T>(options: readonly T[], seed: number, salt: number): T =>
  options[Math.min(options.length - 1, Math.floor(draw(seed, salt) * options.length))]!;

/** Colours closer than this (linear rgb, Euclidean) count as the same. */
const SAME_COLOUR = 0.05;

const sameColour = (a: readonly number[], b: readonly number[]): boolean =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) < SAME_COLOUR;

/** Hats are the exception, not the rule: about one member in three wears one. */
const HAT_SHARE = 1 / 3;

/**
 * The kit member `seed` wears, as a picker preference. `playerTop` is the
 * player's unisuit top colour; the member's top steps past it.
 */
export const fleetKitPreference = (
  seed: number,
  playerTop?: readonly [number, number, number, number],
  look: RowerLook = DEFAULT_LOOK,
): RowerAppearancePreference => {
  const start = Math.floor(draw(seed, 0x1f123bb5) * TOP_PALETTE.length);
  let top = TOP_PALETTE[start];
  for (let k = 0; k < TOP_PALETTE.length; k += 1) {
    top = TOP_PALETTE[(start + k) % TOP_PALETTE.length];
    if (!playerTop || !sameColour(hexToRgba(top!.hex), playerTop)) break;
  }
  // A club rows in one-piece kit most of the time; a few wear other shorts.
  const shorts = draw(seed, 0x5bd1e995) < 0.75 ? top : pick(TOP_PALETTE, seed, 0x27d4eb2f);
  const hat: HatId = draw(seed, 0x165667b1) < HAT_SHARE
    ? pick(HAT_OPTIONS.filter((o) => o.id !== 'none'), seed, 0xd3a2646c).id
    : 'none';
  return {
    top: top!.id,
    shorts: shorts!.id,
    shoes: pick(SHOES_PALETTE, seed, 0xfd7046c5).id,
    hair: pick(HAIR_PALETTE, seed, 0xb55a4f09).id,
    hairstyle: pick(HAIRSTYLE_OPTIONS, seed, 0x85ebca6b).id as HairstyleId,
    hat,
    hatColor: pick(HAT_PALETTE, seed, 0xc2b2ae35).id,
    // The fleet's riggers and oars stay as authored; its hull takes the
    // member's FLEET_HULL_PALETTE colour per instance (#713 D3a).
    ...DEFAULT_SCULL_APPEARANCE,
    // #1142 FR3 — each club its own blades: a seeded base, pattern and accent.
    oarBlade: pick(OAR_BLADE_PALETTE, seed, 0x9e3779b9).id,
    bladePattern: pick(BLADE_PATTERNS, seed, 0x7f4a7c15),
    bladeAccent: pick(OAR_BLADE_PALETTE, seed, 0x94d049bb).id,
    body: pick(BODY_PALETTE, seed, 0x2545f491).id,
    trim: pick(TRIM_PALETTE.filter((o) => o.id !== top!.id), seed, 0x6c62272e).id,
    skin: pick(SKIN_PALETTE, seed, 0x2545f491).id,
    // A boat is drawn with a build the player's scene has loaded, whatever this says; its look is the player's.
    figure: 'neutral',
    look,
    sleeves: 'short',
    legs: 'shorts',
    deck: DEFAULT_ROWER_APPEARANCE.deck,
    bladeMatch: 'own',
  };
};

/** The engine palette for member `seed`'s kit. */
export const fleetKitFor = (seed: number, playerTop?: readonly [number, number, number, number], look?: RowerLook): CrewPalette =>
  paletteFromPreference(fleetKitPreference(seed, playerTop, look));

type OwnFigure = Pick<CrewPalette, 'body' | 'joints' | 'trim' | 'look'>;
const figures = new Map<string, OwnFigure>();

/**
 * `puppet-rower` — the wood or skin, and the trim, of a live rower in the
 * player's look. Their presence frame carries their clothes and boat but not
 * these, so they come from who they are and stay the same all session.
 */
export const figureFor = (seed: number, look: RowerLook = DEFAULT_LOOK): OwnFigure => {
  const key = `${look}:${seed}`;
  let figure = figures.get(key);
  if (!figure) {
    const { body, joints, trim } = fleetKitFor(seed, undefined, look);
    figure = { look, ...(body ? { body } : {}), ...(joints ? { joints } : {}), ...(trim ? { trim } : {}) };
    figures.set(key, figure);
  }
  return figure;
};
