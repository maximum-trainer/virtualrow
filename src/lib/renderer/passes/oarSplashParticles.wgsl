// Oar-blade splash particles (#571, reworked by #722 VP-04). Burst-fed
// by `engine/oarSplashParticles.ts` at the catch and finish of each
// stroke; the storage buffer is uploaded whole each frame.
//
// Three kinds share the pool:
//   - drops: small camera-facing specks thrown in a low ballistic arc,
//     hidden the moment they fall back to the water (FR4);
//   - rings: one flat annulus per blade spreading on the water (FR4);
//   - drips: beads falling off the spoon on the recovery (#1165), drawn
//     as short vertical streaks with a fuller core than a splash drop.
// Both fade out near the camera (FR5) and use the pre-exposed foam colour
// (FR6). Constants marked `mirror` are checked by the engine unit tests.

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

// Each particle is stored as three vec4<f32>:
//   particles[ii*3]     = (x, y, z, age)
//   particles[ii*3 + 1] = (lifetime, size, vx, vz)
//   particles[ii*3 + 2] = (kind, seed, launch speed (0: INITIAL_UP), _)
@group(2) @binding(0) var<storage, read> particles: array<vec4<f32>>;

const INITIAL_UP: f32 = 1.4;          // mirror: OAR_SPLASH_DROP_INITIAL_UP_MPS
const GRAVITY: f32 = -9.8;            // m/s² (world +Y is up)
const RING_START_RADIUS: f32 = 0.08;  // mirror: OAR_SPLASH_RING_START_RADIUS_METRES
const RING_END_RADIUS: f32 = 0.3;     // mirror: OAR_SPLASH_RING_END_RADIUS_METRES
const WATER_SURFACE_Y: f32 = -0.1;    // mirror: WATER_SURFACE_Y (waterStrip.ts)
const DROP_PEAK_ALPHA: f32 = 0.5;
const RING_PEAK_ALPHA: f32 = 0.3;
const WASH_PEAK_ALPHA: f32 = 0.34;
const DRIP_PEAK_ALPHA: f32 = 0.85;    // mirror: OAR_DRIP_PEAK_ALPHA (#1165)
const DRIP_STREAK: f32 = 1.8;         // mirror: OAR_DRIP_STREAK (#1165)
const NEAR_FADE_START: f32 = 1.5;     // mirror: PARTICLE_NEAR_FADE_START_METRES
const NEAR_FADE_END: f32 = 3.0;       // mirror: PARTICLE_NEAR_FADE_END_METRES
const FOAM_R: f32 = 0.8;              // mirror: foamColour
const FOAM_G: f32 = 0.83;
const FOAM_B: f32 = 0.86;
const FOAM_SUN_WARM: f32 = 0.06;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) local: vec2<f32>,
  @location(1) lifeFrac: f32,
  @location(2) world: vec3<f32>,
  // x = kind (0 drop, 1 ring, 2 drip, 3 wash), y = 0 once a drop has landed (hide it).
  @location(3) flags: vec2<f32>,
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
  let a = particles[ii * 3u];
  let b = particles[ii * 3u + 1u];
  let k = particles[ii * 3u + 2u];
  let origin = vec3<f32>(a.x, a.y, a.z);
  let age = a.w;
  let lifetime = b.x;
  let size = b.y;
  let isRing = k.x > 0.5 && k.x < 1.5;
  let isDrip = k.x > 1.5 && k.x < 2.5; // #1165: recovery drip kind
  let isWash = k.x > 2.5; // `oar-water`: broken water behind the working blade

  let dead = lifetime <= 0.0 || age >= lifetime;
  let lifeFrac = select(age / max(lifetime, 1e-5), 1.0, dead);
  let corner = CORNERS[vi];

  var world: vec3<f32>;
  var airborne = 1.0;
  if (isWash) {
    let radius = select(size * mix(0.55, 1.5, sqrt(lifeFrac)), 0.0, dead);
    world = origin + vec3<f32>(corner.x * radius, 0.0, corner.y * radius);
  } else if (isRing) {
    let radius = select(mix(RING_START_RADIUS, RING_END_RADIUS, lifeFrac), 0.0, dead);
    world = origin + vec3<f32>(corner.x * radius, 0.0, corner.y * radius);
  } else if (isDrip) {
    // #1165 — pure gravity fall from the blade tip, no initial up kick.
    // Hidden once the drip reaches the water surface.
    let dy = 0.5 * GRAVITY * age * age;
    let centreY = origin.y + dy;
    airborne = select(0.0, 1.0, centreY > WATER_SURFACE_Y);
    let scale = select(size, 0.0, dead || centreY <= WATER_SURFACE_Y);
    let right = vec3<f32>(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3<f32>(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    world = vec3<f32>(origin.x, centreY, origin.z) + (right * corner.x + up * corner.y * DRIP_STREAK) * scale;
  } else {
    // Low ballistic arc: x/z drift with the stored velocity, y rises and
    // falls back. Once it is below the launch point it is in the water.
    let launch = select(INITIAL_UP, k.z, k.z > 0.0);
    let dy = launch * age + 0.5 * GRAVITY * age * age;
    airborne = step(0.0, dy);
    let centre = origin + vec3<f32>(b.z * age, dy, b.w * age);
    let scale = select(size * (1.0 - lifeFrac * 0.4), 0.0, dead || dy < 0.0);
    // Billboard the speck around its centre using the camera's right/up.
    let right = vec3<f32>(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3<f32>(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    world = centre + (right * corner.x + up * corner.y) * scale;
  }

  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(world, 1.0);
  out.local = corner;
  out.lifeFrac = lifeFrac;
  out.world = world;
  out.flags = vec2<f32>(select(select(select(0.0, 2.0, isDrip), 1.0, isRing), 3.0, isWash), airborne);
  return out;
}

fn washHash(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}
fn washNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(washHash(i), washHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(washHash(i + vec2<f32>(0.0, 1.0)), washHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let r = length(in.local);
  var shape: f32;
  var peak: f32;
  let isWash = in.flags.x > 2.5;
  let isDrip = in.flags.x > 1.5 && !isWash;
  if (isWash) {
    // A soft patch broken into bubbles that thin out as it spreads.
    let bubbles = 0.6 * washNoise(in.world.xz * 16.0) + 0.4 * washNoise(in.world.xz * 47.0);
    shape = pow(1.0 - smoothstep(0.1, 1.0, r), 1.5) * smoothstep(0.25 + 0.35 * in.lifeFrac, 0.9, bubbles);
    peak = WASH_PEAK_ALPHA;
  } else if (in.flags.x > 0.5 && !isDrip) {
    // Thin annulus that thins further as it spreads.
    let width = mix(0.35, 0.15, in.lifeFrac);
    shape = 1.0 - smoothstep(0.0, width, abs(r - (1.0 - width)));
    peak = RING_PEAK_ALPHA;
  } else if (isDrip) {
    // #1165 — a bead: a full core with a soft edge, so a lone drop is seen.
    let d = clamp(1.0 - r, 0.0, 1.0);
    shape = smoothstep(0.0, 0.6, d) * in.flags.y;
    peak = DRIP_PEAK_ALPHA;
  } else {
    let d = clamp(1.0 - r, 0.0, 1.0);
    shape = d * d * in.flags.y;
    peak = DROP_PEAK_ALPHA;
  }
  let fadeIn = smoothstep(0.0, 0.08, in.lifeFrac);
  // Drips are hidden on landing, so they don't fade on the way down.
  let fadeOut = select(1.0 - smoothstep(0.5, 1.0, in.lifeFrac), 1.0, isDrip);
  let near = smoothstep(NEAR_FADE_START, NEAR_FADE_END, distance(in.world, frame.camPos));
  let alpha = shape * fadeIn * fadeOut * near * peak;
  let sunWarm = max(normalize(frame.sunDir).y, 0.0) * FOAM_SUN_WARM;
  let col = vec3<f32>(FOAM_R + sunWarm, FOAM_G, FOAM_B);
  return vec4<f32>(col * alpha, alpha);
}
