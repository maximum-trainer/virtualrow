// #1144 FR5 / FR6 — cumulative journeys and stage unlocks.
//
// Dan 12-12: the first version is one journey, the River Thames from Thames
// Head to the sea (346 km), with a new stage every 50 km. Unlocks are the
// stages themselves (cosmetic, never a gate on the rownative catalogue).
//
// The line is a hand-curated list of riverside places with their distance
// downstream from the source (river km, rounded to the nearest km). Lifetime
// metres are mapped onto it by river km and interpolated between places, so
// the marker sits where the rower would be on the real river.
//
// Pure, framework-free, strict-ready.

export interface JourneyWaypoint {
  readonly name: string;
  readonly lat: number;
  readonly lng: number;
  /** Distance downstream from the start, km. */
  readonly km: number;
}

export interface Journey {
  readonly id: string;
  readonly name: string;
  readonly totalMetres: number;
  readonly stageMetres: number;
  readonly waypoints: readonly JourneyWaypoint[];
}

export interface JourneyStage {
  readonly index: number;
  readonly startMetres: number;
  readonly endMetres: number;
  readonly from: string;
  readonly to: string;
}

export interface JourneyProgress {
  /** Metres along the journey, capped at its length. */
  readonly metres: number;
  readonly fraction: number;
  /** The stage the rower is in (the last one once complete). */
  readonly stageIndex: number;
  /** Stages open so far: the first is open from 0 m. */
  readonly stagesUnlocked: number;
  readonly position: { readonly lat: number; readonly lng: number };
  readonly complete: boolean;
}

export const THAMES_JOURNEY: Journey = {
  id: 'thames-source-to-sea',
  name: 'The Thames, source to sea',
  totalMetres: 346_000,
  stageMetres: 50_000,
  waypoints: [
    { name: 'Thames Head', lat: 51.6943, lng: -2.0297, km: 0 },
    { name: 'Cricklade', lat: 51.642, lng: -1.857, km: 15 },
    { name: 'Lechlade', lat: 51.6916, lng: -1.689, km: 35 },
    { name: 'Radcot Bridge', lat: 51.693, lng: -1.588, km: 45 },
    { name: 'Newbridge', lat: 51.709, lng: -1.42, km: 63 },
    { name: 'Swinford', lat: 51.779, lng: -1.357, km: 78 },
    { name: 'Oxford', lat: 51.748, lng: -1.256, km: 90 },
    { name: 'Abingdon', lat: 51.669, lng: -1.282, km: 103 },
    { name: "Day's Lock", lat: 51.638, lng: -1.18, km: 114 },
    { name: 'Wallingford', lat: 51.599, lng: -1.123, km: 124 },
    { name: 'Goring', lat: 51.522, lng: -1.14, km: 134 },
    { name: 'Pangbourne', lat: 51.487, lng: -1.087, km: 140 },
    { name: 'Reading', lat: 51.464, lng: -0.97, km: 152 },
    { name: 'Henley-on-Thames', lat: 51.537, lng: -0.9, km: 167 },
    { name: 'Marlow', lat: 51.568, lng: -0.774, km: 180 },
    { name: 'Cookham', lat: 51.56, lng: -0.705, km: 186 },
    { name: 'Maidenhead', lat: 51.523, lng: -0.699, km: 191 },
    { name: 'Windsor', lat: 51.486, lng: -0.608, km: 202 },
    { name: 'Staines', lat: 51.433, lng: -0.511, km: 216 },
    { name: 'Walton-on-Thames', lat: 51.392, lng: -0.417, km: 228 },
    { name: 'Hampton Court', lat: 51.404, lng: -0.337, km: 236 },
    { name: 'Kingston', lat: 51.41, lng: -0.308, km: 239 },
    { name: 'Teddington Lock', lat: 51.431, lng: -0.322, km: 242 },
    { name: 'Richmond', lat: 51.459, lng: -0.307, km: 246 },
    { name: 'Putney Bridge', lat: 51.467, lng: -0.213, km: 257 },
    { name: 'Westminster', lat: 51.5007, lng: -0.1219, km: 266 },
    { name: 'Tower Bridge', lat: 51.5055, lng: -0.0754, km: 270 },
    { name: 'Greenwich', lat: 51.485, lng: -0.005, km: 277 },
    { name: 'Thames Barrier', lat: 51.4966, lng: 0.0368, km: 280 },
    { name: 'Erith', lat: 51.483, lng: 0.179, km: 293 },
    { name: 'Gravesend', lat: 51.446, lng: 0.37, km: 314 },
    { name: 'Canvey Island', lat: 51.505, lng: 0.58, km: 330 },
    { name: 'Southend Pier', lat: 51.515, lng: 0.717, km: 337 },
    { name: 'The Nore', lat: 51.48, lng: 0.83, km: 346 },
  ],
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const nearestPlace = (journey: Journey, metres: number): string => {
  let best = journey.waypoints[0]!;
  for (const w of journey.waypoints) {
    if (Math.abs(w.km * 1000 - metres) < Math.abs(best.km * 1000 - metres)) best = w;
  }
  return best.name;
};

/** The journey's stages, each named from and to the nearest place on the line. */
export const stagesOf = (journey: Journey): JourneyStage[] => {
  const out: JourneyStage[] = [];
  for (let start = 0, index = 0; start < journey.totalMetres; start += journey.stageMetres, index++) {
    const end = Math.min(journey.totalMetres, start + journey.stageMetres);
    out.push({ index, startMetres: start, endMetres: end, from: nearestPlace(journey, start), to: nearestPlace(journey, end) });
  }
  return out;
};

const positionAt = (journey: Journey, metres: number): { lat: number; lng: number } => {
  const km = metres / 1000;
  const pts = journey.waypoints;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (km <= b.km) {
      const f = b.km === a.km ? 1 : clamp((km - a.km) / (b.km - a.km), 0, 1);
      return { lat: a.lat + f * (b.lat - a.lat), lng: a.lng + f * (b.lng - a.lng) };
    }
  }
  const last = pts[pts.length - 1]!;
  return { lat: last.lat, lng: last.lng };
};

const stagesUnlockedAt = (journey: Journey, metres: number): number => {
  const total = Math.ceil(journey.totalMetres / journey.stageMetres);
  return clamp(Math.floor(metres / journey.stageMetres) + 1, 1, total);
};

/** Where lifetime metres put the rower on the journey. */
export const journeyProgress = (journey: Journey, lifetimeMetres: number): JourneyProgress => {
  const metres = clamp(Number.isFinite(lifetimeMetres) ? lifetimeMetres : 0, 0, journey.totalMetres);
  const unlocked = stagesUnlockedAt(journey, metres);
  return {
    metres,
    fraction: metres / journey.totalMetres,
    stageIndex: unlocked - 1,
    stagesUnlocked: unlocked,
    position: positionAt(journey, metres),
    complete: metres >= journey.totalMetres,
  };
};

/** Stages a row opened: lifetime metres went from `before` to `after`. */
export const unlocksBetween = (journey: Journey, before: number, after: number): JourneyStage[] => {
  const was = journeyProgress(journey, before).stagesUnlocked;
  const now = journeyProgress(journey, after).stagesUnlocked;
  return stagesOf(journey).filter((s) => s.index >= was && s.index < now);
};
