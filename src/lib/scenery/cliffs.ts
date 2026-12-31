/**
 * `terrain-cliffs` — the map's cliffs (`natural=cliff`): a break in the
 * terrain's height field along each line, and rock faces from the kit
 * standing on it. OSM draws a cliff with its low ground on the right.
 */
import type { LandCoverFeature, ScenePoint } from '../adapters/landscapeService';
import { silhouetteRowOf } from './distantSilhouettes';

/** The kit's rock faces, any of which joins any other; metres as authored: their front is -Z. */
export const CLIFF_FACE_MODELS = ['f55-rock-face', 'f58-rock-face-gullied', 'f59-rock-face-ledged'] as const;
const FACE = { length: 20, depth: 10, height: 16 } as const;
/** How far the model's front stands before the foot of the wall it leans on, metres as authored. */
const FACE_FRONT_M = 2;
/** A cliff's wall leans back this much for each metre up: some 68 degrees, as jointed rock stands. */
export const CLIFF_LEAN = 0.4;
/** The kit's fallen blocks on a slope of scree: low in front, also -Z, and heaped behind. */
export const BROKEN_ROCK_MODEL = 'f57-broken-rock';
/** The models made of the cliffs' stone (`rockSurface.ts`). */
export const CLIFF_ROCK_MODELS: ReadonlySet<string> = new Set([...CLIFF_FACE_MODELS, BROKEN_ROCK_MODEL]);
export const BROKEN_ROCK = { length: 12, depth: 5.4, height: 3.5 } as const;
/** Blocks lie this far before a face's line, metres: against the rock, which stands back from it. */
const FALLEN_M = -0.5;
/** How much of a cliff's foot is clear of them. */
const FOOT_CLEAR = 0.3;
/** A lower step than this is a slope, not a cliff, metres. */
export const CLIFF_MIN_M = 4;
/** The kit stands no higher than this; what a cliff rises beyond it, the height field shows as a slope, metres. */
export const CLIFF_MAX_M = 60;
/** The land either side is read this far from the line, where the grid no longer blurs the step, metres. */
const READ_M = 45;
/** From the line the land passes back to the map's over this, metres. */
const EASE_M = 90;
/** A cliff falls away to the land over this at its ends, metres; over a third of a short one. */
const END_M = 45;
/** One face covers this much of a line, metres; its bends inside that are the rock's own. */
const PIECE_M = 14;
/** How often a line's points are drawn to the middle of their neighbours'. */
const BEND_PASSES = 3;
/** The foot and the edge are read as the mean of this many stretches either way. */
const SMOOTH = 2;
/** A face stands this deep in the ground at its foot, and this far under the land at its top, metres. */
const FOOT_M = 1;
const TOP_M = 0.3;
/** A face is this much longer than its stretch. */
const OVERLAP = 1.45;
/** The edge is read this far behind the wall, metres, and a wall lower than this carries no rock of its own. */
const EDGE_BACK_M = 0.8;
const FACE_MIN_M = 2.5;
/** Nothing stands this close before a face, metres. */
const CLEAR_M = 4;
/** Where a cliff runs out into the land, its last piece is at least this high at its middle, metres. */
const LAST_M = 1.5;

export interface CliffLine {
  /** Low ground on the right. */
  readonly points: readonly ScenePoint[];
  readonly heightM?: number;
}

export interface CliffFace {
  /** The middle of the block, whose front is a little before the line. */
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly length: number;
  readonly depth: number;
  readonly base: number;
  readonly top: number;
  /** How its edge climbs along its own x, metres a metre: `top` is its middle. */
  readonly climb?: number | undefined;
  /** Loose blocks along a shore ({@link BROKEN_ROCK_MODEL}), not a face. */
  readonly broken?: true | undefined;
}

export const cliffLines = (features: readonly LandCoverFeature[] | null | undefined): CliffLine[] =>
  (features ?? []).filter((f) => f.kind === 'cliff').map(({ points, heightM }) => ({ points, ...(heightM === undefined ? {} : { heightM }) }));

/** One stretch of a cliff, straight, with the ground at its foot and its edge. */
export interface CliffPiece {
  readonly a: ScenePoint;
  readonly b: ScenePoint;
  /** Towards the low side. */
  readonly normal: ScenePoint;
  /** The ground at `a` and at `b`: its neighbour's there too, so an edge runs on from piece to piece. */
  readonly ends: readonly [CliffEnd, CliffEnd];
}
export interface CliffEnd {
  readonly low: number;
  readonly high: number;
  /** 1, falling to 0 at the line's ends. */
  readonly share: number;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

interface Stretch extends Pick<CliffPiece, 'a' | 'b' | 'normal'> {
  readonly low: number;
  readonly length: number;
  readonly step: number;
}

/**
 * The line cut into straight stretches of about {@link PIECE_M}, whatever its
 * own points, and its kinks evened out: a face standing on every zig and zag
 * has its ends stick out like plates.
 */
const stretches = (points: readonly ScenePoint[]): [ScenePoint, ScenePoint][] => {
  const along = [0];
  for (let k = 1; k < points.length; k += 1) along.push(along[k - 1]! + Math.hypot(points[k]![0] - points[k - 1]![0], points[k]![1] - points[k - 1]![1]));
  const total = along[along.length - 1]!;
  const n = Math.max(1, Math.round(total / PIECE_M));
  let k = 1;
  const cuts = Array.from({ length: n + 1 }, (_, i): ScenePoint => {
    const at = (i / n) * total;
    while (k < points.length - 1 && along[k]! < at) k += 1;
    const [p, q] = [points[k - 1], points[k]];
    if (!p || !q) return points[0]!;
    const t = (at - along[k - 1]!) / Math.max(1e-6, along[k]! - along[k - 1]!);
    return [mix(p[0], q[0], t), mix(p[1], q[1], t)];
  });
  const line = Array.from({ length: BEND_PASSES }).reduce<ScenePoint[]>((now) => now.map((p, i): ScenePoint => {
    const [before, after] = [now[i - 1], now[i + 1]];
    return before && after ? [(before[0] + 2 * p[0] + after[0]) / 4, (before[1] + 2 * p[1] + after[1]) / 4] : p;
  }), cuts);
  return line.slice(1).flatMap((b, i): [ScenePoint, ScenePoint][] => (Math.hypot(b[0] - line[i]![0], b[1] - line[i]![1]) > 1 ? [[line[i]!, b]] : []));
};

/** One unbroken run of cliff: its heights evened out along it, falling to the land at both ends. */
const tapered = (run: readonly Stretch[]): CliffPiece[] => {
  const total = run.reduce((sum, s) => sum + s.length, 0);
  const end = Math.min(END_M, total / 3);
  const evened = (of: (s: Stretch) => number): number[] => run.map((_, i) => {
    const near = run.slice(Math.max(0, i - SMOOTH), i + SMOOTH + 1);
    return near.reduce((sum, s) => sum + of(s), 0) / near.length;
  });
  const [lows, steps] = [evened((s) => s.low), evened((s) => s.step)];
  let along = 0;
  const ends = [0, ...run.map(({ length }) => (along += length))].map((at, i): CliffEnd => {
    const between = (v: readonly number[]): number => ((v[i - 1] ?? v[i]!) + (v[i] ?? v[i - 1]!)) / 2;
    // Straight, not eased: the smallest steps between neighbours.
    const share = Math.max(0, Math.min(1, at / end, (total - at) / end));
    return { low: between(lows), high: between(lows) + between(steps) * share, share };
  });
  if (Math.max(...ends.map((e) => e.high - e.low)) < CLIFF_MIN_M) return [];
  return run.flatMap(({ a, b, normal }, i) => {
    const [from, to] = [ends[i]!, ends[i + 1]!];
    return (from.high - from.low + to.high - to.low) / 2 >= LAST_M ? [{ a, b, normal, ends: [from, to] }] : [];
  });
};

/**
 * The stretches of the lines that are cliffs on this land. `heightAt` is the
 * land without them; `dry` says whether a point is clear of water and bank.
 */
export const cliffPieces = (
  lines: readonly CliffLine[],
  heightAt: (x: number, z: number) => number,
  dry: (x: number, z: number) => boolean,
): CliffPiece[] => {
  const out: CliffPiece[] = [];
  for (const { points, heightM } of lines) {
    let run: Stretch[] = [];
    const close = (): void => {
      out.push(...tapered(run));
      run = [];
    };
    for (const [a, b] of stretches(points)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const normal: ScenePoint = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
      const [mx, mz] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const low = heightAt(mx + normal[0] * READ_M, mz + normal[1] * READ_M);
      const step = Math.min(CLIFF_MAX_M, heightM ?? heightAt(mx - normal[0] * READ_M, mz - normal[1] * READ_M) - low);
      const clear = [a, b, [mx, mz] as const].every(([x, z]) => dry(x, z) && dry(x + normal[0] * CLEAR_M, z + normal[1] * CLEAR_M));
      if (clear && step >= CLIFF_MIN_M) run.push({ a, b, normal, length, low, step });
      else close();
    }
    close();
  }
  return out;
};

/** The land's height at (x, z) with the cliffs in it; `land` is its height without them. */
export const heightWithCliffs = (pieces: readonly CliffPiece[], x: number, z: number, land: number): number => {
  let best = Infinity;
  let height = land;
  for (const { a, b, normal, ends: [from, to] } of pieces) {
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    const [ox, oz] = [x - a[0] - t * dx, z - a[1] - t * dz];
    const away = Math.hypot(ox, oz);
    if (away >= best || away >= EASE_M) continue;
    best = away;
    const [low, high] = [mix(from.low, to.low, t), mix(from.high, to.high, t)];
    const climbed = Math.max(0, Math.min(1, -(ox * normal[0] + oz * normal[1]) / Math.max(0.5, CLIFF_LEAN * (high - low))));
    height = mix(mix(low, high, climbed), land, Math.max(1 - mix(from.share, to.share, t), smooth((away - EASE_M / 2) / (EASE_M / 2))));
  }
  return height;
};

/** The kit's rock on the walls of the pieces: as deep as they are high, so it leans as they do. */
export const cliffFaces = (pieces: readonly CliffPiece[]): CliffFace[] =>
  pieces.map(({ a, b, normal, ends: [from, to] }) => {
    const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Its own x runs from b to a.
    const climb = (from.high - to.high) / run;
    // Slanted, its foot climbs as its edge does: deep enough to stand in the ground all along.
    const base = Math.min(from.low, to.low) - FOOT_M - (Math.abs(climb) * run) / 2;
    const top = (from.high + to.high) / 2 - TOP_M;
    const scale = (top - base) / FACE.height;
    // Its foot is under the ground, so further out than the line.
    const out = FACE_FRONT_M * scale + ((from.low + to.low) / 2 - base) * CLIFF_LEAN - (FACE.depth * scale) / 2;
    return {
      x: (a[0] + b[0]) / 2 + normal[0] * out,
      z: (a[1] + b[1]) / 2 + normal[1] * out,
      yaw: Math.atan2(-normal[0], -normal[1]),
      // Longer than its stretch: it is let into the wall at both sides, inside its neighbours.
      length: run * OVERLAP,
      depth: FACE.depth * scale,
      base,
      top,
      climb,
    };
  });

/**
 * The faces as the drawn land has them: each reaches from the ground at its
 * foot to the edge above it, wherever another cliff or a way has moved those,
 * and one with no wall behind it is left out. `groundAt` is the drawn ground.
 */
export const fitFaces = (faces: readonly CliffFace[], groundAt: (x: number, z: number) => number): CliffFace[] =>
  faces.flatMap((f) => {
    if (f.broken) return [f];
    const scale = (f.top - f.base) / FACE.height;
    const [sin, cos] = [Math.sin(f.yaw), Math.cos(f.yaw)];
    const half = (f.length / OVERLAP) / 2;
    // `back` metres behind its front, `along` its own x.
    const at = (along: number, back: number): number => groundAt(f.x + cos * along + sin * (back - f.depth / 2), f.z - sin * along + cos * (back - f.depth / 2));
    const front = FACE_FRONT_M * scale;
    const [left, middle, right] = [-half, 0, half].map((along) => ({ along, wall: CLIFF_LEAN * (f.top + (f.climb ?? 0) * along - f.base) })).map(({ along, wall }) => ({ low: at(along, front - 1), mid: at(along, front + wall / 2), high: at(along, front + wall + EDGE_BACK_M) }));
    if (!left || !middle || !right) return [];
    const rise = middle.high - middle.low;
    if (![left, middle, right].every((p) => Number.isFinite(p.low + p.mid + p.high))) return [];
    if (rise < FACE_MIN_M || Math.abs(middle.mid - (middle.low + middle.high) / 2) > rise * 0.3) return [];
    const climb = (right.high - left.high) / (2 * half);
    const base = Math.min(left.low, middle.low, right.low) - FOOT_M - Math.abs(climb) * half;
    // From its ends, where the next face reads the same.
    const top = (left.high + right.high) / 2 - TOP_M;
    if (top - base < FACE_MIN_M) return [];
    // On the same wall: a lower foot stands further out.
    const size = (top - base) / FACE.height;
    const back = front + (base - f.base) * CLIFF_LEAN - FACE_FRONT_M * size + (FACE.depth * size) / 2 - f.depth / 2;
    return [{ ...f, x: f.x + sin * back, z: f.z + cos * back, depth: FACE.depth * size, base, top, climb }];
  });

export interface CliffFaceInstance {
  readonly position: [number, number, number];
  readonly rotationY: number;
  readonly scale: number;
  readonly scaleXZ: [number, number];
  readonly scaleY: number;
  /** {@link CliffFace.climb}. */
  readonly climb?: number;
}

/** 0 to 1, the same for the same spot on every ride. */
export const rockHash = (a: number, b: number): number => {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** The faces as instances of the {@link CLIFF_FACE_MODELS}, no two neighbours alike; scales against the model in metres. */
export const cliffFaceInstances = (faces: readonly CliffFace[]): (CliffFaceInstance & { readonly model: string })[] => {
  let shape = 0;
  return faces.flatMap((f) => {
    if (f.broken) return [];
    shape = (shape + (rockHash(f.x, f.z) < 0.5 ? 1 : 2)) % CLIFF_FACE_MODELS.length;
    return [{
      model: CLIFF_FACE_MODELS[shape]!,
      position: [f.x, f.base, f.z],
      rotationY: f.yaw,
      scale: 1,
      scaleXZ: [f.length / FACE.length, f.depth / FACE.depth],
      scaleY: (f.top - f.base) / FACE.height,
      ...(f.climb === undefined ? {} : { climb: f.climb }),
    }];
  });
};

/** The loose rock as instances of {@link BROKEN_ROCK_MODEL}: along the shores, and fallen to the ground at the foot of most faces. */
export const brokenRockInstances = (faces: readonly CliffFace[], groundAt: (x: number, z: number) => number): CliffFaceInstance[] =>
  faces.flatMap((f) => {
    if (f.broken) {
      return [{
        position: [f.x, f.base, f.z],
        rotationY: f.yaw,
        scale: 1,
        scaleXZ: [f.length / BROKEN_ROCK.length, f.depth / BROKEN_ROCK.depth],
        scaleY: (f.top - f.base) / BROKEN_ROCK.height,
      }];
    }
    const pick = rockHash(f.x, f.z);
    if (pick < FOOT_CLEAR) return [];
    // Blocks keep their shape: a higher cliff drops larger ones, not longer ones.
    const scale = Math.max(0.5, Math.min(1.3, (f.top - f.base) / 16)) * (0.75 + 0.5 * rockHash(f.z, f.x));
    // The rock leans back from a foot that is under the ground: the blocks lie where it comes out of it.
    const out = CLIFF_LEAN * (FOOT_M + (Math.abs(f.climb ?? 0) * f.length) / OVERLAP / 2);
    const before = (m: number): [number, number] => [f.x - Math.sin(f.yaw) * (f.depth / 2 - out + m), f.z - Math.cos(f.yaw) * (f.depth / 2 - out + m)];
    const [x, z] = before(FALLEN_M);
    // Down to the lowest ground along their front, so none of the scree hangs in the air.
    const front = before(FALLEN_M + (BROKEN_ROCK.depth / 2) * scale);
    const half = (BROKEN_ROCK.length / 2) * scale;
    const y = Math.min(...[-half, 0, half].map((m) => groundAt(front[0] + Math.cos(f.yaw) * m, front[1] - Math.sin(f.yaw) * m)));
    return [{
      position: [x, y, z],
      rotationY: f.yaw + (pick - 0.65) * 0.5,
      scale: 1,
      scaleXZ: [scale, scale],
      scaleY: scale,
    }];
  });

/** Side of the squares the faces are sorted into, metres. */
const SQUARE_M = 128;
const squareOf = (x: number, z: number): string => `${Math.floor(x / SQUARE_M)},${Math.floor(z / SQUARE_M)}`;

/** Whether a model reaching `radius` from (x, z) touches the rock or the ground at its foot. */
export const faceTest = (faces: readonly CliffFace[]): ((x: number, z: number, radius: number) => boolean) => {
  const squares = new Map<string, CliffFace[]>();
  let widest = 0;
  for (const f of faces) {
    const key = squareOf(f.x, f.z);
    squares.set(key, [...(squares.get(key) ?? []), f]);
    widest = Math.max(widest, Math.hypot(f.length, f.depth) / 2 + CLEAR_M);
  }
  const touches = (f: CliffFace, x: number, z: number, radius: number): boolean => {
    const [dx, dz] = [x - f.x, z - f.z];
    const across = dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw);
    const back = dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw);
    return Math.abs(across) < f.length / 2 + radius && Math.abs(back) < f.depth / 2 + CLEAR_M + radius;
  };
  return (x, z, radius) => {
    const reach = widest + radius * Math.SQRT2;
    for (let i = Math.floor((x - reach) / SQUARE_M); i <= Math.floor((x + reach) / SQUARE_M); i += 1) {
      for (let j = Math.floor((z - reach) / SQUARE_M); j <= Math.floor((z + reach) / SQUARE_M); j += 1) {
        if (squares.get(`${i},${j}`)?.some((f) => touches(f, x, z, radius))) return true;
      }
    }
    return false;
  };
};

/** The kit groups without what stands on a cliff's face. The horizon's silhouettes stay. */
export const offCliffs = <I extends { readonly position: readonly [number, number, number] }, G extends { readonly id: string; instances: I[] }>(
  groups: readonly G[],
  faces: readonly CliffFace[],
  radiusOf: (id: string, instance: I) => number,
): G[] => {
  if (faces.length === 0) return [...groups];
  const onFace = faceTest(faces);
  return groups.map((group) =>
    silhouetteRowOf(group.id) !== null
      ? group
      : { ...group, instances: group.instances.filter((i) => !onFace(i.position[0], i.position[2], radiusOf(group.id, i))) },
  );
};
