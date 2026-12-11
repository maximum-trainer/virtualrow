// #1142 FR3 — club blade colours: a base colour, a pattern and an accent.
//
// Blade colours are rowing's identity, so the pattern is part of a rower's
// look and travels with them to other rowers' screens (presence). Pure and
// framework-free: the engine draws the same rule in WGSL (`BLADE_PATTERN_WGSL`
// below), and `bladeAccentShare` is the CPU mirror a test holds both to.
//
// Blade coordinates: `u` runs along the blade from the throat (0) to the tip
// (1), `v` across it from the lower edge (0) to the upper (1) while squared.

export const BLADE_PATTERNS = ['plain', 'tipBand', 'stripe', 'chevron', 'quartered'] as const;
export type BladePatternId = (typeof BLADE_PATTERNS)[number];

export const BLADE_PATTERN_LABELS: Record<BladePatternId, string> = {
  plain: 'Plain',
  tipBand: 'Tip band',
  stripe: 'Stripe',
  chevron: 'Chevron',
  quartered: 'Quartered',
};

export const isBladePattern = (value: unknown): value is BladePatternId =>
  typeof value === 'string' && (BLADE_PATTERNS as readonly string[]).includes(value);

/**
 * The code the instance record carries (`paint.x`). 0 means "no paint":
 * the blade keeps its vertex colour, as every non-scull mesh does.
 */
export const bladePatternCode = (pattern: BladePatternId): number => BLADE_PATTERNS.indexOf(pattern) + 1;

/** The tip band starts this far along the blade. */
export const TIP_BAND_FROM = 0.72;
/** Half the stripe's width, across the blade. */
export const STRIPE_HALF_WIDTH = 0.14;
/** The chevron is the band where `u + CHEVRON_SLOPE·|v−½|` falls in [lo, hi). */
export const CHEVRON_SLOPE = 0.9;
export const CHEVRON_LO = 0.5;
export const CHEVRON_HI = 0.76;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Whether the point (u, v) of a blade wears the accent colour (true) or the
 * base colour (false). Out-of-range coordinates are clamped.
 */
export const bladeAccentAt = (pattern: BladePatternId, uIn: number, vIn: number): boolean => {
  const u = clamp01(uIn);
  const v = clamp01(vIn);
  switch (pattern) {
    case 'plain':
      return false;
    case 'tipBand':
      return u >= TIP_BAND_FROM;
    case 'stripe':
      return Math.abs(v - 0.5) < STRIPE_HALF_WIDTH;
    case 'chevron': {
      const c = u + CHEVRON_SLOPE * Math.abs(v - 0.5);
      return c >= CHEVRON_LO && c < CHEVRON_HI;
    }
    case 'quartered':
      return u >= 0.5 !== v >= 0.5;
  }
};

/** The accent's share of the blade face, sampled on an n × n grid. */
export const bladeAccentShare = (pattern: BladePatternId, n = 64): number => {
  let accent = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      if (bladeAccentAt(pattern, (i + 0.5) / n, (j + 0.5) / n)) accent += 1;
    }
  }
  return accent / (n * n);
};

/**
 * An sRGB colour (channels 0..1) as one integer below 2^24, exact in an
 * f32, so it rides in a float instance slot without a bitcast.
 */
export const packSrgb = (rgb: readonly [number, number, number]): number => {
  const byte = (c: number): number => Math.round(clamp01(c) * 255);
  return byte(rgb[0]) * 65536 + byte(rgb[1]) * 256 + byte(rgb[2]);
};

export const unpackSrgb = (packed: number): [number, number, number] => {
  const p = Math.max(0, Math.min(0xffffff, Math.round(packed)));
  return [Math.floor(p / 65536) / 255, (Math.floor(p / 256) % 256) / 255, (p % 256) / 255];
};

/** `#RRGGBB` to sRGB channels in 0..1; anything else is white. */
export const hexToSrgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m || m[1] === undefined) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [Math.floor(n / 65536) / 255, (Math.floor(n / 256) % 256) / 255, (n % 256) / 255];
};

/**
 * WGSL twin of `bladeAccentAt` (codes from `bladePatternCode`) plus the
 * colour unpack. Prepended to the scenery-mesh shader.
 */
export const BLADE_PATTERN_WGSL = /* wgsl */ `
fn bladeAccentAt(code: u32, uvIn: vec2<f32>) -> bool {
  let u = clamp(uvIn.x, 0.0, 1.0);
  let v = clamp(uvIn.y, 0.0, 1.0);
  switch code {
    case 2u: { return u >= ${TIP_BAND_FROM}; }
    case 3u: { return abs(v - 0.5) < ${STRIPE_HALF_WIDTH}; }
    case 4u: {
      let c = u + ${CHEVRON_SLOPE} * abs(v - 0.5);
      return c >= ${CHEVRON_LO} && c < ${CHEVRON_HI};
    }
    case 5u: { return (u >= 0.5) != (v >= 0.5); }
    default: { return false; }
  }
}

fn unpackSrgbLinear(packed: f32) -> vec3<f32> {
  let p = u32(max(packed, 0.0) + 0.5);
  let s = vec3<f32>(f32((p >> 16u) & 255u), f32((p >> 8u) & 255u), f32(p & 255u)) / 255.0;
  return select(pow((s + 0.055) / 1.055, vec3<f32>(2.4)), s / 12.92, s <= vec3<f32>(0.04045));
}
`;
