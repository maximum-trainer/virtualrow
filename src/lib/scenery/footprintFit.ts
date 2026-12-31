/** The least box round an outline in scene XZ, for the car parks the map draws. Pure. */

export interface FittedBox {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
}

/**
 * The outline's best box: the least-area box over its own edge directions
 * (exact for a rectangle, a wall's line for an L), turned so `halfWidth` is
 * the long side, as `BuildingSpec.yaw` reads.
 */
export const fitFootprint = (points: readonly (readonly [number, number])[]): FittedBox & { readonly yaw: number } => {
  let best = { ...orientedBox(points, 0), yaw: 0 };
  let bestArea = best.halfWidth * best.halfDepth;
  for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
    const dx = points[a]![0] - points[b]![0];
    const dz = points[a]![1] - points[b]![1];
    if (dx * dx + dz * dz < 1e-6) continue;
    const yaw = Math.atan2(dz, dx);
    const box = orientedBox(points, yaw);
    const area = box.halfWidth * box.halfDepth;
    if (area < bestArea - 1e-9) {
      best = { ...box, yaw };
      bestArea = area;
    }
  }
  const turned = best.halfDepth > best.halfWidth ? { ...best, halfWidth: best.halfDepth, halfDepth: best.halfWidth, yaw: best.yaw + Math.PI / 2 } : best;
  // One yaw per line: (-pi/2, pi/2].
  let yaw = turned.yaw;
  while (yaw > Math.PI / 2) yaw -= Math.PI;
  while (yaw <= -Math.PI / 2) yaw += Math.PI;
  return { ...turned, yaw };
};

/** The smallest box at `yaw` (radians against +X) holding every point. */
export const orientedBox = (points: readonly (readonly [number, number])[], yaw: number): FittedBox => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const [x, z] of points) {
    const u = cos * x + sin * z;
    const v = -sin * x + cos * z;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const uc = (uMin + uMax) / 2;
  const vc = (vMin + vMax) / 2;
  return { x: cos * uc - sin * vc, z: sin * uc + cos * vc, halfWidth: (uMax - uMin) / 2, halfDepth: (vMax - vMin) / 2 };
};
