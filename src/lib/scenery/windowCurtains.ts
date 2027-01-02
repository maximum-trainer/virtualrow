/**
 * `window-curtains` (docs/graphics-roadmap.md) — what hangs at each pane.
 *
 * A long block's panes all read the same pale blue from across the water:
 * at a distance a pane is mostly the sky it reflects, and the few rooms with
 * curtains still reflected as strongly as bare glass. Real windows are
 * dressed one by one: some bare, some with curtains to the sides, net
 * curtains across the whole pane, a blind part-way down, curtains drawn.
 * Here each pane's hash `h` (0..1) picks one and a second hash `g` its cloth
 * and sizes; cloth covers the room and cuts the reflection, so the panes
 * read apart even where a pane is a few pixels. Pure; `WINDOW_CURTAINS_WGSL`
 * is the same function.
 */

/** Cumulative shares: bare, side curtains, nets, blind, then drawn. */
export const DRESSING_SHARES = [0.36, 0.62, 0.78, 0.92] as const;
export type Dressing = 'bare' | 'sides' | 'nets' | 'blind' | 'drawn';

/** How much of the reflection survives where cloth fully covers the pane. */
export const CLOTH_REFLECT = 0.3;
/** How far net curtains cover the room (they are sheer). */
export const NET_COVER = 0.72;
export const NET_WHITE: readonly [number, number, number] = [0.74, 0.73, 0.69];
export const BLIND_TINT: readonly [number, number, number] = [0.62, 0.58, 0.5];
/** Curtain cloths: oatmeal, claret, navy, olive, grey, rust. */
export const CLOTHS: readonly (readonly [number, number, number])[] = [
  [0.62, 0.57, 0.48],
  [0.34, 0.08, 0.07],
  [0.08, 0.1, 0.22],
  [0.3, 0.3, 0.16],
  [0.4, 0.4, 0.42],
  [0.5, 0.24, 0.12],
];

const fract = (x: number): number => x - Math.floor(x);

export const dressingOf = (h: number): Dressing =>
  h < DRESSING_SHARES[0] ? 'bare' : h < DRESSING_SHARES[1] ? 'sides' : h < DRESSING_SHARES[2] ? 'nets' : h < DRESSING_SHARES[3] ? 'blind' : 'drawn';

export const clothOf = (g: number): readonly [number, number, number] => CLOTHS[Math.min(CLOTHS.length - 1, Math.floor(fract(g * 2.9) * CLOTHS.length))]!;

/**
 * The dressing at pane point (`x`, `y`) of a `W` by `H` pane (m, y up):
 * `[r, g, b, cover]`, cover 0 where the room shows bare.
 */
export const windowDressing = (x: number, y: number, W: number, H: number, h: number, g: number): [number, number, number, number] => {
  const d = dressingOf(h);
  const c = clothOf(g);
  if (d === 'sides') {
    const cw = W * (0.16 + 0.16 * fract(g * 9.1));
    return x < cw || x > W - cw ? [c[0], c[1], c[2], 1] : [0, 0, 0, 0];
  }
  if (d === 'nets') return [NET_WHITE[0], NET_WHITE[1], NET_WHITE[2], NET_COVER];
  if (d === 'blind') return y > H * (1 - (0.25 + 0.65 * fract(g * 13.7))) ? [BLIND_TINT[0], BLIND_TINT[1], BLIND_TINT[2], 1] : [0, 0, 0, 0];
  if (d === 'drawn') return [c[0], c[1], c[2], 1];
  return [0, 0, 0, 0];
};

/** The share of the reflection kept under `cover`. */
export const dressedReflect = (cover: number): number => 1 - cover * (1 - CLOTH_REFLECT);

const v3 = (c: readonly number[]): string => `vec3<f32>(${c.map((n) => n.toFixed(3)).join(', ')})`;

export const WINDOW_CURTAINS_WGSL = /* wgsl */ `
fn windowDressing(x: f32, y: f32, W: f32, H: f32, h: f32, g: f32) -> vec4<f32> {
  let ci = min(${CLOTHS.length - 1}u, u32(floor(fract(g * 2.9) * ${CLOTHS.length.toFixed(1)})));
  var c = ${v3(CLOTHS[0]!)};
${CLOTHS.slice(1)
  .map((cl, i) => `  if (ci == ${i + 1}u) { c = ${v3(cl)}; }`)
  .join('\n')}
  if (h < ${DRESSING_SHARES[0]}) { return vec4<f32>(0.0); }
  if (h < ${DRESSING_SHARES[1]}) {
    let cw = W * (0.16 + 0.16 * fract(g * 9.1));
    if (x < cw || x > W - cw) { return vec4<f32>(c, 1.0); }
    return vec4<f32>(0.0);
  }
  if (h < ${DRESSING_SHARES[2]}) { return vec4<f32>(${v3(NET_WHITE)}, ${NET_COVER}); }
  if (h < ${DRESSING_SHARES[3]}) {
    if (y > H * (1.0 - (0.25 + 0.65 * fract(g * 13.7)))) { return vec4<f32>(${v3(BLIND_TINT)}, 1.0); }
    return vec4<f32>(0.0);
  }
  return vec4<f32>(c, 1.0);
}
const CLOTH_REFLECT: f32 = ${CLOTH_REFLECT};
`;
