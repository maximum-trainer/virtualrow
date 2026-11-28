import { describe, it, expect } from 'vitest';
import { sunDirFor, sunPositionFor } from '../solarPosition';

/**
 * #893 FR3 / AC1 — the sun from a timestamp and a place (NOAA's general
 * solar position equations), held against what the geometry of the sky
 * fixes: at solar noon on a solstice the sun stands 90 - |lat| ± 23.44°.
 */

const noonElevation = (day: string, lat: number, lng: number): { elevationDeg: number; azimuthDeg: number } => {
  // The day's highest sun, sampled every minute (UTC).
  let best = { elevationDeg: -90, azimuthDeg: 0 };
  const start = Date.parse(`${day}T00:00:00Z`);
  for (let m = 0; m < 24 * 60; m += 1) {
    const p = sunPositionFor(new Date(start + m * 60_000), lat, lng);
    if (p.elevationDeg > best.elevationDeg) best = p;
  }
  return best;
};

describe('sunPositionFor (#893 FR3, AC1)', () => {
  it('stands 90 - lat + 23.44 degrees high at solar noon on the June solstice in London', () => {
    const noon = noonElevation('2024-06-20', 51.5, -0.12);
    expect(noon.elevationDeg).toBeGreaterThan(90 - 51.5 + 23.44 - 0.5);
    expect(noon.elevationDeg).toBeLessThan(90 - 51.5 + 23.44 + 0.5);
    // Due south at noon in the northern mid-latitudes.
    expect(Math.abs(noon.azimuthDeg - 180)).toBeLessThan(2);
  });

  it('stands 90 - |lat| + 23.44 degrees high at noon on the December solstice in Sydney, to the north', () => {
    const noon = noonElevation('2024-12-21', -33.87, 151.21);
    expect(noon.elevationDeg).toBeGreaterThan(90 - 33.87 + 23.44 - 0.5);
    expect(noon.elevationDeg).toBeLessThan(90 - 33.87 + 23.44 + 0.5);
    expect(Math.min(noon.azimuthDeg, 360 - noon.azimuthDeg)).toBeLessThan(2);
  });

  it('is low in London at the December solstice noon and below the horizon at midnight', () => {
    const noon = noonElevation('2024-12-21', 51.5, -0.12);
    expect(noon.elevationDeg).toBeGreaterThan(90 - 51.5 - 23.44 - 0.5);
    expect(noon.elevationDeg).toBeLessThan(90 - 51.5 - 23.44 + 0.5);
    expect(sunPositionFor(new Date('2024-06-20T00:00:00Z'), 51.5, -0.12).elevationDeg).toBeLessThan(0);
  });

  it('rises in the east and sets in the west at the equinox', () => {
    const morning = sunPositionFor(new Date('2024-03-20T07:00:00Z'), 0, 0);
    const evening = sunPositionFor(new Date('2024-03-20T17:00:00Z'), 0, 0);
    expect(morning.elevationDeg).toBeGreaterThan(0);
    expect(Math.abs(morning.azimuthDeg - 90)).toBeLessThan(3);
    expect(Math.abs(evening.azimuthDeg - 270)).toBeLessThan(3);
  });

  it('follows the clock round the world: noon in Boston is five hours after noon in Greenwich', () => {
    const greenwich = noonElevation('2024-06-20', 42.36, 0);
    const boston = noonElevation('2024-06-20', 42.36, -71.06);
    expect(Math.abs(greenwich.elevationDeg - boston.elevationDeg)).toBeLessThan(0.2);
  });
});

describe('sunDirFor (#893 FR3)', () => {
  it('points at the sun in the engine world: north is -z, east +x, up +y', () => {
    // Equinox morning on the equator: the sun is low in the east.
    const [x, y, z] = sunDirFor(new Date('2024-03-20T07:00:00Z'), 0, 0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
    expect(x).toBeGreaterThan(0.9);
    expect(y).toBeGreaterThan(0);
    expect(Math.abs(z)).toBeLessThan(0.1);
    // London midsummer noon: high, and to the south (+z).
    const [, ny, nz] = sunDirFor(new Date('2024-06-20T12:00:00Z'), 51.5, -0.12);
    expect(ny).toBeGreaterThan(0.85);
    expect(nz).toBeGreaterThan(0.3);
  });

  it('is the same for the same moment and place (deterministic)', () => {
    const at = new Date('2025-09-14T16:20:00Z');
    expect(sunDirFor(at, 47.37, 8.54)).toEqual(sunDirFor(at, 47.37, 8.54));
  });
});
