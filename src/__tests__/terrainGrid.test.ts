// @vitest-environment node
import { deflateSync } from 'node:zlib';
import { Effect, Either } from 'effect';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { packTerrainGrid, parseTerrainGrid, terrainCliffs, terrainElevation, TERRAIN_GRID_BUDGET_GZ_BYTES, TERRAIN_HEIGHT_STEP_M, type TerrainGridFile } from '../lib/adapters/terrainGrid';
import { TerrainGridLoader } from '../lib/adapters/terrainGridLoader';
import { glo30Sampler, glo30Url, readTiffLayout } from '../../scripts/glo30';
import { bakeTerrainGrid, buildCliffQuery, packCliffs, withoutHumps } from '../../scripts/terrainGridBake';
import { gzBytes, serializeBundleFile } from '../../scripts/landscapeBundlePack';

const LINE = [{ lat: 50.4, lng: 14.4 }, { lat: 50.41, lng: 14.401 }, { lat: 50.42, lng: 14.4 }];
/** A valley running north: 180 m over the sea at the river, rising a metre in twenty either side. */
const valley = async (_lat: number, lng: number): Promise<number> => 180 + Math.abs(lng - 14.4) * 71_000 * 0.05;
const bake = (): Promise<TerrainGridFile> => bakeTerrainGrid('14', LINE, valley, { sourceSha: 'abc', bakedAt: '2026-12-29T00:00:00Z' });

describe('the terrain file', () => {
  it('gives back every height within half a step, and nothing where nothing is known', () => {
    fc.assert(
      fc.property(fc.array(fc.option(fc.double({ min: -50, max: 3000, noNaN: true }), { nil: NaN }), { minLength: 12, maxLength: 12 }), (heights) => {
        fc.pre(heights.some(Number.isFinite));
        const lattice = { spacingM: 90, dLat: 1e-3, dLng: 1e-3, lat0Index: 0, lng0Index: 0, cols: 4, rows: 3 };
        const packed = packTerrainGrid(lattice, heights);
        const near = packTerrainGrid(lattice, new Array<number>(12).fill(1));
        const file = parseTerrainGrid({ schemaVersion: 1, courseId: '1', bakedAt: '', sourceSha: '', dataset: 'GLO-30', far: packed, near }, '1');
        const grid = terrainElevation(file!, { lat: 0, lng: 0 }, [])!;
        heights.forEach((h, i) => {
          if (Number.isFinite(h)) expect(Math.abs(grid.heights[i]! - h)).toBeLessThanOrEqual(TERRAIN_HEIGHT_STEP_M / 2 + 1e-3);
          else expect(grid.heights[i]).toBeNaN();
        });
      }),
    );
  });

  it('is baked as heights over the water, 30 m apart near the course and coarser beyond', async () => {
    const file = await bake();
    expect(gzBytes(serializeBundleFile(file))).toBeLessThan(TERRAIN_GRID_BUDGET_GZ_BYTES);
    const grid = terrainElevation(parseTerrainGrid(JSON.parse(JSON.stringify(file)), '14')!, LINE[0]!, LINE)!;
    expect([grid.spacingM, grid.near!.spacingM]).toEqual([90, 30]);
    expect(grid.complete).toBe(true);
    for (const g of [grid, grid.near!]) {
      g.heights.forEach((h, i) => {
        if (!Number.isFinite(h)) return;
        const x = g.originX + (i % g.cols) * g.stepX;
        // Row by row the valley is the same: its height is the distance from the river.
        expect(Math.abs(h - Math.abs(x) * 0.05)).toBeLessThan(6);
      });
    }
  });

  it('carries the map\'s cliffs, with a height only where one is mapped in metres', async () => {
    const geometry = [{ lat: 50.4, lon: 14.41 }, { lat: 50.401, lon: 14.41 }];
    const cliffs = packCliffs([
      { type: 'way', tags: { natural: 'cliff', height: '25 m' }, geometry },
      { type: 'way', tags: { natural: 'cliff', height: "80'" }, geometry },
      { type: 'way', tags: { natural: 'wood' }, geometry },
    ]);
    const file = parseTerrainGrid({ ...(await bake()), cliffs }, '14')!;
    const placed = terrainCliffs(file, LINE[0]!)!;
    expect(placed.map((c) => c.heightM)).toEqual([25, undefined]);
    expect(placed[0]!.points[0]![0]).toBeCloseTo(709, -1);
    expect(placed[0]!.points[1]![1]).toBeCloseTo(-111, 0);
    expect(terrainCliffs(await bake(), LINE[0]!)).toBeNull();
    expect(parseTerrainGrid({ ...file, cliffs: [{ line: [1, 2, 3] }] }, '14')).toBeNull();
    expect(buildCliffQuery(LINE)).toContain('way["natural"="cliff"](around:2000,');
  });

  it('reaches out to 5 km where the land rises high over the water, and only there', async () => {
    expect((await bake()).outer).toBeUndefined();
    const fjord = async (_lat: number, lng: number): Promise<number> => Math.abs(lng - 14.4) * 71_000 * 0.3;
    const file = await bakeTerrainGrid('14', LINE, fjord, { sourceSha: 'abc' });
    const grid = terrainElevation(parseTerrainGrid(JSON.parse(JSON.stringify(file)), '14')!, LINE[0]!, LINE)!;
    expect(grid.outer!.spacingM).toBe(250);
    expect(grid.outer!.cols * Math.abs(grid.outer!.stepX)).toBeGreaterThan(9_500);
    expect(Math.max(...grid.outer!.heights.filter(Number.isFinite))).toBeGreaterThan(1_300);
    expect(parseTerrainGrid({ ...file, outer: { ...file.outer, cols: 1 } }, '14')).toBeNull();
  });

  it('takes a coarser or narrower grid rather than pass its budget', async () => {
    const full = gzBytes(serializeBundleFile(await bake()));
    const small = await bakeTerrainGrid('14', LINE, valley, { sourceSha: 'abc', budget: Math.round(full * 0.8) });
    expect(gzBytes(serializeBundleFile(small))).toBeLessThanOrEqual(full * 0.8);
    await expect(bakeTerrainGrid('14', LINE, valley, { sourceSha: 'abc', budget: 10 })).rejects.toThrow('does not fit');
  });

  it('is not used for another line, course or version, nor when it is damaged', async () => {
    const file = await bake();
    expect(terrainElevation(file, LINE[0]!, [...LINE, { lat: 50.5, lng: 14.4 }])).toBeNull();
    const damaged: unknown[] = [
      null, [], 'x', { ...file, schemaVersion: 2 }, { ...file, dataset: 'SRTM' }, { ...file, near: undefined },
      { ...file, far: { ...file.far, heights: file.far.heights.slice(1) } },
      { ...file, far: { ...file.far, runs: file.far.runs.map((n) => n + 1e6) } },
      { ...file, far: { ...file.far, cols: 1e9 } },
    ];
    // Steps no map has, which the layout would walk for ever, and heights no hill has.
    for (const near of [{ ...file.near, dLat: 1e160 }, { ...file.near, dLng: 40 }, { ...file.near, heights: file.near.heights.map(() => 1e9) }]) expect(parseTerrainGrid({ ...file, near }, '14')).toBeNull();
    for (const raw of damaged) expect(parseTerrainGrid(raw, '14')).toBeNull();
    expect(parseTerrainGrid(file, '15')).toBeNull();
    expect(parseTerrainGrid(file, '14')).toBe(file);
  });
});

describe('withoutHumps', () => {
  it('takes a house off the ground and leaves a hill', () => {
    const size = 21;
    const at = (c: number, r: number): number => r * size + c;
    const ground = Float32Array.from({ length: size * size }, (_, i) => Math.max(0, 40 - 6 * Math.hypot((i % size) - 6, Math.floor(i / size) - 10)));
    const surface = Float32Array.from(ground);
    surface[at(16, 4)] = 25;
    surface[at(17, 4)] = 25;
    const out = withoutHumps(surface, size, size);
    expect(out[at(16, 4)]).toBe(0);
    expect(out[at(6, 10)]).toBeGreaterThan(30);
    out.forEach((h, i) => expect(h).toBeLessThanOrEqual(surface[i]!));
  });
});

describe('TerrainGridLoader', () => {
  const run = (loader: TerrainGridLoader, id = '14') => Effect.runPromise(Effect.either(loader.load(id)));
  const reason = async (options: ConstructorParameters<typeof TerrainGridLoader>[0]): Promise<string> => {
    const got = await run(new TerrainGridLoader({ enabled: () => true, ...options }));
    return Either.isLeft(got) ? got.left.reason : 'loaded';
  };

  it('asks once for the file beside the bundles', async () => {
    const file = await bake();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(file)));
    const loader = new TerrainGridLoader({ fetchImpl, enabled: () => true, baseUrl: '/virtualrow/app/' });
    expect(Either.getOrNull(await run(loader))).toEqual(file);
    await run(loader);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]![0]).toBe('/virtualrow/landscape/v1/14.terrain.json');
  });

  it('says why there is none, and never waits long', async () => {
    expect(await reason({ fetchImpl: async () => new Response('', { status: 404 }) })).toBe('missing');
    expect(await reason({ fetchImpl: () => Promise.reject(new TypeError('offline')) })).toBe('unreachable');
    expect(await reason({ fetchImpl: async () => new Response('<html>') })).toBe('malformed');
    expect(await reason({ fetchImpl: async () => new Response('{}') })).toBe('malformed');
    expect(await reason({ fetchImpl: () => new Promise<Response>(() => undefined), waitMs: 5 })).toBe('unreachable');
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await reason({ fetchImpl, enabled: () => false })).toBe('off');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

/** A one-block GeoTIFF as the public bucket's are written: deflate, floating-point predictor. */
const tiff = (size: number, height: (x: number, y: number) => number): Buffer => {
  const rows = Array.from({ length: size }, (_, y) => {
    const planes = Buffer.alloc(size * 4);
    for (let x = 0; x < size; x += 1) {
      const v = Buffer.alloc(4);
      v.writeFloatBE(height(x, y));
      for (let b = 0; b < 4; b += 1) planes[b * size + x] = v[b]!;
    }
    for (let i = planes.length - 1; i > 0; i -= 1) planes[i] = (planes[i]! - planes[i - 1]!) & 255;
    return planes;
  });
  const block = deflateSync(Buffer.concat(rows));
  const doubles = (values: number[]): Buffer => {
    const b = Buffer.alloc(values.length * 8);
    values.forEach((v, i) => b.writeDoubleLE(v, i * 8));
    return b;
  };
  const scale = doubles([1 / size, 1 / size, 0]);
  const tie = doubles([0, 0, 0, 14, 51, 0]);
  const shorts: Array<[number, number]> = [[256, size], [257, size], [258, 32], [259, 8], [317, 3], [322, size], [323, size], [339, 3]];
  const count = shorts.length + 4;
  const dataAt = 8 + 2 + count * 12 + 4;
  const head = Buffer.alloc(dataAt);
  head.write('II', 0, 'latin1');
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(8, 4);
  head.writeUInt16LE(count, 8);
  const entry = (k: number, tag: number, type: number, n: number, value: number): void => {
    head.writeUInt16LE(tag, 10 + k * 12);
    head.writeUInt16LE(type, 12 + k * 12);
    head.writeUInt32LE(n, 14 + k * 12);
    head.writeUInt32LE(value, 18 + k * 12);
  };
  shorts.forEach(([tag, v], k) => entry(k, tag, 3, 1, v));
  const blockAt = dataAt + scale.length + tie.length;
  entry(8, 324, 4, 1, blockAt);
  entry(9, 325, 4, 1, block.length);
  entry(10, 33550, 12, 3, dataAt);
  entry(11, 33922, 12, 6, dataAt + scale.length);
  return Buffer.concat([head, scale, tie, block]);
};

describe('glo30', () => {
  it('names the file of a degree on either side of the equator and Greenwich', () => {
    expect(glo30Url(50, 14)).toContain('Copernicus_DSM_COG_10_N50_00_E014_00_DEM');
    expect(glo30Url(-34, -59)).toContain('Copernicus_DSM_COG_10_S34_00_W059_00_DEM');
  });

  it('reads heights between pixels by range, and the open sea as 0', async () => {
    const file = tiff(16, (x, y) => 100 + 2 * x + 3 * y);
    expect(readTiffLayout(file)).toMatchObject({ width: 16, blockWidth: 16 });
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) !== glo30Url(50, 14)) return new Response('', { status: 404 });
      const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('Range') ?? '');
      return new Response(new Uint8Array(file.subarray(Number(range![1]), Number(range![2]) + 1)), { status: 206 });
    });
    const sample = glo30Sampler(fetchImpl);
    // The centre of pixel (4, 6), then halfway to the next one east.
    expect(await sample(51 - 6.5 / 16, 14 + 4.5 / 16)).toBeCloseTo(126, 3);
    expect(await sample(51 - 6.5 / 16, 14 + 5 / 16)).toBeCloseTo(127, 3);
    expect(await sample(10.5, -30.5)).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
