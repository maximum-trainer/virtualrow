/**
 * Vitest for the scenery-generation harness (#449 FR3-FR8, AC3-AC5, AC11, AC12, NFR2).
 *
 * llm-cad itself is stubbed: `generate` writes what `llm-cad generate-course`
 * would (GLBs, placements.json, report.json) into the directory it is given.
 */

import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BARK_SET_MAX_BYTES,
  FACADE_MAX_SIZE,
  GZIP_CAP_BYTES,
  RAW_CAP_BYTES,
  TIER_R_LICENCE_ROW,
  applyOutcome,
  diskName,
  ensureLicenceRow,
  formatSummary,
  inspectTextures,
  invokeLlmCad,
  isAcceptedLicence,
  pngDimensions,
  processCourse,
  resolveTextureUri,
  roleFromUri,
  seedFor,
  sizeProblem,
  stubLlmCad,
  textureBudgetProblems,
  textureLicenceProblems,
  toRegistryEntry,
} from '../scenery-generation/run.mjs';

const okFetch = (text = '{"name":"Course"}') => async () => ({ ok: true, status: 200, text: async () => text });

const placement = (filename, extra = {}) => ({
  modelId: `r-7-${filename.replace('.glb', '')}`,
  filename,
  distanceAlongRouteMeters: 120,
  bankSide: 'left',
  lateralOffsetMeters: 12,
  orientationDegrees: 90,
  scale: 1,
  ...extra,
});

/** A fake `llm-cad generate-course` that writes the given files. */
const fakeGenerate = ({ glbs = {}, placements = [], exitCode = 0, failures = [] }) => async ({ outDir }) => {
  await mkdir(outDir, { recursive: true });
  for (const [name, bytes] of Object.entries(glbs)) await writeFile(join(outDir, name), bytes);
  if (placements.length) await writeFile(join(outDir, 'placements.json'), JSON.stringify(placements));
  await writeFile(join(outDir, 'report.json'), JSON.stringify({ failures, planError: null }));
  return { exitCode };
};

/** Bytes that do not compress, so the gzip cap is what they test. */
const noise = (n) => {
  const out = new Uint8Array(n);
  let x = 12345;
  for (let i = 0; i < n; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
};

let root;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'scenery-run-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('scenery-generation run (#449)', () => {
  it('derives a stable seed from the course id (FR12)', () => {
    expect(seedFor('277')).toBe(seedFor('277'));
    expect(seedFor('277')).not.toBe(seedFor('180'));
    expect(Number.isInteger(seedFor('277'))).toBe(true);
    expect(seedFor('277')).toBeGreaterThanOrEqual(0);
  });

  it('admits a small GLB and rejects one over either cap (AC5, NFR2)', () => {
    expect(sizeProblem(new Uint8Array(100 * 1024))).toBeNull();
    expect(sizeProblem(new Uint8Array(RAW_CAP_BYTES + 1))).toMatch(/kit cap/);
    expect(GZIP_CAP_BYTES).toBeGreaterThan(RAW_CAP_BYTES); // so the raw cap binds first today
  });

  it('calls llm-cad generate-course with the course, model and seed (D1, FR4)', async () => {
    const calls = [];
    const run = async (cmd, args) => {
      calls.push([cmd, ...args]);
      return { code: 0 };
    };
    const res = await invokeLlmCad({ courseJsonPath: '/c/7.json', outDir: '/o', llmCadDir: '/llm-cad', model: 'm/x', seed: 42, run });
    expect(res.exitCode).toBe(0);
    expect(calls[0]).toEqual([
      'uv', 'run', '--directory', '/llm-cad', 'llm-cad', 'generate-course',
      '--course-json', '/c/7.json', '--out', '/o', '--model', 'm/x', '--seed', '42', '--max-models', '3',
    ]);
  });

  it('forwards the mesh-detail preset to llm-cad when set (#1015)', async () => {
    const calls = [];
    const run = async (cmd, args) => {
      calls.push([cmd, ...args]);
      return { code: 0 };
    };
    await invokeLlmCad({ courseJsonPath: '/c/7.json', outDir: '/o', llmCadDir: '/llm-cad', model: 'm/x', seed: 42, detail: 'high', run });
    expect(calls[0]).toContain('--detail');
    expect(calls[0][calls[0].indexOf('--detail') + 1]).toBe('high');
  });

  it('hashes the course and keeps the GLBs within the caps (FR3, FR5)', async () => {
    const generate = fakeGenerate({
      glbs: { 'small.glb': new Uint8Array(1000), 'big.glb': noise(RAW_CAP_BYTES + 10) },
      placements: [placement('small.glb'), placement('big.glb')],
    });
    const o = await processCourse({ courseId: '7', generate, fetchFn: okFetch('course'), workRoot: root });
    expect(o.courseSha).toMatch(/^[0-9a-f]{64}$/);
    expect(o.admitted.map((g) => g.filename)).toEqual(['small.glb']);
    expect(o.rejected).toEqual([{ filename: 'big.glb', reason: expect.stringMatching(/cap/) }]);
    expect(o.placements.map((p) => p.filename)).toEqual(['small.glb']);
    expect(o.error).toBeNull();
  });

  it('gives an admitted model the indices and normals llm-cad leaves out (FR5, AC9)', async () => {
    const { Document, NodeIO } = await import('@gltf-transform/core');
    const doc = new Document();
    const buffer = doc.createBuffer();
    const position = doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]));
    doc.createNode().setMesh(doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', position)));
    const io = new NodeIO();
    const generate = fakeGenerate({ glbs: { 'shed.glb': await io.writeBinary(doc) }, placements: [placement('shed.glb')] });
    const o = await processCourse({ courseId: '7', generate, fetchFn: okFetch('course'), workRoot: root });
    const admitted = await io.readBinary(o.admitted[0].bytes);
    const primitive = admitted.getRoot().listMeshes()[0].listPrimitives()[0];
    expect(primitive.getAttribute('NORMAL')).not.toBeNull();
    expect(primitive.getIndices()).not.toBeNull();
  });

  it('skips a course rownative cannot serve, without aborting (FR3)', async () => {
    const notFound = async () => ({ ok: false, status: 404, text: async () => '' });
    const o = await processCourse({ courseId: '9', generate: fakeGenerate({}), fetchFn: notFound, workRoot: root });
    expect(o.error).toMatch(/404/);
    expect(o.admitted).toEqual([]);
  });

  it('reports a non-zero llm-cad exit and its failures (AC4)', async () => {
    const generate = fakeGenerate({ exitCode: 1, failures: [{ modelId: 'r-2-tower', error: 'SyntaxError' }] });
    const o = await processCourse({ courseId: '2', generate, fetchFn: okFetch(), workRoot: root });
    expect(o.error).toMatch(/exited 1/);
    expect(o.failures).toEqual([{ modelId: 'r-2-tower', error: 'SyntaxError' }]);
  });

  it('rejects a placement whose GLB is missing or badly named', async () => {
    const generate = fakeGenerate({ placements: [placement('gone.glb'), placement('../x.glb')] });
    const o = await processCourse({ courseId: '7', generate, fetchFn: okFetch(), workRoot: root });
    expect(o.rejected.map((r) => r.filename)).toEqual(['gone.glb', '../x.glb']);
    expect(o.error).toBe('no GLB within the caps');
  });

  it('refuses an id that is not a rownative id, before any request', async () => {
    let fetched = false;
    const o = await processCourse({ courseId: '../etc', generate: fakeGenerate({}), fetchFn: async () => { fetched = true; }, workRoot: root });
    expect(o.error).toBe('invalid course id');
    expect(fetched).toBe(false);
  });

  it('maps an llm-cad placement onto the registry schema (FR6, D7)', () => {
    expect(toRegistryEntry('7', placement('tower.glb'), 'https://run/1')).toEqual({
      modelId: 'r-7-tower',
      assetPath: '/assets/scenery/tier-r/7/r-7-tower.glb',
      distanceAlongRouteMeters: 120,
      bankSide: 'left',
      lateralOffsetMeters: 12,
      orientationDegrees: 90,
      scale: 1,
      sourceRun: 'https://run/1',
    });
    expect(toRegistryEntry('7', placement('tower.glb', { modelId: '' })).modelId).toBe('r-7-tower');
  });

  it('writes GLBs, merges placements and records the course in one step (FR5-FR7, AC3)', async () => {
    const o = await processCourse({
      courseId: '7',
      generate: fakeGenerate({ glbs: { 'tower.glb': new Uint8Array([1, 2, 3]) }, placements: [placement('tower.glb')] }),
      fetchFn: okFetch(),
      workRoot: root,
    });
    const registry = { $schemaVersion: 2, placements: { '3': [] } };
    const snapshot = { $schemaVersion: 1, courses: {} };
    const res = await applyOutcome({ outcome: o, root, registry, snapshot, now: '2026-11-26T00:00:00.000Z', runId: '99' });
    expect(await readFile(join(root, 'public/assets/scenery/tier-r/7/r-7-tower.glb'))).toEqual(Buffer.from([1, 2, 3]));
    expect(Object.keys(res.registry.placements)).toEqual(['3', '7']);
    expect(res.registry.placements['7']).toHaveLength(1);
    expect(res.snapshot.courses['7']).toEqual({ courseSha: o.courseSha, generatedAt: '2026-11-26T00:00:00.000Z', workflowRunId: '99' });
  });

  it('leaves a failed course out of the snapshot so the next run retries it (FR7)', async () => {
    const failed = { courseId: '2', courseSha: 'x', admitted: [], rejected: [], placements: [], failures: [], error: 'boom' };
    const registry = { $schemaVersion: 2, placements: {} };
    const snapshot = { $schemaVersion: 1, courses: {} };
    const res = await applyOutcome({ outcome: failed, root, registry, snapshot, now: 'n' });
    expect(res.snapshot).toBe(snapshot);
    expect(res.registry).toBe(registry);
    expect(existsSync(join(root, 'public'))).toBe(false);
  });

  it('never overwrites a GLB that was edited by hand (D11)', async () => {
    const dir = join(root, 'public/assets/scenery/tier-r/7');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'r-7-tower.glb'), Buffer.from([9, 9]));
    const o = { courseId: '7', courseSha: 's', admitted: [{ filename: 'tower.glb', bytes: new Uint8Array([1]), gzipBytes: 20 }], rejected: [], placements: [placement('tower.glb')], failures: [], error: null };
    const res = await applyOutcome({ outcome: o, root, registry: { placements: {} }, snapshot: { courses: {} }, now: 'n' });
    expect(res.kept).toEqual(['r-7-tower.glb']);
    expect(await readFile(join(dir, 'r-7-tower.glb'))).toEqual(Buffer.from([9, 9]));
  });

  it('names each GLB on disk after its course, so two courses never share a manifest id', () => {
    // The manifest keys models by file name: course 104 and 106 both drew a
    // "narragansett-boat-club-boathouse.glb" in the first real run.
    expect(diskName('104', 'narragansett-boat-club-boathouse.glb')).toBe('r-104-narragansett-boat-club-boathouse.glb');
    expect(diskName('106', 'narragansett-boat-club-boathouse.glb')).not.toBe(diskName('104', 'narragansett-boat-club-boathouse.glb'));
  });

  it('adds the tier-r licence row once, inside the own-work table (#890 AC11)', () => {
    const md = [
      '## Own work', '', '| Path | What | Built by |', '|---|---|---|',
      '| `public/assets/scenery/tier-l/` | Liveried landmark heroes | `scripts/build_scenery.py` |',
      '| `public/assets/boat/` | Sculls and crew | `scripts/build_crew.py` |', '', '## Third party', '',
    ].join('\n');
    const once = ensureLicenceRow(md);
    expect(once).toContain(TIER_R_LICENCE_ROW);
    expect(once.indexOf(TIER_R_LICENCE_ROW)).toBeLessThan(once.indexOf('## Third party'));
    expect(once.indexOf(TIER_R_LICENCE_ROW)).toBeGreaterThan(once.indexOf('tier-l/'));
    expect(ensureLicenceRow(once)).toBe(once);
  });

  it('summarises landed and failed courses for the PR body (FR8)', () => {
    const md = formatSummary(
      [
        { courseId: '7', admitted: [{ filename: 'tower.glb', gzipBytes: 2048 }], rejected: [], failures: [], error: null },
        { courseId: '2', admitted: [], rejected: [], failures: [], error: 'llm-cad exited 1' },
      ],
      { model: 'm/x', runUrl: 'https://run/1' },
    );
    expect(md).toContain('1 of 2 courses');
    expect(md).toContain('| 7 | 1 | tower.glb 2.0 KB |');
    expect(md).toContain('### Failed');
    expect(md).toContain('- 2: llm-cad exited 1');
    expect(md).toContain('Reviewer checklist');
  });

  it('runs end to end offline with the stub (AC11)', async () => {
    const o = await processCourse({ courseId: '7', generate: stubLlmCad, fetchFn: okFetch(), workRoot: root });
    expect(o.admitted).toHaveLength(1);
    expect(o.placements[0].filename).toBe('landmark.glb');
    expect(await readdir(root)).not.toContain('public');
  });
});

/** Build a minimal GLB with one textured primitive. JSON chunk only — no BIN. */
const texturedGlb = ({ uri = '../_textures/walls/brick.ktx2', withTexcoord0 = true, mimeType = 'image/ktx2' } = {}) => {
  const attributes = { POSITION: 0, NORMAL: 1 };
  if (withTexcoord0) attributes.TEXCOORD_0 = 2;
  const json = {
    asset: { version: '2.0' },
    meshes: [{ primitives: [{ attributes, indices: 3, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ uri, mimeType }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 0, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteLength: 4 }],
    buffers: [{ byteLength: 4 }],
  };
  const jsonText = JSON.stringify(json);
  const padding = (4 - (jsonText.length % 4)) % 4;
  const jsonBytes = Buffer.from(jsonText + ' '.repeat(padding), 'utf8');
  const binBytes = Buffer.alloc(4);
  const total = 12 + 8 + jsonBytes.length + 8 + binBytes.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBytes.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // JSON
  jsonBytes.copy(out, 20);
  const binOffset = 20 + jsonBytes.length;
  out.writeUInt32LE(binBytes.length, binOffset);
  out.writeUInt32LE(0x004e4942, binOffset + 4); // BIN\0
  binBytes.copy(out, binOffset + 8);
  return new Uint8Array(out);
};

describe('texture helpers (#919)', () => {
  it('reads every image URI and flags textured primitives without TEXCOORD_0', () => {
    const good = texturedGlb({ uri: 'textures/walls/brick.ktx2' });
    expect(inspectTextures(good)).toEqual({ uris: ['textures/walls/brick.ktx2'], missingTexcoord0: [] });
    const bad = texturedGlb({ uri: 'textures/walls/brick.ktx2', withTexcoord0: false });
    expect(inspectTextures(bad).missingTexcoord0.length).toBeGreaterThan(0);
  });

  it('refuses a texture URI that escapes the GLB folder or is absolute', () => {
    expect(resolveTextureUri('walls/brick.ktx2')).toBe('walls/brick.ktx2');
    expect(resolveTextureUri('../../etc/passwd')).toBeNull();
    expect(resolveTextureUri('/absolute')).toBeNull();
    expect(resolveTextureUri('http://evil/')).toBeNull();
    expect(resolveTextureUri('a/../b.png')).toBe('b.png');
    expect(resolveTextureUri('a/../../b.png')).toBeNull();
  });

  it('reads a PNG\'s width and height from the IHDR (facade cap check)', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    new DataView(png.buffer).setUint32(16, 1024, false);
    new DataView(png.buffer).setUint32(20, 768, false);
    expect(pngDimensions(png)).toEqual({ width: 1024, height: 768 });
    expect(pngDimensions(new Uint8Array(24))).toBeNull();
  });

  it('role picks the subfolder under textures/ (bark vs walls)', () => {
    expect(roleFromUri('textures/walls/brick.ktx2')).toBe('walls');
    expect(roleFromUri('../_textures/bark/oak.ktx2')).toBe('bark');
    expect(roleFromUri('walls/brick.png')).toBe('walls');
  });

  it('accepts CC0 and CC-BY, rejects CC-BY-SA / NC / ND', () => {
    expect(isAcceptedLicence('CC0 1.0')).toBe(true);
    expect(isAcceptedLicence('CC-BY-4.0')).toBe(true);
    expect(isAcceptedLicence('CC-BY 4.0')).toBe(true);
    expect(isAcceptedLicence('CC-BY-SA-4.0')).toBe(false);
    expect(isAcceptedLicence('CC-BY-NC-4.0')).toBe(false);
    expect(isAcceptedLicence(undefined)).toBe(false);
  });

  it('flags a facade PNG over 512px and a bark set over 1 MB', () => {
    const png = (w, h) => {
      const b = new Uint8Array(24);
      b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      new DataView(b.buffer).setUint32(16, w, false);
      new DataView(b.buffer).setUint32(20, h, false);
      return b;
    };
    const biggerFacade = { uri: 'textures/walls/brick.png', bytes: png(FACADE_MAX_SIZE + 1, 512) };
    expect(textureBudgetProblems([biggerFacade])[0]).toMatch(/facade cap/);
    const okFacade = { uri: 'textures/walls/brick.png', bytes: png(FACADE_MAX_SIZE, FACADE_MAX_SIZE) };
    expect(textureBudgetProblems([okFacade])).toEqual([]);
    const bark = (n) => ({ uri: `textures/bark/${n}.ktx2`, bytes: new Uint8Array(400 * 1024) });
    expect(textureBudgetProblems([bark('oak'), bark('ash'), bark('elm')])[0]).toMatch(/bark texture set/);
    expect(BARK_SET_MAX_BYTES).toBeGreaterThan(0);
  });

  it('flags a texture with no sources.json entry, a disallowed licence, or no LICENSES.md row', () => {
    const t = (uri) => ({ uri, safe: uri, bytes: new Uint8Array(1), diskPath: `public/assets/scenery/tier-r/7/${uri}` });
    const licences = '| `public/assets/scenery/tier-r/` | x |\n';
    expect(textureLicenceProblems([t('a.png')], { textures: {} }, licences)[0]).toMatch(/no entry in sources.json/);
    const sources = { textures: { 'a.png': { license: 'CC-BY-SA-4.0' } } };
    expect(textureLicenceProblems([t('a.png')], sources, licences)[0]).toMatch(/CC0 or CC-BY/);
    const good = { textures: { 'a.png': { license: 'CC0 1.0' } } };
    expect(textureLicenceProblems([t('a.png')], good, licences)).toEqual([]);
    expect(textureLicenceProblems([t('a.png')], good, '')[0]).toMatch(/no LICENSES.md row/);
  });

  it('ingests the textures each GLB names, with the PNG fallback for a KTX2 (FR1)', async () => {
    const glb = texturedGlb({ uri: 'walls/brick.ktx2' });
    const generate = async ({ outDir }) => {
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'house.glb'), glb);
      await mkdir(join(outDir, 'walls'), { recursive: true });
      await writeFile(join(outDir, 'walls', 'brick.ktx2'), new Uint8Array([1, 2, 3]));
      await writeFile(join(outDir, 'walls', 'brick.png'), new Uint8Array([4, 5, 6]));
      await writeFile(join(outDir, 'placements.json'), JSON.stringify([placement('house.glb')]));
      await writeFile(join(outDir, 'sources.json'), JSON.stringify({ textures: { 'walls/brick.png': { license: 'CC0 1.0' } } }));
      await writeFile(join(outDir, 'report.json'), JSON.stringify({ failures: [], planError: null }));
      return { exitCode: 0 };
    };
    const o = await processCourse({ courseId: '7', generate, fetchFn: okFetch(), workRoot: root });
    expect(o.textureIssues).toEqual([]);
    expect(o.textures.map((t) => t.safe).sort()).toEqual(['walls/brick.ktx2', 'walls/brick.png']);
    expect(o.sources.textures['walls/brick.png'].license).toBe('CC0 1.0');
    expect(o.admitted[0].textureUris).toEqual([{ uri: 'walls/brick.ktx2', safe: 'walls/brick.ktx2' }]);
  });

  it('flags a KTX2 whose PNG fallback is missing, so the engine\'s fallback path cannot render it', async () => {
    const glb = texturedGlb({ uri: 'walls/brick.ktx2' });
    const generate = async ({ outDir }) => {
      await mkdir(join(outDir, 'walls'), { recursive: true });
      await writeFile(join(outDir, 'house.glb'), glb);
      await writeFile(join(outDir, 'walls', 'brick.ktx2'), new Uint8Array([1, 2, 3]));
      await writeFile(join(outDir, 'placements.json'), JSON.stringify([placement('house.glb')]));
      await writeFile(join(outDir, 'report.json'), JSON.stringify({ failures: [], planError: null }));
      return { exitCode: 0 };
    };
    const o = await processCourse({ courseId: '7', generate, fetchFn: okFetch(), workRoot: root });
    expect(o.textureIssues.join('\n')).toMatch(/brick\.png/);
  });

  it('flags a GLB whose texture URI escapes its folder, before any write (AC2)', async () => {
    const glb = texturedGlb({ uri: '../../etc/passwd' });
    const generate = async ({ outDir }) => {
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'house.glb'), glb);
      await writeFile(join(outDir, 'placements.json'), JSON.stringify([placement('house.glb')]));
      await writeFile(join(outDir, 'report.json'), JSON.stringify({ failures: [], planError: null }));
      return { exitCode: 0 };
    };
    const o = await processCourse({ courseId: '7', generate, fetchFn: okFetch(), workRoot: root });
    expect(o.textureIssues.join('\n')).toMatch(/escapes the GLB folder/);
  });

  it('writes each course\'s textures beside its GLBs (FR1)', async () => {
    const glb = texturedGlb({ uri: 'walls/brick.ktx2' });
    const o = {
      courseId: '7', courseSha: 's', failures: [], rejected: [], textureIssues: [], sources: null,
      admitted: [{ filename: 'house.glb', bytes: glb, gzipBytes: glb.length, textureUris: [{ uri: 'walls/brick.ktx2', safe: 'walls/brick.ktx2' }] }],
      placements: [placement('house.glb')],
      textures: [
        { uri: 'walls/brick.ktx2', safe: 'walls/brick.ktx2', bytes: new Uint8Array([1, 2, 3]) },
        { uri: 'walls/brick.png', safe: 'walls/brick.png', bytes: new Uint8Array([4, 5, 6]) },
      ],
    };
    await applyOutcome({ outcome: o, root, registry: { placements: {} }, snapshot: { courses: {} }, now: 'n' });
    expect(await readFile(join(root, 'public/assets/scenery/tier-r/7/walls/brick.ktx2'))).toEqual(Buffer.from([1, 2, 3]));
    expect(await readFile(join(root, 'public/assets/scenery/tier-r/7/walls/brick.png'))).toEqual(Buffer.from([4, 5, 6]));
  });

  it('lists textured models and their textures in the PR summary (FR3)', () => {
    const md = formatSummary(
      [
        {
          courseId: '7',
          admitted: [{ filename: 'house.glb', gzipBytes: 2048, textureUris: [{ uri: 'walls/brick.ktx2', safe: 'walls/brick.ktx2' }] }],
          rejected: [], failures: [], textureIssues: [], error: null,
          textures: [{ uri: 'walls/brick.ktx2', safe: 'walls/brick.ktx2', bytes: new Uint8Array(1024 * 12) }],
        },
      ],
      { model: 'm/x' },
    );
    expect(md).toContain('Textures (#919 FR3)');
    expect(md).toContain('house.glb');
    expect(md).toContain('walls/brick.ktx2');
    expect(md).toContain('12.0 KB');
  });
});
