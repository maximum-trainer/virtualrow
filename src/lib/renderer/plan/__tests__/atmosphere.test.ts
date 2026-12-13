import { describe, it, expect } from 'vitest';
import { conditionsToFrameLighting } from '../conditionsLighting';
import { atmosphereLighting, skyModelExposure } from '../atmosphere';

const lum = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
const warmth = ([r, , b]: readonly number[]) => r! / b!;

describe('atmosphereLighting (#893 FR1, FR2)', () => {
  it('keeps the brightness of each preset sky colour on a clear day and takes its hue from the sky model', () => {
    const midday = conditionsToFrameLighting('midday');
    const sky = atmosphereLighting(midday);
    expect(lum(sky.skyZenith)).toBeCloseTo(lum(midday.skyZenith), 3);
    expect(lum(sky.skyHorizonWarm)).toBeCloseTo(lum(midday.skyHorizonWarm), 3);
    expect(lum(sky.skyHorizonCool)).toBeCloseTo(lum(midday.skyHorizonCool), 3);
    // Rayleigh: the zenith is bluer than it is red.
    expect(sky.skyZenith[2]).toBeGreaterThan(sky.skyZenith[0]);
  });

  it('warms the horizon under a low sun, more than at midday', () => {
    const midday = atmosphereLighting(conditionsToFrameLighting('midday'));
    const golden = atmosphereLighting(conditionsToFrameLighting('golden'));
    expect(warmth(golden.skyHorizonWarm)).toBeGreaterThan(warmth(midday.skyHorizonWarm));
    // And the horizon toward the sun is warmer than the one away from it.
    expect(warmth(golden.skyHorizonWarm)).toBeGreaterThan(warmth(golden.skyHorizonCool));
  });

  it('leaves an overcast sky to its preset grey', () => {
    const overcast = conditionsToFrameLighting('overcast');
    const sky = atmosphereLighting(overcast);
    expect(sky.skyZenith).toEqual(overcast.skyZenith);
    expect(sky.skyHorizonCool).toEqual(overcast.skyHorizonCool);
    expect(sky.skyHorizonWarm).toEqual(overcast.skyHorizonWarm);
  });

  it('changes nothing else about the conditions', () => {
    const dusk = conditionsToFrameLighting('dusk');
    const sky = atmosphereLighting(dusk);
    expect({ ...sky, skyZenith: 0, skyHorizonCool: 0, skyHorizonWarm: 0 }).toEqual({
      ...dusk,
      skyZenith: 0,
      skyHorizonCool: 0,
      skyHorizonWarm: 0,
    });
  });
});

describe('skyModelExposure (#893 FR1)', () => {
  it('scales the model so its zenith matches the preset zenith, and fades with cloud', () => {
    const midday = conditionsToFrameLighting('midday');
    const { scale, clearSky } = skyModelExposure(midday);
    expect(scale).toBeGreaterThan(0);
    expect(clearSky).toBe(1);
    expect(skyModelExposure(conditionsToFrameLighting('overcast')).clearSky).toBe(0);
  });
});
