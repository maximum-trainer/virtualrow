/**
 * Runtime foliage sprite atlas painter.
 *
 * #917 FR1 lays each species out as a single array layer; inside that
 * layer the four `FOLIAGE_VARIANT_COUNT` silhouettes sit as a 2×2 grid
 * of (layerSize/2)² tiles. The scenery pass picks a layer from the
 * instance's species and a quadrant from the per-instance seed, so one
 * `texture_2d_array<f32>` lookup now covers every (species, variant)
 * pair with half as many layers as the previous one-layer-per-variant
 * layout (#686 D1c) at the same per-silhouette pixel budget.
 *
 * The painter runs in `foliageAtlasWorker` where a Worker is available
 * and on the calling thread in SSR / jsdom, where no Worker is wired up.
 * Both paths return the same `FoliageAtlas` shape and layer order so
 * uploads to a single `GPUTexture` layout work either way.
 */
import { paintFoliage, FOLIAGE_SHAPES, FOLIAGE_VARIANT_COUNT } from './foliageTexture';
import { buildFoliageMips } from './foliageMips';

export interface FoliageAtlasLevel {
  /** Edge length of this level, in texels. */
  size: number;
  /** Every layer's RGBA texels, layer after layer. */
  pixels: Uint8Array;
}

export interface FoliageAtlas {
  layers: number;
  /** Level 0 first, down to 1×1. */
  mips: FoliageAtlasLevel[];
}

/** 2×2 grid of variants; indices are column-major: 0=TL, 1=TR, 2=BL, 3=BR. */
export const FOLIAGE_VARIANT_GRID = 2;

/**
 * Blit one RGBA tile, `tile` wide and `tile` tall, into `levelPixels` at
 * `(dstX, dstY)` inside a `levelSize × levelSize` layer, offset by `layer`
 * layers from the start. Shared by the base mip (tile painted from
 * `paintFoliage`) and every mip (tile re-downsampled by `buildFoliageMips`).
 */
const blitTile = (
  levelPixels: Uint8Array,
  levelSize: number,
  layer: number,
  tilePixels: Uint8ClampedArray | Uint8Array,
  tile: number,
  dstX: number,
  dstY: number,
): void => {
  const layerStride = levelSize * levelSize * 4;
  const rowStride = levelSize * 4;
  const layerBase = layer * layerStride;
  for (let y = 0; y < tile; y += 1) {
    const srcOff = y * tile * 4;
    const dstOff = layerBase + (dstY + y) * rowStride + dstX * 4;
    levelPixels.set(tilePixels.subarray(srcOff, srcOff + tile * 4), dstOff);
  }
};

/**
 * Paint the sprite flora atlas at the given `layerSize` (edge length of
 * one layer, texels). Each of `FOLIAGE_SHAPES.length` layers holds four
 * variants laid out as a 2×2 grid of (layerSize/2)² tiles. Mip levels
 * mirror the same 2×2 tile layout, re-downsampling each variant tile
 * independently so filtering at coarser mips never blends two variants
 * together.
 */
export const paintFoliageAtlas = (layerSize: number): FoliageAtlas => {
  const layers = FOLIAGE_SHAPES.length;
  const sizes: number[] = [];
  for (let s = layerSize; s >= 1; s = Math.floor(s / 2)) sizes.push(s);
  const mips = sizes.map((s) => ({ size: s, pixels: new Uint8Array(s * s * 4 * layers) }));
  const tileSize = layerSize / FOLIAGE_VARIANT_GRID;

  for (let shape = 0; shape < FOLIAGE_SHAPES.length; shape += 1) {
    const layer = shape;
    for (let v = 0; v < FOLIAGE_VARIANT_COUNT; v += 1) {
      const qx = v & 1;
      const qy = (v >> 1) & 1;
      // Base mip: paint the variant and blit into its quadrant.
      const base = paintFoliage(FOLIAGE_SHAPES[shape]!, tileSize, v);
      blitTile(mips[0]!.pixels, layerSize, layer, base, tileSize, qx * tileSize, qy * tileSize);
      // Mips 1..: downsample per-tile so each mip of this variant sits
      // in a 2×2 quadrant of its mip level, with no cross-tile bleed.
      const chain = buildFoliageMips(base, tileSize);
      for (let m = 0; m < chain.length && m + 1 < mips.length; m += 1) {
        const level = mips[m + 1];
        const mipTile = chain[m]!.size;
        blitTile(level!.pixels, level!.size, layer, chain[m]!.pixels, mipTile, qx * mipTile, qy * mipTile);
      }
    }
  }
  return { layers, mips };
};

export interface FoliageAtlasPainter {
  paint(size: number): Promise<FoliageAtlas>;
  dispose(): void;
}

export interface FoliageAtlasPainterOptions {
  /** Builds the worker; omitted (SSR, jsdom) paints on the calling thread. */
  workerFactory?: () => Worker;
}

export interface FoliageAtlasPaintRequest {
  type: 'paint';
  size: number;
}

export type FoliageAtlasPaintResponse = { type: 'ok'; atlas: FoliageAtlas } | { type: 'err'; message: string };

export const createFoliageAtlasPainter = (opts: FoliageAtlasPainterOptions): FoliageAtlasPainter => {
  if (!opts.workerFactory) {
    return {
      paint: async (size) => paintFoliageAtlas(size),
      dispose: () => {},
    };
  }
  const factory = opts.workerFactory;
  let worker: Worker | null = null;
  return {
    paint: (size) =>
      new Promise<FoliageAtlas>((resolve, reject) => {
        try {
          const w = factory();
          worker = w;
          w.addEventListener('message', (event: MessageEvent<FoliageAtlasPaintResponse>) => {
            const msg = event.data;
            if (msg?.type === 'ok') resolve(msg.atlas);
            else reject(new Error(msg?.message ?? 'foliage atlas worker failed'));
            w.terminate();
            if (worker === w) worker = null;
          });
          w.addEventListener('error', (event: ErrorEvent) => {
            // A worker that cannot start still gets the atlas, inline.
            event.preventDefault?.();
            w.terminate();
            if (worker === w) worker = null;
            resolve(paintFoliageAtlas(size));
          });
          const req: FoliageAtlasPaintRequest = { type: 'paint', size };
          w.postMessage(req);
        } catch {
          resolve(paintFoliageAtlas(size));
        }
      }),
    dispose: () => {
      worker?.terminate();
      worker = null;
    },
  };
};
