/**
 * `eave-heights` (docs/graphics-roadmap.md) — OSM gives a home's height as
 * `building:levels` × 3 m far more often than as `height`, and that is its
 * walls, not its roof: a one-storey cottage of 3 m was scaled against the
 * kit's 5.5 m cottage, roof and all, and drawn at 0.6 of its size, a row of
 * doll's houses with 1.3 m doors by the water (most of Boston's small homes);
 * a two-storey house of 6 m against the 10 m two-storey model the same. A
 * pitched home's height below its model's full height is now read as its
 * eaves: the model's walls stand that high (never past its own size), its
 * roof on top. A height at or above the model's is taken as given. Pure.
 */

/** The kit's authored wall height (m) under the roof, by size band (the large block is flat). */
export const EAVE_WALL_FOR_BAND: Readonly<Record<'small' | 'medium', number>> = { small: 3.2, medium: 10 };
/** The two-storey `-low` model's walls (m), under its 10 m. */
export const EAVE_WALL_LOW = 6.8;

/** The height (m) to scale a model of full height `authoredH` and walls `wallH` by, for a home given `height`. */
export const eaveHeight = (height: number, authoredH: number, wallH: number): number =>
  height >= authoredH ? height : Math.min(authoredH, (height * authoredH) / wallH);
