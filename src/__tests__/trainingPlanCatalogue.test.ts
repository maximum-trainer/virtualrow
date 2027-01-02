// #1674 / #1764 — the catalogue the app loads from the virtualrow-training-plans
// repository's Pages site: its schema, the app's own re-parse, which site each
// build reads, and the adapter's failures. The plans' own rules (file name =
// id, unique ids, weekly ramp) are checked in that repository before publishing.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Effect, Either } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { CATALOGUE_SCHEMA, TRAINING_PLANS_SITE, catalogueSources, catalogueUrl, parseCatalogue } from '../lib/domain/trainingPlanCatalogue';
import { PLAN_DISTANCES, PLAN_LEVELS } from '../lib/domain/trainingPlanFormat';
import { makeTrainingPlanCatalogueService } from '../lib/adapters/trainingPlanCatalogueService';

const DIR = join(__dirname, 'fixtures', 'training-plans');
const FIXTURES = readdirSync(DIR)
  .filter((f) => f.endsWith('.plan'))
  .map((file) => ({ id: file.replace(/\.plan$/, ''), file, text: readFileSync(join(DIR, file), 'utf8') }));
const DOC = { schema: CATALOGUE_SCHEMA, branch: 'dev', commit: 'abc', plans: FIXTURES };

const response = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const run = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(Effect.either(e));

describe('catalogueSources / parseCatalogue', () => {
  it('reads every fixture plan, ordered by distance then level', () => {
    const read = catalogueSources(DOC);
    expect(read.ok).toBe(true);
    const { plans, failures } = parseCatalogue(read.ok ? read.sources : {});
    expect(failures).toEqual({});
    expect(plans).toHaveLength(FIXTURES.length);
    const order = plans.map((p) => PLAN_DISTANCES.indexOf(p.distance) * 10 + PLAN_LEVELS.indexOf(p.level));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('leaves out a plan the app cannot parse and names its file', () => {
    const { plans, failures } = parseCatalogue({ 'good.plan': FIXTURES[0]!.text, 'bad.plan': 'id: bad\n' });
    expect(plans).toHaveLength(1);
    expect(Object.keys(failures)).toEqual(['bad.plan']);
    expect(failures['bad.plan']![0]).toMatch(/^line \d+: /);
  });

  it('refuses a document that is not a schema-1 catalogue', () => {
    expect(catalogueSources(null)).toEqual({ ok: false, reason: 'not a JSON object' });
    expect(catalogueSources([])).toEqual({ ok: false, reason: 'not a JSON object' });
    expect(catalogueSources({ ...DOC, schema: 2 })).toEqual({ ok: false, reason: 'unknown schema 2' });
    expect(catalogueSources({ schema: 1 })).toEqual({ ok: false, reason: 'no plans list' });
  });

  it('skips malformed entries', () => {
    const read = catalogueSources({ schema: 1, plans: [{ file: 'a.plan', text: 'x' }, { file: 3 }, 'nope', null] });
    expect(read).toEqual({ ok: true, sources: { 'a.plan': 'x' } });
  });
});

describe('catalogueUrl', () => {
  it('reads main for the production build and dev for every other build', () => {
    expect(catalogueUrl('production')).toBe(`${TRAINING_PLANS_SITE}/catalogue.json`);
    expect(catalogueUrl('dev')).toBe(`${TRAINING_PLANS_SITE}/dev/catalogue.json`);
    expect(catalogueUrl(undefined)).toBe(`${TRAINING_PLANS_SITE}/dev/catalogue.json`);
    expect(TRAINING_PLANS_SITE).toBe('https://maximum-trainer.github.io/virtualrow-training-plans');
  });

  it('takes an override, ignoring an empty one', () => {
    expect(catalogueUrl('production', 'http://localhost:4000/catalogue.json')).toBe('http://localhost:4000/catalogue.json');
    expect(catalogueUrl('production', '')).toBe(`${TRAINING_PLANS_SITE}/catalogue.json`);
  });
});

describe('trainingPlanCatalogueService', () => {
  it('fetches the catalogue URL and returns the parsed plans', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(response(200, DOC)));
    const out = await run(makeTrainingPlanCatalogueService(fetchImpl, 'https://plans.test/catalogue.json').load());
    expect(fetchImpl).toHaveBeenCalledWith('https://plans.test/catalogue.json', { cache: 'no-cache' });
    expect(Either.isRight(out) && out.right.length).toBe(FIXTURES.length);
  });

  it('warns about, and leaves out, a plan it cannot parse', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const doc = { ...DOC, plans: [...FIXTURES, { id: 'bad', file: 'bad.plan', text: 'id: bad\n' }] };
    const out = await run(makeTrainingPlanCatalogueService(() => Promise.resolve(response(200, doc)), 'u').load());
    expect(Either.isRight(out) && out.right.length).toBe(FIXTURES.length);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[training-plans\] bad\.plan left out: /));
    warn.mockRestore();
  });

  it('fails CatalogueUnreachable on a network error or an HTTP error', async () => {
    const offline = await run(makeTrainingPlanCatalogueService(() => Promise.reject(new Error('offline')), 'u').load());
    expect(Either.isLeft(offline) && offline.left).toMatchObject({ _tag: 'CatalogueUnreachable', message: 'offline' });
    const missing = await run(makeTrainingPlanCatalogueService(() => Promise.resolve(response(404, {})), 'u').load());
    expect(Either.isLeft(missing) && missing.left).toMatchObject({ _tag: 'CatalogueUnreachable', message: 'the plans site answered 404' });
  });

  it('fails CatalogueInvalid on a catalogue it cannot read', async () => {
    const out = await run(makeTrainingPlanCatalogueService(() => Promise.resolve(response(200, { schema: 9 })), 'u').load());
    expect(Either.isLeft(out) && out.left).toMatchObject({ _tag: 'CatalogueInvalid', message: 'unknown schema 9' });
  });
});
