// `meter-horizon` — the auto-exposure meter covers a band of view angles
// around the horizon, not the frame's lower 60%. A portrait phone frame puts
// the horizon a quarter of the way down, so the fixed band metered only the
// water under the camera: with the darker `water-body` water the exposure
// rose to its +0.7 EV clamp and the sky blew out to grey (reports/gfx/sky3).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { EXPOSURE_METER_TOP, METER_BAND_DEG, meterBand, meteringWeight } from '../postFxMath';

const DEG = Math.PI / 180;

/** A camera `height` m up, pitched `pitchDeg` (negative = down), vertical fov `fovDeg`, aspect w/h. */
const camera = (pitchDeg: number, fovDeg: number, aspect: number, height = 3, yawDeg = 30) => {
  const eye = new Float32Array([5, height, -2]);
  const f = [Math.cos(pitchDeg * DEG) * Math.sin(yawDeg * DEG), Math.sin(pitchDeg * DEG), Math.cos(pitchDeg * DEG) * Math.cos(yawDeg * DEG)];
  const centre = new Float32Array([eye[0]! + f[0]!, eye[1]! + f[1]!, eye[2]! + f[2]!]);
  const view = mat4LookAt(mat4(), eye, centre, new Float32Array([0, 1, 0]));
  const proj = mat4Perspective(mat4(), fovDeg * DEG, aspect, 0.1, 5000);
  return { view, viewProj: mat4Multiply(mat4(), proj, view), camPos: eye };
};

/** Where on screen (uv.y, 0 at the top) a ray `deg` above the horizon lands, straight ahead. */
const uvOfAngle = (pitchDeg: number, fovDeg: number, deg: number) =>
  0.5 - 0.5 * Math.tan((deg - pitchDeg) * DEG) / Math.tan((fovDeg / 2) * DEG);

describe('meterBand (meter-horizon)', () => {
  it('spans the angles METER_BAND_DEG names where the horizon sits high, else the fixed band', () => {
    fc.assert(fc.property(
      fc.double({ min: -20, max: 5, noNaN: true }),
      fc.double({ min: 40, max: 100, noNaN: true }),
      fc.double({ min: 0.4, max: 2.2, noNaN: true }),
      (pitch, fov, aspect) => {
        const c = camera(pitch, fov, aspect);
        const [top, bottom] = meterBand(c.viewProj, c.view, c.camPos);
        const wantTop = Math.min(1, Math.max(0, uvOfAngle(pitch, fov, METER_BAND_DEG[0])));
        const wantBottom = Math.min(1, Math.max(0, uvOfAngle(pitch, fov, METER_BAND_DEG[1])));
        if (wantBottom - wantTop < 0.1 || wantTop >= EXPOSURE_METER_TOP) {
          expect([top, bottom]).toEqual([EXPOSURE_METER_TOP, 1]);
        } else {
          expect(top).toBeCloseTo(wantTop, 4);
          expect(bottom).toBeCloseTo(wantBottom, 4);
        }
      },
    ));
  });

  it('starts the band well above the fixed 0.4 on a portrait phone, so the banks and mid-water count', () => {
    // Portrait 1082 x 2402 at the engine's widest vertical fov, pitched as the
    // phone chase is (its horizon 27% down the frame).
    const c = camera(-14, 58, 1082 / 2402);
    const [top, bottom] = meterBand(c.viewProj, c.view, c.camPos);
    expect(top).toBeLessThan(EXPOSURE_METER_TOP - 0.05);
    expect(bottom).toBeLessThan(0.95);
    expect(bottom - top).toBeGreaterThan(0.3);
  });

  it('keeps the fixed band on a landscape frame with the horizon low', () => {
    // A desktop chase: 16:9, looking a little down, the horizon below 0.4.
    const c = camera(-3, 46.6, 16 / 9);
    expect(meterBand(c.viewProj, c.view, c.camPos)).toEqual([EXPOSURE_METER_TOP, 1]);
  });

  it('falls back to the fixed band for a camera looking straight down or up', () => {
    for (const pitch of [-89, 89]) {
      const c = camera(pitch, 50, 16 / 9);
      expect(meterBand(c.viewProj, c.view, c.camPos)).toEqual([EXPOSURE_METER_TOP, 1]);
    }
  });
});

describe('meteringWeight with a band', () => {
  it('is the fixed band by default and nothing outside a given band', () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (x, y) => {
      expect(meteringWeight([x, y])).toBe(meteringWeight([x, y], EXPOSURE_METER_TOP, 1));
      const w = meteringWeight([x, y], 0.2, 0.6);
      if (y < 0.2 || y > 0.6) expect(w).toBe(0);
      else expect(w).toBeGreaterThanOrEqual(0.1);
    }));
  });
});

describe('luminance.wgsl (meter-horizon)', () => {
  const wgsl = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../passes/luminance.wgsl'), 'utf8');
  it('takes the band from its uniforms, not a constant', () => {
    expect(wgsl).toMatch(/top: f32,\s*bottom: f32,/);
    expect(wgsl).not.toMatch(/const METER_TOP/);
    expect(wgsl).toContain('m.top + cell.y * (m.bottom - m.top)');
  });
});
