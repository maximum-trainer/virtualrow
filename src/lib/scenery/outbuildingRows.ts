/**
 * `outbuilding-rows` (docs/graphics-roadmap.md) — a boathouse, garage or shed
 * stood as one model stretched to its footprint. On a rowing river the
 * clubs' boathouses run 40 to 60 m along the bank, and the kit's 16 m
 * boathouse drawn three times its length kept its three bays and read as a
 * barrack (Turin, 2027-01-01). Past half again its length it stands as a
 * row of the same model, bay by bay, as the clubs build them. Pure.
 */

/** How far one copy may be stretched along its length, against its height scale. */
export const OUTBUILDING_ROW_STRETCH = 1.6;
/** The most copies in a row. */
export const OUTBUILDING_ROW_MAX = 4;

/** Copies along a footprint whose one model would be stretched `relStretch` times. */
export const outbuildingRowCount = (relStretch: number): number =>
  relStretch <= OUTBUILDING_ROW_STRETCH ? 1 : Math.min(OUTBUILDING_ROW_MAX, Math.ceil(relStretch / OUTBUILDING_ROW_STRETCH));
