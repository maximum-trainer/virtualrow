// the maintainer 12-13 — the landscape bake records failed requests to rownative,
// Overpass and Open-Meteo, and the publish job keeps them in one issue.
import { describe, expect, it } from 'vitest';
import {
  GITHUB_BODY_LIMIT,
  bakeError,
  buildIssueBody,
  buildRunComment,
  classifySource,
  degradations,
  endpointOf,
  errorSignature,
  pushBakeError,
} from '../landscapeBakeLog.mjs';

const KUMI = 'https://overpass.kumi.systems/api/interpreter';
const DE = 'https://overpass-api.de/api/interpreter';
const METEO = 'https://api.open-meteo.com/v1/elevation?latitude=52.1,52.2&longitude=4.4,4.5';
const COURSE = 'https://raw.githubusercontent.com/rownative/courses/main/courses/61.json';

describe('recording a failed request', () => {
  it('names the source of each kind of request', () => {
    expect(classifySource(KUMI)).toBe('overpass');
    expect(classifySource(DE)).toBe('overpass');
    expect(classifySource('https://maps.vk.com/osm/tools/overpass/api/interpreter')).toBe('overpass');
    expect(classifySource(METEO)).toBe('open-meteo');
    expect(classifySource(COURSE)).toBe('rownative');
    expect(classifySource('not a url')).toBe('other');
    // the maintainer 12-13 (option 1): the Geofabrik extract path, beside the paid Geofabrik Overpass.
    expect(classifySource('https://download.geofabrik.de/north-america/us/massachusetts-latest.osm.pbf')).toBe('geofabrik');
    expect(classifySource('https://download.geofabrik.de/index-v1.json')).toBe('geofabrik');
    expect(classifySource('https://overpass.geofabrik.de/<key>/api/interpreter')).toBe('overpass');
    expect(classifySource('osmium:extract')).toBe('osmium');
    expect(endpointOf('osmium:extract')).toBe('osmium:extract');
  });

  it('keeps the endpoint without the coordinate query', () => {
    expect(endpointOf(METEO)).toBe('api.open-meteo.com/v1/elevation');
    expect(bakeError({ url: COURSE, status: 404, stage: 'course file' })).toEqual({
      source: 'rownative',
      endpoint: 'raw.githubusercontent.com/rownative/courses/main/courses/61.json',
      status: 404,
      message: 'HTTP 404',
      stage: 'course file',
    });
  });

  it('bounds a course\'s list when a dead server fails every retry', () => {
    const list = [];
    for (let i = 0; i < 100; i += 1) pushBakeError(list, bakeError({ url: DE, message: 'fetch failed' }));
    expect(list).toHaveLength(40);
  });

  it('groups messages that differ only in attempt numbers and coordinates', () => {
    const a = bakeError({ url: KUMI, status: 200, message: 'OverpassReplyError: not JSON at position 1 (attempt 1)' });
    const b = bakeError({ url: KUMI, status: 200, message: 'OverpassReplyError: not JSON at position 7 (attempt 3)' });
    expect(errorSignature(a)).toBe(errorSignature(b));
    expect(errorSignature(a)).not.toBe(errorSignature(bakeError({ url: DE, status: 200, message: a.message })));
  });
});

describe('what a baked course is missing', () => {
  it('names the empty layers of an incomplete bundle', () => {
    expect(degradations({ status: 'baked', elevation: false, landscape: { landCover: 0, built: 12 } })).toEqual([
      'no elevation',
      'empty land cover',
    ]);
    expect(degradations({ status: 'baked', elevation: true, landscape: null })).toEqual(['no landscape record']);
    expect(degradations({ status: 'baked', elevation: true, landscape: { landCover: 3, built: 4 } })).toEqual([]);
    expect(degradations({ status: 'failed' })).toEqual([]);
  });
});

const reports = [
  {
    courseId: '61',
    status: 'failed',
    reason: 'Error: Overpass failed on both endpoints three times',
    errors: [
      bakeError({ url: DE, message: 'TypeError: fetch failed', stage: 'water' }),
      bakeError({ url: KUMI, status: 200, message: 'non-JSON reply (text/xml): <?xml version', stage: 'water' }),
    ],
  },
  { courseId: '62', status: 'failed', reason: 'course file HTTP 404', errors: [bakeError({ url: COURSE, status: 404 })] },
  {
    courseId: '204',
    status: 'baked',
    elevation: false,
    landscape: { landCover: 5, built: 9 },
    errors: [bakeError({ url: METEO, message: 'no elevation: TypeError: fetch failed', stage: 'elevation' })],
  },
  { courseId: '1', status: 'skipped', reason: 'unchanged' },
];
const index = { courses: { 1: { elevation: false }, 204: { elevation: true } } };
const catalogue = ['1', '61', '62', '204', '300'];
const runUrl = 'https://github.com/maximum-trainer/virtualrow/actions/runs/1';

describe('the issue body', () => {
  const body = buildIssueBody({ reports, catalogue, index, runUrl, now: new Date('2026-12-13T10:00:00Z') });

  it('states coverage and lists every catalogue course with no bundle, with its last error', () => {
    expect(body).toContain('2 of 5 catalogue courses have a published bundle; 3 have none.');
    expect(body).toMatch(/\| 61 \| failed \| overpass overpass\.kumi\.systems\/api\/interpreter HTTP 200: non-JSON reply/);
    expect(body).toMatch(/\| 62 \| failed \| rownative raw\.githubusercontent\.com\/.*61\.json HTTP 404/);
    // In the catalogue, never baked (another shard died, or a new course).
    expect(body).toMatch(/\| 300 \| not baked \|/);
    expect(body).not.toMatch(/^\| 1 \| /m);
  });

  it('lists bundles baked incomplete, and the errors grouped by source', () => {
    expect(body).toMatch(/\| 204 \| no elevation \| open-meteo: no elevation: TypeError: fetch failed \|/);
    expect(body).toContain('## Errors this run, grouped (4 requests)');
    expect(body).toMatch(/\| overpass \| overpass-api\.de\/api\/interpreter \| {2}\| TypeError: fetch failed \| 1 \| 61 \|/);
    expect(body).toContain(runUrl);
  });

  it('lists published bundles that have no elevation, from the index', () => {
    expect(body).toContain('## Published bundles with no elevation (1)\n\n1\n');
  });

  it('says so when there is nothing wrong', () => {
    const clean = buildIssueBody({ reports: [{ courseId: '1', status: 'baked', elevation: true, landscape: { landCover: 1, built: 1 } }], catalogue: ['1'], index: { courses: { 1: {} } }, runUrl });
    expect(clean.match(/^None\.$/gm)).toHaveLength(4);
  });

  it('stays inside GitHub\'s size limit', () => {
    const many = Array.from({ length: 4000 }, (_, i) => ({ courseId: String(i), status: 'failed', reason: 'x'.repeat(100) }));
    const big = buildIssueBody({ reports: many, catalogue: many.map((r) => r.courseId), index: { courses: {} }, runUrl });
    expect(big.length).toBeLessThanOrEqual(GITHUB_BODY_LIMIT);
  });
});

describe('the run comment', () => {
  it('counts the run and lists its failed courses', () => {
    const comment = buildRunComment({ reports, runUrl });
    expect(comment).toContain('1 baked, 1 skipped, 2 failed, 1 baked incomplete. 4 failed request(s): overpass 2, rownative 1, open-meteo 1.');
    expect(comment).toMatch(/\| 61 \| Error: Overpass failed/);
    expect(comment).toMatch(/\| 62 \| course file HTTP 404/);
  });
});
