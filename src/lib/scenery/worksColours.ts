/**
 * `works-colours` (docs/graphics-roadmap.md) — every steel-clad works drew
 * the kit's one taupe (#9A8A7A), its per-building tint a few per cent either
 * way: seen side-on from the boat on Boston's course, the riverside halls
 * read as a row of the same plywood crate. Real cladding comes in a handful
 * of coil-coated colours: light and goose grey, white, blue-grey and gentian,
 * sage and moss green, oxide red, anthracite. A works now paints its walls
 * one of them by its seed, the shading and the panels' tones kept through
 * the wall's luminance (sceneryMesh.wgsl), its roof, doors and base course
 * as they were. Pure.
 */

type Rgb = readonly [number, number, number];

/** The coil-coated sheet colours, linear RGB. */
export const WORKS_SHEETS: readonly Rgb[] = [
  [0.46, 0.48, 0.48], // light grey (RAL 7035-ish)
  [0.62, 0.63, 0.6], // grey white (9002)
  [0.3, 0.32, 0.33], // goose grey (7038)
  [0.15, 0.22, 0.3], // blue-grey (5014)
  [0.08, 0.15, 0.27], // gentian blue (5010)
  [0.2, 0.28, 0.21], // sage green (6021)
  [0.07, 0.15, 0.09], // moss green (6005)
  [0.23, 0.06, 0.04], // oxide red (3009)
  [0.08, 0.09, 0.1], // anthracite (7016)
  [0.45, 0.4, 0.3], // light ivory (1015), the old taupe's warm cousin
];

/** Linear luminance of the kit's works wall (#9A8A7A), the scale the sheet colours keep. */
export const WORKS_KIT_LUMA = 0.264;

const luma = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** The sheet colour of a works of instance seed `seed` (0..1). */
export const worksSheetFor = (seed: number): Rgb => {
  const i = Math.min(WORKS_SHEETS.length - 1, Math.floor((((seed * 7.31) % 1) + 1) % 1 * WORKS_SHEETS.length));
  return WORKS_SHEETS[i]!;
};

/** A wall texel of linear colour `wall` repainted in the works' sheet. */
export const repaintWorksWall = (wall: Rgb, seed: number): Rgb => {
  const s = worksSheetFor(seed);
  const k = luma(wall) / WORKS_KIT_LUMA;
  return [s[0] * k, s[1] * k, s[2] * k];
};

const f = (v: number): string => v.toFixed(3);

/** The shader's copy. */
export const WORKS_COLOURS_WGSL = /* wgsl */ `
const WORKS_SHEETS = array<vec3<f32>, ${WORKS_SHEETS.length}>(
${WORKS_SHEETS.map((c) => `  vec3<f32>(${f(c[0])}, ${f(c[1])}, ${f(c[2])}),`).join('\n')}
);
fn worksSheet(seed: f32) -> vec3<f32> {
  let i = min(u32(fract(seed * 7.31) * ${WORKS_SHEETS.length}.0), ${WORKS_SHEETS.length - 1}u);
  return WORKS_SHEETS[i];
}
fn repaintWorksWall(wall: vec3<f32>, seed: f32) -> vec3<f32> {
  return worksSheet(seed) * (dot(wall, vec3<f32>(0.2126, 0.7152, 0.0722)) / ${f(WORKS_KIT_LUMA)});
}
`;
