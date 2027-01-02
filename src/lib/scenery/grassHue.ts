/**
 * `grass-hue` — how green a plant may be. Leaves and grass reflect a good
 * deal of red beside their green (linear red about two thirds of it) and a
 * little blue; the tints stacked on the bank and the kit's flat greens leave
 * neither, which reads as neon. {@link naturalGreen} lifts red and blue to
 * those shares at the colour's own brightness. Straw, earth, stone and autumn
 * leaves have more red than that and pass through.
 *
 * The WGSL twin is generated from the same constants. Pure.
 */
export const GREEN_RED_SHARE = 0.68;
export const GREEN_BLUE_SHARE = 0.3;
/** Rec. 709 luminance weights. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

type Rgb = readonly [number, number, number];

const luma = (c: Rgb): number => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** `c` (linear) with no more green than a plant has, at the same luminance. */
export const naturalGreen = (c: Rgb): Rgb => {
  const lifted: Rgb = [Math.max(c[0], c[1] * GREEN_RED_SHARE), c[1], Math.max(c[2], c[1] * GREEN_BLUE_SHARE)];
  // Only a green: water, sky blue and glass keep their red as it is.
  if (c[1] <= c[2]) return c;
  const l = luma(lifted);
  const k = l > 0 ? luma(c) / l : 1;
  return [lifted[0] * k, lifted[1] * k, lifted[2] * k];
};

/** The flag's constant and `naturalGreen`, for the ground's and the kit's shaders. */
export const grassHueWgsl = (on: boolean): string => `
const GRASS_HUE: bool = ${on};
fn naturalGreen(c: vec3<f32>) -> vec3<f32> {
  if (c.g <= c.b) { return c; }
  let luma = vec3<f32>(${LUMA.join(', ')});
  let lifted = vec3<f32>(max(c.r, c.g * ${GREEN_RED_SHARE}), c.g, max(c.b, c.g * ${GREEN_BLUE_SHARE}));
  return lifted * (dot(c, luma) / max(dot(lifted, luma), 1e-5));
}
`;
