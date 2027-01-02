/**
 * Shot catalogue for the graphics-quality lab (docs/graphics-quality-lab.md).
 *
 * Each shot is one frozen frame of the demo row (`__ROWER3D_FREEZE`), picked to
 * show one thing the roadmap (docs/graphics-roadmap.md) changes: near foliage,
 * the banks, distant hills, the water at a low sun, the phone framing. A shot
 * is photographed once per flag variant, so the variants differ only in flags.
 *
 * Adding a shot is a data edit here. Keep ids stable: the report keys on them,
 * and run-to-run comparisons (`gfx:report --against`) match shots by id.
 */

export type GfxTier = 'basic' | 'low' | 'medium' | 'high' | 'extra-high' | 'ultra';
export type GfxLighting = 'dawn' | 'midday' | 'golden' | 'overcast' | 'dusk';
export type GfxView = 'chase' | 'side' | 'bow' | 'stern' | 'high' | 'cockpit';

export interface GfxShot {
  readonly id: string;
  /** What the shot is there to judge. Shown in the report. */
  readonly focus: string;
  readonly tier: GfxTier;
  readonly lighting: GfxLighting;
  readonly view: GfxView;
  /** `__ROWER3D_FREEZE.progress`: where along the demo route, 0..1. */
  readonly progress: number;
  /** `__ROWER3D_FREEZE.time`: the scene clock (waves, stroke pose). */
  readonly time: number;
  readonly viewport: { readonly width: number; readonly height: number };
  /** `__ROWER3D_SEASON`; {@link GFX_DEFAULT_SEASON} when absent. */
  readonly season?: GfxSeason;
  /**
   * The device pixel ratio to emulate; 1 when absent. A phone's is 2-3, and
   * the engine renders at min(ratio, the tier's `maxPixelRatio`), so without
   * it a phone shot drew a third to a half of a real phone's pixels and
   * under-reported both its sharpness and its GPU cost.
   */
  readonly pixelRatio?: number;
  /**
   * A recorded rownative course (`gfx/route.ts`) instead of the demo route:
   * the demo's Charles basin is wide, so banks stand small in frame. A run's
   * `GFX_ROUTE` overrides it.
   */
  readonly route?: string;
  /**
   * A close-up of the player's own boat (`cameraAim.ts`): eye and target in
   * metres from its middle ([port, up, toward the bow]), and the vertical
   * field of view. The rig's views show the crew a few pixels tall.
   */
  readonly boatCam?: {
    readonly eye: readonly [number, number, number];
    readonly look: readonly [number, number, number];
    readonly fov: number;
  };
  /** The coach launch at its station, as in a structured workout. */
  readonly coach?: boolean;
}

export type GfxSeason = 'spring' | 'summer' | 'autumn' | 'winter';
/** Captures are pinned to a season so a run does not depend on the date. */
export const GFX_DEFAULT_SEASON: GfxSeason = 'summer';

/** `GFX_SEASON`: one season for every shot of a run, to look at the seasons' looks. */
export const gfxSeasonOverride = (value = process.env['GFX_SEASON']): GfxSeason | undefined =>
  value === 'spring' || value === 'summer' || value === 'autumn' || value === 'winter' ? value : undefined;

const DESKTOP = { width: 1280, height: 720 } as const;
/** A common Android phone in portrait, the main target (roadmap phase 6). */
/** What the top tier renders on a 4K screen. */
const UHD = { width: 3840, height: 2160 } as const;
const PHONE = { width: 412, height: 915 } as const;
/** That phone's device pixel ratio (a Pixel 7: 412 × 915 CSS px at 2.625). */
const PHONE_PIXEL_RATIO = 2.625;

export const GFX_SHOTS: readonly GfxShot[] = [
  // Picked from a GFX_SURVEY of the demo route (the Charles basin, 2026-12-20).
  // The basin is wide and the chase camera sits low, so most of every frame is
  // water; these are the points where a bank, a bridge or buildings reach the
  // frame. The report's `top` band is where the world shows.
  {
    // 0.29, not 0.25, since crossings are placed by distance along the
    // course (96c43002): River Street stood at 0.26 by point index and is at
    // 0.311 in fact. Runs before that commit are not comparable here.
    id: 'chase-bridge-midday',
    focus: 'Bridge and the buildings beyond it, high sun',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.29,
    time: 12.5,
    viewport: DESKTOP,
  },
  {
    id: 'chase-bank-golden',
    focus: 'Near bank, trees and ground cover at a low sun',
    tier: 'high',
    lighting: 'golden',
    view: 'chase',
    progress: 0.65,
    time: 12.5,
    viewport: DESKTOP,
  },
  {
    id: 'side-bank-overcast',
    focus: 'Bank strip side-on under flat light: where the untextured kit shows most',
    tier: 'high',
    lighting: 'overcast',
    view: 'side',
    progress: 0.55,
    time: 20.25,
    viewport: DESKTOP,
  },
  {
    // Roadmap phase 0: a narrow river, where the banks fill the frame. The
    // Heerenveen canal (course 277, 56 m wide, flat Frisian country).
    id: 'chase-canal-midday',
    focus: 'A narrow canal: both banks, their trees and the land beyond fill the frame',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.4,
    time: 20.25,
    viewport: DESKTOP,
    route: '277',
  },
  {
    id: 'high-water-dawn',
    focus: 'Water surface, sun glint and wake from above',
    tier: 'high',
    lighting: 'dawn',
    view: 'high',
    progress: 0.85,
    time: 31.5,
    viewport: DESKTOP,
  },
  {
    id: 'bow-crew-midday',
    focus: 'Crew and boat materials up close',
    tier: 'high',
    lighting: 'midday',
    view: 'bow',
    progress: 0.2,
    time: 12.25,
    viewport: DESKTOP,
  },
  {
    id: 'phone-chase-medium',
    focus: 'Android framing at the tier a mid-range phone runs',
    tier: 'medium',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.5,
    viewport: PHONE,
    pixelRatio: PHONE_PIXEL_RATIO,
  },
  {
    id: 'phone-start-medium',
    focus: 'The start, on a mid-range phone: the boathouse and pontoon a session opens on, drawn without the HQ rungs',
    tier: 'medium',
    lighting: 'midday',
    view: 'chase',
    progress: 0.004,
    time: 12.5,
    viewport: PHONE,
    pixelRatio: PHONE_PIXEL_RATIO,
  },
  {
    id: 'phone-chase-low',
    focus: 'Android framing at the low tier: what a budget phone sees',
    tier: 'low',
    lighting: 'golden',
    view: 'chase',
    progress: 0.25,
    time: 12.5,
    viewport: PHONE,
    pixelRatio: PHONE_PIXEL_RATIO,
  },
  {
    // Dusk: the lowest sun, the lit windows (#846) and the darkest water.
    id: 'chase-bridge-dusk',
    focus: 'Dusk: low light, lit windows, the bridge and the water at its darkest',
    tier: 'high',
    lighting: 'dusk',
    view: 'chase',
    progress: 0.29,
    time: 12.5,
    viewport: DESKTOP,
  },
  {
    // The rower's own view, facing astern: the stern deck, the water behind,
    // the crews following and the banks (GFX_SURVEY=cockpit, 2026-12-21).
    id: 'cockpit-crews-midday',
    focus: 'The rower\'s view astern: stern deck, wake, following crews, banks',
    tier: 'high',
    lighting: 'midday',
    view: 'cockpit',
    progress: 0.55,
    time: 12.5,
    viewport: DESKTOP,
  },
  // The crew and boat up close. The stroke pose is the fraction of `time`:
  // .0 the catch, ~.2 mid-drive, ~.4 the finish, ~.7 mid-recovery.
  ...([
    ['catch', 12.0, [4.6, 1.0, -0.2]],
    ['drive', 12.17, [4.6, 1.0, -0.2]],
    ['finish', 12.35, [4.6, 1.0, -0.2]],
    ['recovery', 12.7, [4.6, 1.0, -0.2]],
  ] as const).map(([name, time, eye]): GfxShot => ({
    id: `crew-side-${name}`,
    focus: `The rower at the ${name}, side on: seat, back, arms and the near blade`,
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time,
    viewport: DESKTOP,
    boatCam: { eye, look: [0, 0.35, -0.2], fov: 32 },
  })),
  {
    id: 'crew-front-midday',
    focus: 'The rower\'s face and hands from the chase side, close',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.17,
    viewport: DESKTOP,
    boatCam: { eye: [1.3, 1.25, -3.4], look: [0, 0.4, 0], fov: 34 },
  },
  {
    id: 'crew-head-midday',
    focus: 'The rower\'s head, collar and sleeves, closer than any view of the game',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.17,
    viewport: DESKTOP,
    boatCam: { eye: [0.75, 1.1, -2.1], look: [0, 0.72, 0], fov: 24 },
  },
  {
    id: 'coach-close-midday',
    focus: 'The coach in the launch, calling through the megaphone, close',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.17,
    viewport: DESKTOP,
    coach: true,
    boatCam: { eye: [6.3, 2.1, 15.2], look: [12.1, 1.05, 16.2], fov: 36 },
  },
  {
    id: 'coach-chase-midday',
    focus: 'The coach launch as a rower sees it, from the riding camera',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.17,
    viewport: DESKTOP,
    coach: true,
  },
  {
    id: 'crew-front-golden',
    focus: 'The same close view under a low sun, mid-recovery: blades off the water',
    tier: 'high',
    lighting: 'golden',
    view: 'chase',
    progress: 0.65,
    time: 12.7,
    viewport: DESKTOP,
    boatCam: { eye: [-1.9, 1.3, -4.4], look: [0, 0.3, 0], fov: 42 },
  },
  {
    id: 'crew-back-overcast',
    focus: 'The rower\'s back, the riggers and the bow deck, flat light',
    tier: 'high',
    lighting: 'overcast',
    view: 'chase',
    progress: 0.65,
    time: 12.0,
    viewport: DESKTOP,
    boatCam: { eye: [-2.4, 1.5, 3.2], look: [0, 0.3, -0.1], fov: 38 },
  },
  {
    id: 'boat-whole-midday',
    focus: 'The whole shell on the water: its waterline, deck and both blades',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.17,
    viewport: DESKTOP,
    boatCam: { eye: [6.5, 2.6, -4.5], look: [0, 0.1, 0], fov: 42 },
  },
  {
    id: 'blade-close-midday',
    focus: 'The near blade in the water mid-drive: depth, splash, ripples',
    tier: 'high',
    lighting: 'midday',
    view: 'chase',
    progress: 0.65,
    time: 12.17,
    viewport: DESKTOP,
    boatCam: { eye: [4.3, 0.9, -2.2], look: [2.3, -0.1, 0], fov: 36 },
  },
  {
    id: 'houses-ultra-25',
    focus: 'The buildings along the bank from the water, side-on, at 4K on the top tier; run with GFX_ROUTE',
    tier: 'ultra',
    lighting: 'midday',
    view: 'side',
    progress: 0.25,
    time: 12.17,
    viewport: UHD,
  },
  {
    id: 'houses-ultra-50',
    focus: 'The buildings along the bank from the water, side-on, at 4K on the top tier; run with GFX_ROUTE',
    tier: 'ultra',
    lighting: 'midday',
    view: 'side',
    progress: 0.50,
    time: 12.17,
    viewport: UHD,
  },
  {
    id: 'houses-ultra-75',
    focus: 'The buildings along the bank from the water, side-on, at 4K on the top tier; run with GFX_ROUTE',
    tier: 'ultra',
    lighting: 'midday',
    view: 'side',
    progress: 0.75,
    time: 12.17,
    viewport: UHD,
  },
];

export interface GfxVariant {
  readonly name: string;
  /** A `?gfx=` spec (src/lib/scene/graphicsFeatures.ts), pinned for the capture. */
  readonly spec: string;
}

/**
 * `GFX_VARIANTS="baseline=none;pbr=none,scenery-pbr,sky-ibl"`. The default
 * compares today's look with every flag forced on; while no flag has a
 * consumer the two must match, which measures the capture's noise floor.
 */
export const parseVariants = (raw: string | undefined): GfxVariant[] => {
  const source = raw && raw.trim() !== '' ? raw : 'baseline=none;all=all';
  return source
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const eq = part.indexOf('=');
      const name = (eq < 0 ? part : part.slice(0, eq)).trim();
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) throw new Error(`GFX_VARIANTS: bad variant name "${name}"`);
      return { name, spec: eq < 0 ? '' : part.slice(eq + 1).trim() };
    });
};

/** `GFX_SHOTS=chase-forest-midday,phone-chase-medium` narrows the run. */
export const selectShots = (raw: string | undefined): readonly GfxShot[] => {
  if (!raw || raw.trim() === '') return GFX_SHOTS;
  const wanted = new Set(raw.split(',').map((s) => s.trim()));
  const picked = GFX_SHOTS.filter((shot) => wanted.has(shot.id));
  const missing = [...wanted].filter((id) => !GFX_SHOTS.some((shot) => shot.id === id));
  if (missing.length > 0) throw new Error(`GFX_SHOTS: unknown shot(s) ${missing.join(', ')}`);
  return picked;
};

/** The survey's points: ten from 0.05 to 0.95, or the `GFX_SURVEY_AT` list. */
export const surveyPoints = (at?: string): number[] => {
  const listed = (at ?? '').split(',').map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v >= 0 && v <= 1);
  if (at && at.trim() !== '' && listed.length > 0) return listed;
  return Array.from({ length: 10 }, (_, i) => Math.round((0.05 + i * 0.1) * 100) / 100);
};

/**
 * `GFX_SURVEY=chase,side`: instead of the catalogue, sweep the demo route at
 * ten points per view, small and at midday, to choose catalogue shots from
 * (and to re-choose them when the demo route changes).
 */
export const surveyShots = (
  raw: string | undefined,
  lighting: GfxLighting = 'midday',
  /** `GFX_SURVEY_AT=0.57,0.58`: these points instead of the ten. */
  at?: string,
): GfxShot[] | null => {
  if (!raw || raw.trim() === '') return null;
  const views = raw.split(',').map((v) => v.trim());
  const known: readonly GfxView[] = ['chase', 'side', 'bow', 'stern', 'high', 'cockpit'];
  // `phone`: the chase view as the main target sees it, portrait at a
  // phone's pixel ratio on the medium tier; `phone-low` on the low tier.
  const bad = views.filter((v) => v !== 'phone' && v !== 'phone-low' && !known.some((k) => k === v));
  if (bad.length > 0) throw new Error(`GFX_SURVEY: unknown view(s) ${bad.join(', ')}`);
  const points = (name: string, make: (progress: number) => Omit<GfxShot, 'id' | 'focus' | 'progress'>): GfxShot[] =>
    surveyPoints(at).map((progress) => {
      return {
        id: `survey-${name}-${String(Math.round(progress * 1000) % 10 === 0 ? Math.round(progress * 100) : Math.round(progress * 1000)).padStart(2, '0')}`,
        focus: `Survey: ${name} at ${progress}`,
        progress,
        ...make(progress),
      };
    });
  const desktop = known
    .filter((view) => views.includes(view))
    .flatMap((view) =>
      points(view, () => ({ tier: 'high', lighting, view, time: 12.5, viewport: { width: 640, height: 360 } })),
    );
  const phone = views.includes('phone')
    ? points('phone', () => ({ tier: 'medium', lighting, view: 'chase', time: 12.5, viewport: PHONE, pixelRatio: PHONE_PIXEL_RATIO }))
    : [];
  // `phone-low`: the same on the low tier, what a budget phone runs.
  const phoneLow = views.includes('phone-low')
    ? points('phone-low', () => ({ tier: 'low', lighting, view: 'chase', time: 12.5, viewport: PHONE, pixelRatio: PHONE_PIXEL_RATIO }))
    : [];
  return [...desktop, ...phone, ...phoneLow];
};
