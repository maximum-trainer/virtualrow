/**
 * #438 FR5 / AC4 — a remote rower's name chip, in CSS px.
 *
 * The maintainer (12-13): drawn like the #1191 ghost labels, a chip the host floats over
 * the canvas, not an engine text pass. The chip sits above the hull,
 * full-strength within `REMOTE_LABEL_FADE_FROM_M`, fading to nothing at
 * `REMOTE_LABEL_MAX_GAP_M` (~200 m), and follows the hull's own stale fade.
 * Null when the boat is behind the camera or off the canvas, so a chip never
 * sits in the rower's forward view for a boat they cannot see.
 */
import type { Mat4 } from '../math/mat4';
import { formatPresenceGap, GUEST_NAME } from '../../domain/presenceName';

export const REMOTE_LABEL_MAX_GAP_M = 200;
export const REMOTE_LABEL_FADE_FROM_M = 120;
/** Height above the waterline the chip floats at, metres (as the ghost label). */
const LABEL_HEIGHT_M = 3.0;
const MIN_OPACITY = 0.02;

export interface RemoteRowerLabel {
  /** The rower's opaque player id: a stable key for the host. */
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** #1419 (RR-21) FR3 — "Sam W  +35 m": the name, then the gap. */
  readonly text: string;
  readonly name: string;
  /** #1419 FR3 — "+35 m" ahead, "-120 m" behind, by route position. */
  readonly gap: string;
  /** How far the boat is from the local one along the route, m (chips go nearest first). */
  readonly distanceM: number;
  /** 0..1. */
  readonly opacity: number;
  /** #1409 (RR-12) FR4 / #1419 FR5 — the boat's hull (or race) colour, the chip's border. */
  readonly colour?: string;
  /** #1425 (RR-27) FR4 — the rower pinned with "Row with": shown at any distance, first. */
  readonly pinned?: true;
}

export const remoteRowerLabel = (input: {
  playerId: string;
  displayName: string;
  world: readonly [number, number, number];
  /**
   * #1419 (RR-21) FR3 — how far the boat is ahead of the local one, m, by
   * route position and in the local boat's direction (negative: behind).
   */
  aheadMeters: number;
  /** The hull's stale-fade alpha, 0..1. */
  alpha: number;
  /** #1409 FR4 — the crew's race colour (`#RRGGBB`), if racing. */
  colour?: string;
  /** #1425 (RR-27) FR4 — pinned with "Row with": no distance limit or fade. */
  pinned?: boolean;
  viewProj: Mat4;
  width: number;
  height: number;
}): RemoteRowerLabel | null => {
  const { playerId, displayName, world, aheadMeters, alpha, viewProj: m, width, height } = input;
  const gap = Math.abs(aheadMeters);
  const pinned = input.pinned === true;
  if (!pinned && !(gap <= REMOTE_LABEL_MAX_GAP_M)) return null;
  const fade = pinned || gap <= REMOTE_LABEL_FADE_FROM_M ? 1 : 1 - (gap - REMOTE_LABEL_FADE_FROM_M) / (REMOTE_LABEL_MAX_GAP_M - REMOTE_LABEL_FADE_FROM_M);
  const opacity = Math.max(0, Math.min(1, fade)) * Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0));
  if (opacity < MIN_OPACITY) return null;
  const x = world[0];
  const y = world[1] + LABEL_HEIGHT_M;
  const z = world[2];
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (!(w > 1e-6)) return null;
  const nx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
  const ny = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
  const trimmed = displayName.trim();
  const name = trimmed.length > 0 ? trimmed : GUEST_NAME;
  const gapText = formatPresenceGap(aheadMeters);
  return {
    id: playerId,
    x: ((nx + 1) / 2) * width,
    y: ((1 - ny) / 2) * height,
    text: `${name}  ${gapText}`,
    name,
    gap: gapText,
    distanceM: gap,
    opacity,
    ...(input.colour !== undefined && /^#[0-9a-fA-F]{6}$/.test(input.colour) ? { colour: input.colour } : {}),
    ...(pinned ? { pinned: true as const } : {}),
  };
};

/** #1419 (RR-21) FR4 — at most this many chips, nearest first. */
export const REMOTE_CHIP_MAX = 6;
/** A chip's height on screen, CSS px (the `.remote-rower-label` box). */
export const REMOTE_CHIP_HEIGHT_PX = 26;
/** A chip's width estimate, CSS px: padding and border plus a 7 px average glyph (12 px type). */
export const remoteChipWidthPx = (text: string): number => 20 + 7 * text.length;

const overlaps = (a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }): boolean =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) < REMOTE_CHIP_HEIGHT_PX;

/**
 * #1419 (RR-21) FR4 — chips that never overlap: the nearest `REMOTE_CHIP_MAX`
 * boats, taken nearest first, each later chip moved up by its own height
 * until it is clear of every chip already placed. Chips are centred on `x`.
 */
export const layoutChips = <T extends { readonly x: number; readonly y: number; readonly text: string; readonly distanceM: number; readonly id: string; readonly pinned?: true }>(
  labels: readonly T[],
): T[] => {
  // #1425 (RR-27) FR4 — a pinned rower's chip always makes the six, placed first.
  const nearest = [...labels]
    .sort((a, b) => (a.pinned ? 0 : 1) - (b.pinned ? 0 : 1) || a.distanceM - b.distanceM || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, REMOTE_CHIP_MAX);
  const placed: Array<{ x: number; y: number; w: number }> = [];
  return nearest.map((label) => {
    const box = { x: label.x, y: label.y, w: remoteChipWidthPx(label.text) };
    while (placed.some((p) => overlaps(p, box))) box.y -= REMOTE_CHIP_HEIGHT_PX;
    placed.push(box);
    return box.y === label.y ? label : { ...label, y: box.y };
  });
};

/** A box on the canvas, CSS px, relative to the canvas container's top-left. */
export interface LabelExclusion {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const GAP_PX = 2;

const chipBox = (x: number, y: number, w: number): LabelExclusion => ({
  left: x - w / 2,
  right: x + w / 2,
  top: y - REMOTE_CHIP_HEIGHT_PX,
  bottom: y,
});

const intersects = (a: LabelExclusion, b: LabelExclusion): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * #1524 (UX-16) FR1 — boat labels keep out of the HUD's own boxes (the place
 * caption, the demo notice, the race standings, the minimap) and out of each
 * other. A label (centred on `x`, bottom at `y`, as the chips draw) that
 * meets a box moves just below it, or just above it when below would leave
 * the canvas; one that meets a label already placed moves down a chip's
 * height. Order is kept: earlier labels (nearest first) win their place.
 * #1582 FR2 — no chip is placed partly above the top of the view: a label
 * there moves down to the edge, and one that finds no clear place inside the
 * view is left out rather than drawn over the HUD or clipped.
 */
export const keepLabelsClear = <T extends { readonly x: number; readonly y: number; readonly text: string }>(
  labels: readonly T[],
  exclusions: readonly LabelExclusion[],
  canvasHeight: number,
): T[] => {
  const placed: LabelExclusion[] = [];
  const out: T[] = [];
  const fits = (y: number): boolean => y >= REMOTE_CHIP_HEIGHT_PX && y <= canvasHeight;
  for (const label of labels) {
    const w = remoteChipWidthPx(label.text);
    let y = Math.max(label.y, REMOTE_CHIP_HEIGHT_PX);
    let clear = false;
    // Each step clears one obstacle; a handful is enough for the HUD's few boxes.
    for (let step = 0; step < 12; step += 1) {
      const box = chipBox(label.x, y, w);
      const hud = exclusions.find((e) => intersects(e, box));
      if (hud) {
        const below = hud.bottom + REMOTE_CHIP_HEIGHT_PX + GAP_PX;
        const above = hud.top - GAP_PX;
        if (fits(below)) y = below;
        else if (fits(above)) y = above;
        else break;
        continue;
      }
      const chip = placed.find((p) => intersects(p, box));
      if (chip) {
        y = chip.bottom + REMOTE_CHIP_HEIGHT_PX;
        if (!fits(y)) break;
        continue;
      }
      clear = true;
      break;
    }
    if (!clear) continue;
    placed.push(chipBox(label.x, y, w));
    out.push(y === label.y ? label : { ...label, y });
  }
  return out;
};
