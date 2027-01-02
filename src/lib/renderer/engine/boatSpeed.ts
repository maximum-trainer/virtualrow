export interface SpeedClock {
  lastSpeedTime: number;
  lastDistanceMeters: number;
}

/**
 * Metres per second since the last sample while the boat is under way; 0 while held, finished or
 * stopped. Always takes the new sample, so a pause does not average over the gap.
 */
export const measureBoatSpeed = (
  clock: SpeedClock,
  sample: { readonly time: number; readonly distanceMeters: number; readonly rowing: boolean },
): number => {
  let speed = 0;
  if (sample.rowing && clock.lastSpeedTime >= 0) {
    speed = Math.max(
      0,
      (sample.distanceMeters - clock.lastDistanceMeters) /
        Math.max(1e-3, sample.time - clock.lastSpeedTime),
    );
  }
  clock.lastDistanceMeters = sample.distanceMeters;
  clock.lastSpeedTime = sample.time;
  return speed;
};
