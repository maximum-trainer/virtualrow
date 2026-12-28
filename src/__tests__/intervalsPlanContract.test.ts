// #1674 AC9 — the nightly live check of the training-plan push: its pure
// checker against the recorded fixture, and the whole leg against a fake
// intervals.icu that behaves as the real one did (upsert by external id,
// bulk delete by external id).
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/intervals-icu/training-plan-targets.events.json';
// @ts-expect-error — plain .mjs script module, no type declarations.
import { checkPlanWorkoutDoc, planContractEvents, runPlanContract } from '../../scripts/intervals-plan-contract.mjs';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A fake events API: upserts on external_id, returns the recorded workout_doc per description. */
function fakeIntervals(opts: { duplicateOnRepush?: boolean; ignoreBulkDelete?: boolean } = {}) {
  const docs = new Map(fixture.events.map((e) => [e.description, e.workout_doc]));
  const store = new Map<number, Record<string, unknown>>();
  let next = 1;
  const calls: string[] = [];
  const request = async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path.split('?')[0]}`);
    if (method === 'POST' && path.startsWith('/events/bulk')) {
      return (body as Record<string, unknown>[]).map((e) => {
        const existing = [...store.values()].find((s) => s['external_id'] === e['external_id']);
        const id = existing && !opts.duplicateOnRepush ? Number(existing['id']) : next++;
        const ev = { ...e, id, workout_doc: docs.get(String(e['description'])) };
        store.set(id, ev);
        return ev;
      });
    }
    if (method === 'GET') return [...store.values()];
    if (method === 'PUT' && path === '/events/bulk-delete') {
      if (opts.ignoreBulkDelete) return { eventsDeleted: 0 };
      const ids = new Set((body as { external_id: string }[]).map((b) => b.external_id));
      for (const [id, e] of store) if (ids.has(String(e['external_id']))) store.delete(id);
      return { eventsDeleted: ids.size };
    }
    if (method === 'DELETE') {
      store.delete(Number(path.split('/').pop()));
      return null;
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { request, store, calls };
}

describe('training-plan contract', () => {
  it('the checker accepts every recorded event against itself and flags a lost target', () => {
    for (const e of fixture.events) expect(checkPlanWorkoutDoc(e, e)).toEqual([]);
    const broken = clone(fixture.events[0]!);
    (broken.workout_doc.steps[0] as Record<string, unknown>)['cadence'] = undefined;
    expect(checkPlanWorkoutDoc(broken, fixture.events[0])).toHaveLength(1);
  });

  it('events carry VirtualRow external ids and the plan tag', () => {
    const events = planContractEvents(fixture, 'cabc', '2027-02-01');
    expect(events).toHaveLength(fixture.events.length);
    expect(events[0]).toMatchObject({ category: 'WORKOUT', type: 'Rowing', external_id: 'vrplan.contract.cabc.w1s1', tags: ['virtualrow-plan', 'vrplan:contract'] });
  });

  it('passes against an API that upserts and bulk-deletes, and cleans up', async () => {
    const api = fakeIntervals();
    const problems = await runPlanContract(fixture, api.request, () => {});
    expect(problems).toEqual([]);
    expect(api.store.size).toBe(0);
    expect(api.calls).toContain('PUT /events/bulk-delete');
  });

  it('fails when a re-push duplicates instead of upserting', async () => {
    const api = fakeIntervals({ duplicateOnRepush: true });
    const problems: string[] = await runPlanContract(fixture, api.request, () => {});
    expect(problems.some((p) => /did not upsert in place/.test(p))).toBe(true);
    expect(api.store.size).toBe(0);
  });

  it('fails when bulk delete leaves events, and still deletes them by id', async () => {
    const api = fakeIntervals({ ignoreBulkDelete: true });
    const problems: string[] = await runPlanContract(fixture, api.request, () => {});
    expect(problems.some((p) => /bulk-delete by external id left/.test(p))).toBe(true);
    expect(api.store.size).toBe(0);
  });
});
