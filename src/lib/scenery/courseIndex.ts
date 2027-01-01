/**
 * Nearest-segment queries on a course polyline without scanning it.
 *
 * The route layout asks "which course segment is nearest?" for every
 * building, tree, skyline and ridge point it places. Each answer was a scan
 * of every segment: on the Charles demo ~135 ms of the main-thread task a
 * ride start makes (#729 FR6, CPU profile 2026-12-22). This keeps, per course,
 * the bounding box of each run of about sqrt(n) consecutive segments; a
 * query visits the run whose box is nearest, then only the runs whose box
 * could still hold a nearer segment.
 *
 * Segment k runs from course[k] to course[k + 1]; the last, k = n - 1, is
 * the last point alone, as the scans it replaces treat it. The caller
 * measures each segment its own way and keeps its own best: a caller that
 * keeps the first strict minimum (lowest k on a tie) gets exactly what its
 * scan got (`courseIndex.test.ts`).
 */
/** A course point, [x, z] in scene metres; `ScenePoint` or a read-only one. */
type CoursePoint = readonly [x: number, z: number];

interface CourseIndex {
  n: number;
  first: CoursePoint;
  last: CoursePoint;
  /** Segments per run. */
  run: number;
  /** Per run: min x, min z, max x, max z. */
  boxes: Float64Array;
}

/** Rounding allowance on the skipping bound, metres. */
const BOUND_SLACK_M = 1e-6;

const indexes = new WeakMap<readonly CoursePoint[], CourseIndex>();

const build = (course: readonly CoursePoint[]): CourseIndex => {
  const n = course.length;
  const run = Math.max(8, Math.ceil(Math.sqrt(n)));
  const runs = Math.ceil(n / run);
  const boxes = new Float64Array(runs * 4);
  for (let r = 0; r < runs; r += 1) {
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    // Run r holds segments r*run .. r*run + run - 1, so points up to one past.
    const end = Math.min(n - 1, (r + 1) * run);
    for (let k = r * run; k <= end; k += 1) {
      const [x, z] = course[k]!;
      x0 = Math.min(x0, x);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      z1 = Math.max(z1, z);
    }
    boxes[r * 4] = x0;
    boxes[r * 4 + 1] = z0;
    boxes[r * 4 + 2] = x1;
    boxes[r * 4 + 3] = z1;
  }
  return { n, first: course[0]!, last: course[n - 1]!, run, boxes };
};

const indexFor = (course: readonly CoursePoint[]): CourseIndex => {
  const held = indexes.get(course);
  // A course array edited in place since it was indexed is indexed again.
  if (held && held.n === course.length && held.first === course[0] && held.last === course[course.length - 1]) return held;
  const fresh = build(course);
  indexes.set(course, fresh);
  return fresh;
};

/** Scratch for the per-run lower bounds, grown as needed. */
let bounds = new Float64Array(64);

/**
 * Call `visit(k)` for the segments of `course` that can be nearest (x, z),
 * the nearest run first. `visit` returns the caller's best distance so far;
 * a run whose box is farther than that is skipped. Every segment at least
 * as near as the caller's final best is visited, so a caller that keeps the
 * lowest k among equal distances gets the scan's answer.
 */
export const visitNearSegments = (
  course: readonly CoursePoint[],
  x: number,
  z: number,
  visit: (k: number) => number,
): void => {
  const n = course.length;
  if (n === 0) return;
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    for (let k = 0; k < n; k += 1) visit(k);
    return;
  }
  const { run, boxes } = indexFor(course);
  const runs = boxes.length / 4;
  if (bounds.length < runs) bounds = new Float64Array(runs * 2);
  let nearest = 0;
  for (let r = 0; r < runs; r += 1) {
    const dx = Math.max(boxes[r * 4]! - x, 0, x - boxes[r * 4 + 2]!);
    const dz = Math.max(boxes[r * 4 + 1]! - z, 0, z - boxes[r * 4 + 3]!);
    // NaN (a box over non-finite points) compares false: such a run is never skipped.
    const d = Math.sqrt(dx * dx + dz * dz);
    bounds[r] = Number.isNaN(d) ? -Infinity : d;
    if (bounds[r]! < bounds[nearest]!) nearest = r;
  }
  let best = Infinity;
  const visitRun = (r: number): void => {
    const end = Math.min(n, (r + 1) * run);
    for (let k = r * run; k < end; k += 1) best = visit(k);
  };
  visitRun(nearest);
  for (let r = 0; r < runs; r += 1) {
    if (r !== nearest && !(bounds[r]! > best + BOUND_SLACK_M)) visitRun(r);
  }
};
