/**
 * #893 FR3 — where the sun stands for a moment and a place, from NOAA's
 * general solar position equations (fractional-year series for the equation
 * of time and the declination). Pure and deterministic: the same route at
 * the same timestamp always gets the same light. Accurate to a few tenths of
 * a degree, ignoring atmospheric refraction.
 */
import type { Vec3 } from '../engine/postFxMath';

const RAD = Math.PI / 180;

export interface SunPosition {
  /** Degrees above the horizon; negative below it. */
  elevationDeg: number;
  /** Degrees clockwise from north. */
  azimuthDeg: number;
}

const dayOfYear = (date: Date): number => {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.floor((date.getTime() - start) / 86_400_000) + 1;
};

const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** The sun for `date` (any time zone; read as UTC) at `latDeg`, `lngDeg` (east positive). */
export const sunPositionFor = (date: Date, latDeg: number, lngDeg: number): SunPosition => {
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const daysInYear = isLeap(date.getUTCFullYear()) ? 366 : 365;
  const g = ((2 * Math.PI) / daysInYear) * (dayOfYear(date) - 1 + (hours - 12) / 24);
  const eqTimeMin =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const trueSolarMin = hours * 60 + eqTimeMin + 4 * lngDeg;
  const hourAngle = (trueSolarMin / 4 - 180) * RAD;
  const lat = latDeg * RAD;
  const cosZenith = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const elevationDeg = 90 - Math.acos(Math.max(-1, Math.min(1, cosZenith))) / RAD;
  const azimuthDeg =
    ((Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / RAD + 180) % 360 + 360) % 360;
  return { elevationDeg, azimuthDeg };
};

/** Towards the sun in the engine's world: north is -z, east +x, up +y. */
export const sunDirFor = (date: Date, latDeg: number, lngDeg: number): Vec3 => {
  const { elevationDeg, azimuthDeg } = sunPositionFor(date, latDeg, lngDeg);
  const el = elevationDeg * RAD;
  const az = azimuthDeg * RAD;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
};
