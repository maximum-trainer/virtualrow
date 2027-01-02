/**
 * `roof-eaves` (docs/graphics-roadmap.md) — the edge of a pitched roof.
 *
 * The kit's roofs are sheets with no thickness: a slope runs to its lower
 * edge in one colour, and from the water a roof read as a paper cut-out on
 * its walls (old computer graphics, Turin 2027-01-01). A real eave shows a
 * gutter, dark against the sky or the wall, and above it the last course of
 * tiles or the fascia, darker than the field of the roof. The decoder marks
 * each slope with its height above its eave line (`markRoofEaves`);
 * `roofEave` gives the albedo factor at `h` metres up the slope (vertical)
 * with `fp` metres a pixel, box-filtered so the band keeps its mean when a
 * pixel is wider than it. Pure; the WGSL below is the same.
 */

export const ROOF_EAVES = {
  /** The gutter's height (m) and how much it darkens. */
  gutterM: 0.1,
  gutterDark: 0.6,
  /** The edge course / fascia above it (m) and its darkening. */
  edgeM: 0.14,
  edgeDark: 0.22,
} as const;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** The share of the pixel [h - fp/2, h + fp/2] inside [lo, hi]. */
const cover = (h: number, lo: number, hi: number, fp: number): number => {
  const w = Math.max(fp, 1e-4);
  return clamp((Math.min(hi, h + w / 2) - Math.max(lo, h - w / 2)) / w, 0, 1);
};

export const roofEave = (h: number, fp: number): number => {
  const g = cover(h, 0, ROOF_EAVES.gutterM, fp);
  const e = cover(h, ROOF_EAVES.gutterM, ROOF_EAVES.gutterM + ROOF_EAVES.edgeM, fp);
  return 1 - ROOF_EAVES.gutterDark * g - ROOF_EAVES.edgeDark * e;
};

const f = (x: number): string => x.toFixed(4);

export const ROOF_EAVES_WGSL = /* wgsl */ `
// \`roof-eaves\` — see \`scenery/roofEaves.ts\`.
fn reCover(h: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  let w = max(fp, 0.0001);
  return clamp((min(hi, h + w * 0.5) - max(lo, h - w * 0.5)) / w, 0.0, 1.0);
}
fn roofEave(h: f32, fp: f32) -> f32 {
  let g = reCover(h, 0.0, ${f(ROOF_EAVES.gutterM)}, fp);
  let e = reCover(h, ${f(ROOF_EAVES.gutterM)}, ${f(ROOF_EAVES.gutterM + ROOF_EAVES.edgeM)}, fp);
  return 1.0 - ${f(ROOF_EAVES.gutterDark)} * g - ${f(ROOF_EAVES.edgeDark)} * e;
}
`;
