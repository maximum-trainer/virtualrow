import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { sceneryStatusOf, type BundleIndexEntry } from '../lib/domain/sceneryStatus';

const entry = (over: Partial<BundleIndexEntry> = {}): BundleIndexEntry => ({
  waterway: true,
  landscape: true,
  elevation: true,
  ...over,
});

describe('sceneryStatusOf (route status on the map)', () => {
  it('calls a course with baked map data and hills real-world', () => {
    const status = sceneryStatusOf(entry());
    expect(status.kind).toBe('real-world');
    expect(status.label).toBe('Real-world scenery');
    expect(status.details).toContain('Course line follows the traced river');
  });

  it('calls a course whose hills are missing partly real-world, and says they load live', () => {
    const status = sceneryStatusOf(entry({ elevation: false }));
    expect(status.kind).toBe('partial');
    expect(status.label).toBe('Partly real-world');
    expect(status.details).toContain('Hills load live when you start');
  });

  it('calls a course with no map layers but a traced line partly real-world', () => {
    expect(sceneryStatusOf(entry({ landscape: false, elevation: false })).kind).toBe('partial');
  });

  it('calls a course with no bundle generic', () => {
    const status = sceneryStatusOf(undefined);
    expect(status.kind).toBe('generic');
    expect(status.label).toBe('Generic scenery');
  });

  it('describes a course without a traced river as following its gates', () => {
    expect(sceneryStatusOf(entry({ waterway: false })).details).toContain(
      'Course line runs straight between the gates',
    );
  });

  it('law: real-world exactly when map layers and hills are both baked', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (waterway, landscape, elevation) => {
        const { kind } = sceneryStatusOf({ waterway, landscape, elevation });
        expect(kind === 'real-world').toBe(landscape && elevation);
        expect(kind === 'generic').toBe(!waterway && !landscape && !elevation);
      }),
    );
  });

  it('law: the summary always names the status in plain words', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (waterway, landscape, elevation) => {
        const status = sceneryStatusOf({ waterway, landscape, elevation });
        expect(status.summary.length).toBeGreaterThan(0);
        expect(status.details.length).toBeGreaterThan(0);
      }),
    );
  });
});
