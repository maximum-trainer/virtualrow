import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  OverpassReplyError,
  overpassElementsOf,
  overpassFailureRemark,
  readOverpassElements,
} from '../lib/adapters/overpassReply';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';

const NODE: OverpassElement = { type: 'node', id: 1, lat: 42.36, lon: -71.08, tags: { place: 'city' } };
const TIMED_OUT = 'runtime error: Query timed out in "query" at line 3 after 41 seconds.';

describe('overpassFailureRemark (#1233 FR1)', () => {
  it.each([
    [TIMED_OUT],
    ['runtime error: Query run out of memory using about 2048 MB of RAM.'],
    ['  Runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout.'],
    ['runtime remark: Timeout reached, results may be incomplete'],
    ['runtime remark: out of memory'],
  ])('reads %j as a failure', (remark) => {
    expect(overpassFailureRemark(remark)).not.toBeNull();
  });

  it.each([[undefined], [null], [42], [''], ['informational'], ['runtime remark: some ways were skipped']])(
    'reads %j as no failure',
    (remark) => {
      expect(overpassFailureRemark(remark)).toBeNull();
    },
  );

  it('law: any remark starting with "runtime error" is a failure, whatever follows', () => {
    fc.assert(
      fc.property(fc.string(), (tail) => {
        expect(overpassFailureRemark(`runtime error${tail}`)).not.toBeNull();
      }),
    );
  });

  it('law: a remark not starting with "runtime" is never a failure', () => {
    fc.assert(
      fc.property(
        fc.string().filter((text) => !/^\s*runtime/i.test(text)),
        (remark) => {
          expect(overpassFailureRemark(remark)).toBeNull();
        },
      ),
    );
  });
});

describe('overpassElementsOf (#1233)', () => {
  it('returns the elements of a plain reply, an empty list for a real empty answer (AC2)', () => {
    expect(overpassElementsOf({ elements: [NODE] })).toEqual([NODE]);
    expect(overpassElementsOf({ elements: [] })).toEqual([]);
    expect(overpassElementsOf({})).toEqual([]);
  });

  it('keeps elements beside an informational remark', () => {
    expect(overpassElementsOf({ elements: [NODE], remark: 'informational' })).toEqual([NODE]);
  });

  it('throws for a timeout remark, with or without elements (a truncated set is not complete)', () => {
    expect(() => overpassElementsOf({ elements: [], remark: TIMED_OUT })).toThrow(OverpassReplyError);
    expect(() => overpassElementsOf({ elements: [NODE], remark: TIMED_OUT })).toThrow(OverpassReplyError);
  });

  it('throws for a body that is not an Overpass object', () => {
    for (const body of [null, 'busy', 3, [NODE], { elements: 'nope' }]) {
      expect(() => overpassElementsOf(body)).toThrow(OverpassReplyError);
    }
  });
});

describe('readOverpassElements (#1233)', () => {
  it('turns a body that is not JSON (a mirror\'s XML or HTML page) into an OverpassReplyError', async () => {
    const page = { json: async () => JSON.parse('<?xml version="1.0"?><osm/>') } as unknown as Response;
    await expect(readOverpassElements(page)).rejects.toBeInstanceOf(OverpassReplyError);
  });

  it('reads a JSON body through the same rules', async () => {
    const ok = { json: async () => ({ elements: [NODE] }) } as unknown as Response;
    const timedOut = { json: async () => ({ elements: [], remark: TIMED_OUT }) } as unknown as Response;
    await expect(readOverpassElements(ok)).resolves.toEqual([NODE]);
    await expect(readOverpassElements(timedOut)).rejects.toBeInstanceOf(OverpassReplyError);
  });
});
