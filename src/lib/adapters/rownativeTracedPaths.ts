/**
 * #1567 — sea lines traced here for rownative courses whose files describe no
 * path: Stonehaven Return (175, 181) and Catterline Return (176, 182) carry
 * only a Start and a Finish gate at one harbour. The lines come from the OSM
 * coastline (`scripts/trace-coastal-courses.py`) and stand in as the course's
 * `path` only while upstream has none; a path in the course file wins.
 */
import type { RownativeCourseGeometryInput, RownativeCoursePolygonPoint } from './rownativeGeometry';
import traced from './rownativeTracedPaths.json';

interface TracedCourse {
  readonly path: readonly RownativeCoursePolygonPoint[];
}

const TRACED: Readonly<Record<string, TracedCourse | undefined>> = traced;

/** The traced line for a course id, or undefined when none is kept here. */
export function tracedPathFor(courseId: string): readonly RownativeCoursePolygonPoint[] | undefined {
  return TRACED[courseId]?.path;
}

/** The course with its traced line as `path`, unless it already has one. */
export function withTracedPath<T extends RownativeCourseGeometryInput>(course: T): T {
  if (course.path && course.path.length >= 2) return course;
  const path = tracedPathFor(course.id);
  return path ? { ...course, path: [...path] } : course;
}
