import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEGENERATE_CHAIN_FLOOR_M,
  DEGENERATE_CHAIN_LENGTH_M,
  isDegenerateGateChain,
  resolveCourseGeometry,
  RownativeGeometryUnavailableError,
  type RownativeCourseGeometryInput,
} from '../lib/adapters/rownativeGeometry';
import { polylineLengthMeters } from '../lib/utils/coordinateUtils';

/**
 * #1567: the nightly landscape bake refused course 150 (Thyro Oefenbaantje,
 * a 200 m practice stretch whose Start and Finish gates sit 223 m apart) as
 * though it started and finished in the same place. A short straight course
 * is still a course; only gates that overlap their own width go nowhere.
 * Fixtures are the live rownative/courses files of 2026-12-27.
 */

const fixture = (id: string): RownativeCourseGeometryInput =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'rownative', `${id}.json`), 'utf8')) as RownativeCourseGeometryInput;

describe('short straight courses versus out-and-backs (#1567)', () => {
  it('imports course 150, a 200 m sprint stretch, as a gate chain', async () => {
    const resolved = await resolveCourseGeometry(fixture('150'));
    expect(resolved.source).toBe('gate-chain');
    const length = polylineLengthMeters(resolved.coordinates);
    expect(length).toBeGreaterThan(200);
    expect(length).toBeLessThan(250);
  });

  it.each(['175', '176'])('still refuses out-and-back course %s, whose gates overlap', async (id) => {
    await expect(resolveCourseGeometry(fixture(id))).rejects.toBeInstanceOf(RownativeGeometryUnavailableError);
  });
});

describe('isDegenerateGateChain (#1567)', () => {
  const gate = (extentMeters: number) => ({ name: 'g', order: 0, center: { lat: 0, lng: 0 }, extentMeters });

  it('never calls a chain of 300 m or more degenerate, however wide the gates', () => {
    expect(isDegenerateGateChain(DEGENERATE_CHAIN_LENGTH_M, [gate(1000)])).toBe(false);
  });

  it('calls a chain under the floor degenerate even with narrow gates', () => {
    expect(isDegenerateGateChain(DEGENERATE_CHAIN_FLOOR_M - 1, [gate(5)])).toBe(true);
  });

  it('keeps a short chain longer than its widest gate', () => {
    expect(isDegenerateGateChain(223, [gate(61), gate(58)])).toBe(false);
    expect(isDegenerateGateChain(223, [gate(61), gate(224)])).toBe(true);
  });
});
