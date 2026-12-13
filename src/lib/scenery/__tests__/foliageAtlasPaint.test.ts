import { describe, expect, it } from 'vitest';
import { paintFoliage, FOLIAGE_SHAPES, FOLIAGE_VARIANT_COUNT } from '../foliageTexture';
import { buildFoliageMips } from '../foliageMips';
import { paintFoliageAtlas, createFoliageAtlasPainter, FOLIAGE_VARIANT_GRID } from '../foliageAtlasPaint';

// #917 FR1 — the foliage atlas is painted off the main thread and
// uploaded in one writeTexture per mip, every layer packed together.
// Each layer is one species, four variants laid out as a 2×2 grid of
// (layerSize / 2)² tiles.
describe('paintFoliageAtlas (#917 FR1)', () => {
  const layerSize = 16;
  const tile = layerSize / FOLIAGE_VARIANT_GRID;
  const layers = FOLIAGE_SHAPES.length;

  it('has one layer per species', () => {
    const atlas = paintFoliageAtlas(layerSize);
    expect(atlas.layers).toBe(layers);
    expect(atlas.layers).toBe(FOLIAGE_SHAPES.length);
  });

  it('packs every layer of every mip level, mip 0 down to 1×1', () => {
    const atlas = paintFoliageAtlas(layerSize);
    expect(atlas.mips.map((m) => m.size)).toEqual([16, 8, 4, 2, 1]);
    for (const mip of atlas.mips) {
      expect(mip.pixels.length).toBe(mip.size * mip.size * 4 * layers);
    }
  });

  it('each 2×2 quadrant inside a layer carries the (species, variant) tile', () => {
    const atlas = paintFoliageAtlas(layerSize);
    const s = 2;
    const v = 3;
    const base = paintFoliage(FOLIAGE_SHAPES[s]!, tile, v);

    const layerStride = layerSize * layerSize * 4;
    const rowStride = layerSize * 4;
    const qx = v & 1;
    const qy = (v >> 1) & 1;
    const dstX0 = qx * tile;
    const dstY0 = qy * tile;
    const layer = s;
    for (let y = 0; y < tile; y += 1) {
      const srcOff = y * tile * 4;
      const dstOff = layer * layerStride + (dstY0 + y) * rowStride + dstX0 * 4;
      expect([...atlas.mips[0]!.pixels.subarray(dstOff, dstOff + tile * 4)]).toEqual(
        [...base.subarray(srcOff, srcOff + tile * 4)],
      );
    }
  });

  it('mip 1 keeps each variant tile in its own 2×2 quadrant (no cross-tile bleed)', () => {
    const atlas = paintFoliageAtlas(layerSize);
    const s = 2;
    const v = 3;
    const base = paintFoliage(FOLIAGE_SHAPES[s]!, tile, v);
    const mip1Tile = buildFoliageMips(base, tile)[0];
    const mipLayerSize = atlas.mips[1]!.size;
    const mipTile = mip1Tile!.size;
    expect(mipTile).toBe(mipLayerSize / FOLIAGE_VARIANT_GRID);

    const qx = v & 1;
    const qy = (v >> 1) & 1;
    const layerStride = mipLayerSize * mipLayerSize * 4;
    const rowStride = mipLayerSize * 4;
    const dstX0 = qx * mipTile;
    const dstY0 = qy * mipTile;
    const layer = s;
    for (let y = 0; y < mipTile; y += 1) {
      const srcOff = y * mipTile * 4;
      const dstOff = layer * layerStride + (dstY0 + y) * rowStride + dstX0 * 4;
      expect([...atlas.mips[1]!.pixels.subarray(dstOff, dstOff + mipTile * 4)]).toEqual(
        [...mip1Tile!.pixels.subarray(srcOff, srcOff + mipTile * 4)],
      );
    }
  });

  it('paints on the calling thread when no worker is available', async () => {
    const painter = createFoliageAtlasPainter({});
    const atlas = await painter.paint(layerSize);
    expect(atlas.mips[0]!.pixels.length).toBe(layerSize * layerSize * 4 * layers);
    painter.dispose();
  });

  it('asks the worker to paint and returns its packed levels', async () => {
    const posted: unknown[] = [];
    let listener: ((e: MessageEvent) => void) | null = null;
    const worker = {
      addEventListener: (type: string, l: (e: MessageEvent) => void) => {
        if (type === 'message') listener = l;
      },
      postMessage: (msg: { size: number }) => {
        posted.push(msg);
        queueMicrotask(() => listener?.({ data: { type: 'ok', atlas: paintFoliageAtlas(msg.size) } } as MessageEvent));
      },
      terminate: () => {},
    } as unknown as Worker;
    const painter = createFoliageAtlasPainter({ workerFactory: () => worker });
    const atlas = await painter.paint(layerSize);
    expect(posted).toEqual([{ type: 'paint', size: layerSize }]);
    expect(atlas.mips).toHaveLength(5);
    painter.dispose();
  });

  it('variant count matches the 2×2 tile grid', () => {
    expect(FOLIAGE_VARIANT_COUNT).toBe(FOLIAGE_VARIANT_GRID * FOLIAGE_VARIANT_GRID);
  });
});
