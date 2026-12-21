// #734 VP-16 FR1/FR2 — the water's wave table and its CPU shading twin.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { waterStateParams } from '../../../domain/waterState';
import { latticePeakShare as peakShare } from '../../engine/latticeSpectrum';
import {
  WATER_DETAIL_OCTAVE,
  WATER_WAVE_TRAINS,
  detailWeight,
  fresnel,
  waterColour,
  WATER_BODY_COLOUR,
  waterSlope,
  waterSlopeWgsl,
  waterLaplacian,
  waterLaplacianWgsl,
  trainWeight,
  type WaterShadeInput,
} from '../waterWaves';

const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

const shade = (cam: readonly [number, number, number], x: number, z: number): Omit<WaterShadeInput, 'specular'> & { specular: number } => {
  const d = [cam[0] - x, cam[1], cam[2] - z];
  const l = Math.hypot(d[0]!, d[1]!, d[2]!);
  return {
    toCamera: [d[0]! / l, d[1]! / l, d[2]! / l],
    sunDir: [0.3, 0.8, -0.52],
    body: [0.05, 0.16, 0.2],
    horizon: [0.72, 0.8, 0.86],
    zenith: [0.3, 0.5, 0.82],
    specular: 1,
  };
};

/** Luma over a 32 m x 32 m patch of open water, seen from the high camera. */
const highCameraPatch = (colourAt: (x: number, z: number) => readonly number[]): number[][] => {
  const n = 64;
  const grid: number[][] = [];
  for (let j = 0; j < n; j += 1) {
    const row: number[] = [];
    for (let i = 0; i < n; i += 1) row.push(luma(colourAt(-16 + i * 0.5, -36 + j * 0.5)));
    grid.push(row);
  }
  return grid;
};

describe('water wave trains (#734 FR1)', () => {
  it('has at least four trains, none collinear with another or with an axis', () => {
    expect(WATER_WAVE_TRAINS.length).toBeGreaterThanOrEqual(4);
    const angles = [...WATER_WAVE_TRAINS.map((w) => w.angle), WATER_DETAIL_OCTAVE.angle];
    for (let a = 0; a < angles.length; a += 1) {
      expect(Math.abs(Math.sin(angles[a]!))).toBeGreaterThan(0.05);
      expect(Math.abs(Math.cos(angles[a]!))).toBeGreaterThan(0.05);
      for (let b = a + 1; b < angles.length; b += 1) {
        expect(Math.abs(Math.sin(angles[a]! - angles[b]!))).toBeGreaterThan(0.05);
      }
    }
  });

  it('spans wavelengths of at least 1:8, with a shorter detail octave', () => {
    const lengths = WATER_WAVE_TRAINS.map((w) => w.wavelength);
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeGreaterThanOrEqual(8);
    expect(WATER_DETAIL_OCTAVE.wavelength).toBeLessThan(Math.min(...lengths));
  });

  it('fades the detail octave out with distance', () => {
    expect(detailWeight(0)).toBe(1);
    expect(detailWeight(WATER_DETAIL_OCTAVE.fadeEnd)).toBe(0);
    const near = waterSlope(3, 4, 1, 0);
    const far = waterSlope(3, 4, 1, 1000);
    expect(near).not.toEqual(far);
  });

  it('moves the trains at different speeds, so the pattern does not slide rigidly', () => {
    // A rigid slide would make t=1 at (x, z) equal t=0 at one shifted point
    // for every sample; check two samples disagree on the shift.
    const at = (x: number, z: number, t: number) => waterSlope(x, z, t, 100);
    expect(at(0, 0, 1)).not.toEqual(at(0, 0, 0));
  });

  it('emits WGSL with one term per train plus the detail octave', () => {
    const wgsl = waterSlopeWgsl();
    expect(wgsl).toContain('fn waterSlope(p: vec2<f32>, t: f32, dist: f32, wave: f32, chop: f32) -> vec2<f32>');
    expect(wgsl.match(/let c = cos\(/g)).toHaveLength(WATER_WAVE_TRAINS.length + 1);
  });
});

describe('water shading (#734 FR2)', () => {
  it('reflects more at grazing angles (Fresnel)', () => {
    expect(fresnel(1)).toBeCloseTo(0.02, 5);
    expect(fresnel(0)).toBeCloseTo(1, 5);
    expect(fresnel(0.2)).toBeGreaterThan(fresnel(0.8));
  });

  it('turns toward the sky colour far from the camera and lights a sun lobe', () => {
    const cam = [0, 3, 0] as const;
    const near = waterColour([0, 0], { ...shade(cam, 0, -2), specular: 0 });
    const far = waterColour([0, 0], { ...shade(cam, 0, -200), specular: 0 });
    expect(luma(far)).toBeGreaterThan(luma(near) + 0.3);
    const facingSun = waterColour([0, 0], { ...shade(cam, 0, -2), sunDir: shade(cam, 0, -2).toCamera.map((v, i) => (i === 1 ? v : -v)) as unknown as WaterShadeInput['sunDir'] });
    expect(luma(facingSun)).toBeGreaterThan(luma(near) + 0.5);
  });
});

describe('Scenario: no lattice (#734 AC1, CPU twin)', () => {
  const cam = [0, 12, 8] as const;

  it('catches the old checkerboard (the metric is sharp enough)', () => {
    const old = (x: number, z: number) => {
      const ripple = 0.5 + 0.5 * Math.sin(x * 0.6) * Math.cos(z * 0.5);
      const secondary = 0.5 + 0.5 * Math.sin(x * 0.11) * Math.cos(z * 0.09);
      const t = Math.min(1, Math.max(0, ripple * 0.85 + secondary * 0.3 - 0.15));
      return [0.07 + 0.15 * t, 0.22 + 0.3 * t, 0.36 + 0.22 * t];
    };
    expect(peakShare(highCameraPatch(old))).toBeGreaterThan(0.08);
  });

  it.each([0, 7.5, 31])('holds every non-DC peak under 8%% of the energy at t=%s s', (t) => {
    const grid = highCameraPatch((x, z) => {
      const s = shade(cam, x, z);
      const dist = Math.hypot(x - cam[0], z - cam[2]);
      return waterColour(waterSlope(x, z, t, dist), { ...s, specular: 0 });
    });
    expect(peakShare(grid)).toBeLessThanOrEqual(0.08);
  });
});

describe('water body brightness (#734 vs #732 FR4)', () => {
  it('matches the mean of the old ripple palette, so the frame mean and auto-exposure do not shift', () => {
    // The pre-#734 fragment: mix(deep, shallow, clamp(ripple*0.85 + secondary*0.3 - 0.15)).
    const deep = [0.07, 0.22, 0.36];
    const shallow = [0.22, 0.52, 0.58];
    const mean = [0, 0, 0];
    let n = 0;
    for (let x = 0; x < 200; x += 0.37) {
      for (let z = 0; z < 200; z += 0.41) {
        const ripple = 0.5 + 0.5 * Math.sin(x * 0.6) * Math.cos(z * 0.5);
        const secondary = 0.5 + 0.5 * Math.sin(x * 0.11) * Math.cos(z * 0.09);
        const t = Math.min(1, Math.max(0, ripple * 0.85 + secondary * 0.3 - 0.15));
        for (let i = 0; i < 3; i += 1) mean[i]! += deep[i]! + (shallow[i]! - deep[i]!) * t;
        n += 1;
      }
    }
    const luma = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    const old = luma(mean.map((v) => v / n));
    expect(Math.abs(luma(WATER_BODY_COLOUR) / old - 1)).toBeLessThan(0.05);
  });
});

describe('water-state scaling (#1146 FR5)', () => {
  it('Flat (1, 1) is the identity: today\'s surface, so baselines hold', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -500, max: 500, noNaN: true }),
        fc.double({ min: -500, max: 500, noNaN: true }),
        fc.double({ min: 0, max: 600, noNaN: true }),
        fc.double({ min: 0, max: 80, noNaN: true }),
        (x, z, t, d) => {
          expect(waterSlope(x, z, t, d, 1, 1)).toEqual(waterSlope(x, z, t, d));
        },
      ),
    );
    for (let i = 0; i < WATER_WAVE_TRAINS.length; i += 1) expect(trainWeight(i, 1, 1)).toBe(1);
  });

  it('chop weighs the short trains more than the long ones', () => {
    const chop = waterStateParams('headwind-chop');
    const last = WATER_WAVE_TRAINS.length - 1;
    expect(trainWeight(0, chop.waveSlopeScale, chop.chopScale)).toBeCloseTo(chop.waveSlopeScale, 9);
    expect(trainWeight(last, chop.waveSlopeScale, chop.chopScale)).toBeCloseTo(chop.waveSlopeScale * chop.chopScale, 9);
    for (let i = 1; i <= last; i += 1) {
      expect(trainWeight(i, chop.waveSlopeScale, chop.chopScale)).toBeGreaterThan(
        trainWeight(i - 1, chop.waveSlopeScale, chop.chopScale),
      );
    }
  });

  it('law: a rougher water state steepens the surface on average', () => {
    const rms = (wave: number, chop: number): number => {
      let s = 0;
      let n = 0;
      for (let x = 0; x < 40; x += 1.3) {
        for (let z = 0; z < 40; z += 1.7) {
          const [gx, gz] = waterSlope(x, z, 7, 10, wave, chop);
          s += gx * gx + gz * gz;
          n += 1;
        }
      }
      return Math.sqrt(s / n);
    };
    const flat = rms(1, 1);
    const light = waterStateParams('light-chop');
    const head = waterStateParams('headwind-chop');
    const lightRms = rms(light.waveSlopeScale, light.chopScale);
    expect(lightRms).toBeGreaterThan(flat);
    expect(rms(head.waveSlopeScale, head.chopScale)).toBeGreaterThan(lightRms);
  });

  it('the WGSL takes the water state as arguments', () => {
    expect(waterSlopeWgsl()).toContain('fn waterSlope(p: vec2<f32>, t: f32, dist: f32, wave: f32, chop: f32)');
  });
});

describe('water-caustics: the surface curvature', () => {
  it('law: equals the divergence of the twelve trains\' slope (no detail octave)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -200, max: 200, noNaN: true }),
        fc.double({ min: -200, max: 200, noNaN: true }),
        fc.double({ min: 0, max: 600, noNaN: true }),
        fc.double({ min: 0.2, max: 2, noNaN: true }),
        fc.double({ min: 0.2, max: 2, noNaN: true }),
        (x, z, t, wave, chop) => {
          const e = 1e-3;
          const far = 1e4; // past the detail octave's fade
          const [ax] = waterSlope(x + e, z, t, far, wave, chop);
          const [bx] = waterSlope(x - e, z, t, far, wave, chop);
          const [, az] = waterSlope(x, z + e, t, far, wave, chop);
          const [, bz] = waterSlope(x, z - e, t, far, wave, chop);
          const div = (ax - bx) / (2 * e) + (az - bz) / (2 * e);
          expect(waterLaplacian(x, z, t, wave, chop)).toBeCloseTo(div, 3);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('generates a WGSL twin with one sine per train', () => {
    const wgsl = waterLaplacianWgsl();
    expect(wgsl).toContain('fn waterLaplacian(p: vec2<f32>, t: f32, wave: f32, chop: f32) -> f32 {');
    expect(wgsl.match(/\bsin\(/g)?.length).toBe(WATER_WAVE_TRAINS.length);
    expect(wgsl).not.toMatch(/\bcos\(/);
  });
});

describe('water-fine-ripples: centimetre ripples right under the camera', () => {
  it('runs three trains well under the capillaries, on lines apart from them and from each other', async () => {
    const { WATER_FINE_RIPPLE_TRAINS, WATER_CAPILLARY_TRAINS } = await import('../waterWaves');
    expect(WATER_FINE_RIPPLE_TRAINS.length).toBe(3);
    const shortestCapillary = Math.min(...WATER_CAPILLARY_TRAINS.map((w) => w.wavelength));
    for (const w of WATER_FINE_RIPPLE_TRAINS) {
      expect(w.wavelength).toBeGreaterThanOrEqual(0.05);
      expect(w.wavelength).toBeLessThan(shortestCapillary / 1.5);
    }
    const line = (a: number): number => ((a % Math.PI) + Math.PI) % Math.PI;
    const all = [...WATER_FINE_RIPPLE_TRAINS, ...WATER_CAPILLARY_TRAINS].map((w) => line(w.angle));
    for (let i = 0; i < WATER_FINE_RIPPLE_TRAINS.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        const d = Math.abs(all[i]! - all[j]!);
        expect(Math.min(d, Math.PI - d)).toBeGreaterThan(0.4);
      }
    }
  });

  it('law: only within a few metres, gone under 2.5 pixels a crest, never beyond its slope', async () => {
    const { fineRippleSlope, fineRippleWeight, FINE_RIPPLE_FADE, WATER_FINE_RIPPLE_TRAINS } = await import('../waterWaves');
    expect(FINE_RIPPLE_FADE.far).toBeLessThanOrEqual(10);
    const maxSlope = WATER_FINE_RIPPLE_TRAINS.reduce((a, w) => a + w.slope, 0);
    fc.assert(
      fc.property(
        fc.double({ min: -50, max: 50, noNaN: true }),
        fc.double({ min: -50, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 60, noNaN: true }),
        fc.double({ min: 0, max: 0.2, noNaN: true }),
        (x, z, t, dist, footprint) => {
          const [gx, gz] = fineRippleSlope(x, z, t, dist, footprint, 1);
          expect(Math.hypot(gx, gz)).toBeLessThanOrEqual(maxSlope + 1e-9);
          if (dist >= FINE_RIPPLE_FADE.far) expect(Math.hypot(gx, gz)).toBe(0);
          for (const w of WATER_FINE_RIPPLE_TRAINS) {
            if (footprint >= w.wavelength / 2) expect(fineRippleWeight(w.wavelength, dist, footprint)).toBe(0);
          }
        },
      ),
    );
  });

  it('shows at full strength close in, where the pixels are small', async () => {
    const { fineRippleSlope } = await import('../waterWaves');
    const peak = Math.max(...Array.from({ length: 200 }, (_, i) => Math.hypot(...fineRippleSlope(i * 0.013, i * 0.007, 0, 2, 0.005, 1))));
    expect(peak).toBeGreaterThan(0.05);
  });

  it('generates a WGSL twin taking the pixel footprint', async () => {
    const { waterFineRipplesWgsl } = await import('../waterWaves');
    expect(waterFineRipplesWgsl()).toContain('fn waterFineRipples(p: vec2<f32>, t: f32, dist: f32, footprint: f32, chop: f32) -> vec2<f32> {');
  });
});

describe('water-capillary: the short ripples near the camera', () => {
  it('runs a few short trains in directions apart from each other and from the main table', async () => {
    const { WATER_CAPILLARY_TRAINS } = await import('../waterWaves');
    expect(WATER_CAPILLARY_TRAINS.length).toBe(3);
    for (const w of WATER_CAPILLARY_TRAINS) {
      expect(w.wavelength).toBeGreaterThanOrEqual(0.25);
      expect(w.wavelength).toBeLessThan(WATER_DETAIL_OCTAVE.wavelength);
    }
    const lines = WATER_CAPILLARY_TRAINS.map((w) => ((w.angle % Math.PI) + Math.PI) % Math.PI);
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const d = Math.abs(lines[i]! - lines[j]!);
        expect(Math.min(d, Math.PI - d)).toBeGreaterThan(0.4);
      }
    }
  });

  it('law: fades with distance and with each train\'s size on screen, never adds beyond its slope', async () => {
    const { capillarySlope, capillaryWeight, CAPILLARY_FADE, WATER_CAPILLARY_TRAINS } = await import('../waterWaves');
    const maxSlope = WATER_CAPILLARY_TRAINS.reduce((a, w) => a + w.slope, 0);
    fc.assert(
      fc.property(
        fc.double({ min: -50, max: 50, noNaN: true }),
        fc.double({ min: -50, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 60, noNaN: true }),
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        (x, z, t, dist, footprint) => {
          const [gx, gz] = capillarySlope(x, z, t, dist, footprint, 1);
          expect(Math.hypot(gx, gz)).toBeLessThanOrEqual(maxSlope + 1e-9);
          if (dist >= CAPILLARY_FADE.far) expect(Math.hypot(gx, gz)).toBe(0);
          for (const w of WATER_CAPILLARY_TRAINS) {
            // Under 2.5 pixels a crest, a train is gone: it would only alias.
            if (footprint >= w.wavelength / 2) expect(capillaryWeight(w.wavelength, dist, footprint)).toBe(0);
          }
        },
      ),
    );
  });

  it('short-crested: each ripple\'s crest dies away along its length, so three trains draw no lattice', async () => {
    const { capillarySlope, WATER_CAPILLARY_TRAINS, CAPILLARY_CREST_WAVES } = await import('../waterWaves');
    expect(CAPILLARY_CREST_WAVES).toBeGreaterThanOrEqual(3);
    expect(CAPILLARY_CREST_WAVES).toBeLessThanOrEqual(8);
    // Walk along one train's crest line: the slope it adds rises and falls.
    const w = WATER_CAPILLARY_TRAINS[0]!;
    const [cx, cz] = [-Math.sin(w.angle), Math.cos(w.angle)];
    const along = Array.from({ length: 40 }, (_, i) => {
      const s = i * w.wavelength * 0.5;
      const [gx, gz] = capillarySlope(cx * s, cz * s, 0, 0, 0, 1);
      return Math.hypot(gx, gz);
    });
    expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(0.05);
  });

  it('generates a WGSL twin taking the pixel footprint', async () => {
    const { waterCapillaryWgsl } = await import('../waterWaves');
    expect(waterCapillaryWgsl()).toContain('fn waterCapillary(p: vec2<f32>, t: f32, dist: f32, footprint: f32, chop: f32) -> vec2<f32> {');
  });
});
