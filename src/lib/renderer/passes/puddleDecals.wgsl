// Puddle ring decals at the oar extraction points (#1164, follow-up to
// #1129 FR4). Fed by `engine/puddleDecals.ts`: one `vec4<f32>` per
// particle, uploaded whole each frame.
//
//   particles[ii] = (worldX, worldZ, age, lifetime)
//
// A pair spawns at each boat's extraction instant and expands flat on
// the water, alpha ramping from near-1 at spawn down to 0 by the end of
// `lifetime`. The ring is a thin annulus — the decay is linear in age,
// so a puddle is at half-alpha halfway through its life. Constants
// marked `mirror` are checked by the engine unit tests.

struct Frame {
  view: mat4x4<f32>,
  proj: mat4x4<f32>,
  viewProj: mat4x4<f32>,
  camPos: vec3<f32>,
  _pad0: f32,
  sunDir: vec3<f32>,
  _pad1: f32,
  fog: vec4<f32>,
  time: f32,
  _pad2: vec3<f32>,
};
@group(0) @binding(0) var<uniform> frame: Frame;

@group(2) @binding(0) var<storage, read> particles: array<vec4<f32>>;

const PUDDLE_START_RADIUS: f32 = 0.2;  // mirror: PUDDLE_START_RADIUS_METRES
const PUDDLE_END_RADIUS: f32 = 0.8;    // mirror: PUDDLE_END_RADIUS_METRES
const PUDDLE_Y: f32 = 0.02;            // mirror: PUDDLE_Y - WATER_SURFACE_Y
const PUDDLE_PEAK_ALPHA: f32 = 0.55;
const FOAM_R: f32 = 0.82;
const FOAM_G: f32 = 0.86;
const FOAM_B: f32 = 0.9;
// `wake-natural` — a real puddle is the swirl the blade leaves: it smooths
// the ripples into a slightly darker patch with a faint, broken edge, not a
// crisp white ring (seen in motion, reports/gfx/motion3).
const PUDDLE_SWIRL_LUMA: f32 = 0.07;
const PUDDLE_SWIRL_ALPHA: f32 = 0.28;
const PUDDLE_RIM_ALPHA: f32 = 0.16;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) local: vec2<f32>,
  @location(1) lifeFrac: f32,
  @location(2) world: vec3<f32>,
  @location(3) seed: f32,
};

const CORNERS = array<vec2<f32>, 6>(
  vec2<f32>(-1.0, -1.0),
  vec2<f32>( 1.0, -1.0),
  vec2<f32>(-1.0,  1.0),
  vec2<f32>( 1.0, -1.0),
  vec2<f32>( 1.0,  1.0),
  vec2<f32>(-1.0,  1.0),
);

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let p = particles[ii];
  let x = p.x;
  let z = p.y;
  let age = p.z;
  let lifetime = p.w;

  let dead = lifetime <= 0.0 || age >= lifetime;
  let lifeFrac = select(age / max(lifetime, 1e-5), 1.0, dead);
  let corner = CORNERS[vi];
  let radius = select(mix(PUDDLE_START_RADIUS, PUDDLE_END_RADIUS, lifeFrac), 0.0, dead);
  let world = vec3<f32>(x + corner.x * radius, PUDDLE_Y, z + corner.y * radius);

  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(world, 1.0);
  out.local = corner;
  out.lifeFrac = lifeFrac;
  out.world = world;
  out.seed = fract(sin(x * 12.9898 + z * 78.233) * 43758.5453);
  return out;
}

fn naturalPuddle(local: vec2<f32>, lifeFrac: f32, seed: f32) -> vec4<f32> {
  let r = length(local);
  let fade = (1.0 - lifeFrac) * smoothstep(0.0, 0.08, lifeFrac);
  // The smoothed patch: full in the middle, soft to its edge.
  let fill = 1.0 - smoothstep(0.45, 1.0, r);
  let swirlA = fill * fade * PUDDLE_SWIRL_ALPHA;
  let swirl = vec3<f32>(PUDDLE_SWIRL_LUMA * 0.8, PUDDLE_SWIRL_LUMA, PUDDLE_SWIRL_LUMA);
  // The edge: a faint rim, broken round the circle where the swirl curls.
  let a = atan2(local.y, local.x);
  let broken = smoothstep(0.35, 0.8, 0.5 + 0.3 * sin(a * 3.0 + seed * 6.2832) + 0.2 * sin(a * 7.0 - seed * 11.0));
  let rim = (1.0 - smoothstep(0.0, 0.22, abs(r - 0.82))) * broken;
  let rimA = rim * fade * PUDDLE_RIM_ALPHA;
  let foam = vec3<f32>(FOAM_R, FOAM_G, FOAM_B);
  return vec4<f32>(foam * rimA + swirl * swirlA * (1.0 - rimA), rimA + swirlA * (1.0 - rimA));
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // Thin annulus near the ring's current radius. The annulus widens a
  // touch as the puddle spreads so the trailing swirl is readable.
  if (PUDDLE_NATURAL) {
    return naturalPuddle(in.local, in.lifeFrac, in.seed);
  }
  let r = length(in.local);
  let width = mix(0.28, 0.18, in.lifeFrac);
  let shape = 1.0 - smoothstep(0.0, width, abs(r - (1.0 - width * 0.5)));
  // AC: alpha fades linearly from ~1 at spawn to 0 by `lifetime`.
  let fade = 1.0 - in.lifeFrac;
  let alpha = shape * fade * PUDDLE_PEAK_ALPHA;
  let col = vec3<f32>(FOAM_R, FOAM_G, FOAM_B);
  return vec4<f32>(col * alpha, alpha);
}
