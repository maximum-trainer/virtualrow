// #1761 / #1762 — the nightly live check of the activity-field write: the
// definition it sends is the app's, and the leg against a fake intervals.icu.
import { describe, expect, it } from 'vitest';
import { activityFieldDefinition } from '../lib/domain/activityEstimates';
import {
  CONTRACT_FIELD_CODE,
  CONTRACT_FIELD_DEFINITION,
  runActivityFieldsContract,
  // @ts-expect-error — plain .mjs script module, no type declarations.
} from '../../scripts/activity-fields-contract.mjs';

function fakeIntervals(opts: { dropUnknownFields?: boolean; defined?: boolean } = {}) {
  const items: unknown[] = opts.defined ? [CONTRACT_FIELD_DEFINITION] : [];
  const activity: Record<string, unknown> = { id: 'i1' };
  const calls: string[] = [];
  const athlete = async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path}`);
    if (method === 'POST') items.push(body);
    return method === 'GET' ? items : body;
  };
  const activityCall = async (method: string, _id: string, body?: Record<string, number>) => {
    calls.push(`${method} activity`);
    if (method === 'PUT' && body) {
      const known = items.length > 0 || !opts.dropUnknownFields;
      if (known) Object.assign(activity, body);
    }
    return activity;
  };
  return { athlete, activity: activityCall, calls };
}

describe('activity fields contract (#1761 / #1762)', () => {
  it('sends the definition the app builds for VO2max', () => {
    // The VO2max estimate as #1761 builds it (rowVo2max.vo2maxActivityEstimate).
    const estimate = { field: 'VirtualRowVO2max', label: 'VO2max', value: 52.3, unit: 'ml/kg/min', decimals: 1, method: 'Concept2 formula' };
    expect(CONTRACT_FIELD_DEFINITION).toEqual(activityFieldDefinition(estimate));
    expect(CONTRACT_FIELD_CODE).toBe(estimate.field);
  });

  it('defines a missing field, writes the value and reads it back', async () => {
    const fake = fakeIntervals({ dropUnknownFields: true });
    expect(await runActivityFieldsContract({ ...fake, activityId: 'i1' })).toEqual([]);
    expect(fake.calls).toEqual(['GET /custom-item', 'POST /custom-item', 'PUT activity', 'GET activity']);
  });

  it('does not define the field twice', async () => {
    const fake = fakeIntervals({ defined: true });
    await runActivityFieldsContract({ ...fake, activityId: 'i1' });
    expect(fake.calls).not.toContain('POST /custom-item');
  });

  it('reports a value intervals.icu did not keep', async () => {
    const fake = fakeIntervals();
    const dropping = { ...fake, activity: async () => ({ id: 'i1' }) };
    expect(await runActivityFieldsContract({ ...dropping, activityId: 'i1' })).toEqual([
      'VirtualRowVO2max read back as undefined, expected 52.3',
    ]);
  });
});
