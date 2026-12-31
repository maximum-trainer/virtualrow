// `terrain-heightmap` — heights from Copernicus DEM GLO-30, for the landscape bake.
//
// The public bucket holds one cloud-optimised GeoTIFF per degree. Its header
// says where each 1024-pixel block lies, so only the blocks a course needs
// are read, by HTTP range. Just enough TIFF for these files: tiled, float32,
// deflate, floating-point predictor.

import { inflateSync } from 'node:zlib';

const BUCKET = 'https://copernicus-dem-30m.s3.amazonaws.com';
/** The header, the full-size image's tags and its block tables lie in here. */
const HEADER_BYTES = 16 * 1024;

const pad = (n: number, width: number): string => String(Math.abs(n)).padStart(width, '0');

/** The file holding the degree whose south-west corner is (lat, lng). */
export const glo30Url = (lat: number, lng: number): string => {
  const name = `Copernicus_DSM_COG_10_${lat < 0 ? 'S' : 'N'}${pad(lat, 2)}_00_${lng < 0 ? 'W' : 'E'}${pad(lng, 3)}_00_DEM`;
  return `${BUCKET}/${name}/${name}.tif`;
};

export interface TiffLayout {
  readonly width: number;
  readonly height: number;
  readonly blockWidth: number;
  readonly blockHeight: number;
  readonly offsets: readonly number[];
  readonly sizes: readonly number[];
  /** Longitude and latitude of the centre of pixel (0, 0), and degrees a pixel. */
  readonly lng0: number;
  readonly lat0: number;
  readonly dLng: number;
  readonly dLat: number;
}

const TYPE_BYTES: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 };

/** The first (full-size) image of a little-endian TIFF. */
export const readTiffLayout = (file: Buffer): TiffLayout => {
  if (file.toString('latin1', 0, 2) !== 'II' || file.readUInt16LE(2) !== 42) throw new Error('glo30: not a little-endian TIFF');
  const ifd = file.readUInt32LE(4);
  const tags = new Map<number, number[]>();
  for (let k = 0; k < file.readUInt16LE(ifd); k += 1) {
    const at = ifd + 2 + k * 12;
    const type = file.readUInt16LE(at + 2);
    const count = file.readUInt32LE(at + 4);
    const size = TYPE_BYTES[type];
    if (size === undefined) continue;
    const from = size * count <= 4 ? at + 8 : file.readUInt32LE(at + 8);
    if (from + size * count > file.length) throw new Error('glo30: header longer than expected');
    tags.set(file.readUInt16LE(at), Array.from({ length: count }, (_, i) => {
      const p = from + i * size;
      return size === 1 ? file.readUInt8(p) : size === 2 ? file.readUInt16LE(p) : size === 4 ? file.readUInt32LE(p) : file.readDoubleLE(p);
    }));
  }
  const all = (tag: number): number[] => {
    const v = tags.get(tag);
    if (!v) throw new Error(`glo30: TIFF tag ${tag} missing`);
    return v;
  };
  const one = (tag: number): number => all(tag)[0]!;
  if (one(258) !== 32 || one(339) !== 3 || one(317) !== 3 || ![8, 32946].includes(one(259))) throw new Error('glo30: not deflated float32 with predictor 3');
  const scale = all(33550);
  const tie = all(33922);
  // GTRasterTypeGeoKey (1025): 1, the tie point is the pixel's corner; 2, its centre.
  const keys = tags.get(34735) ?? [];
  let corner = true;
  for (let k = 4; k + 3 < keys.length; k += 4) if (keys[k] === 1025) corner = keys[k + 3] !== 2;
  const half = corner ? 0.5 : 0;
  return {
    width: one(256), height: one(257), blockWidth: one(322), blockHeight: one(323), offsets: all(324), sizes: all(325),
    dLng: scale[0]!, dLat: scale[1]!,
    lng0: tie[3]! + (half - tie[0]!) * scale[0]!,
    lat0: tie[4]! - (half - tie[1]!) * scale[1]!,
  };
};

/** One inflated block's floats: each row's bytes are split into planes, highest first, and stored as differences. */
export const undoFloatPredictor = (raw: Buffer, width: number, height: number): Float32Array => {
  const out = new Float32Array(width * height);
  const row = Buffer.alloc(width * 4);
  const value = Buffer.alloc(4);
  for (let r = 0; r < height; r += 1) {
    raw.copy(row, 0, r * width * 4, (r + 1) * width * 4);
    for (let i = 1; i < row.length; i += 1) row[i] = (row[i]! + row[i - 1]!) & 255;
    for (let c = 0; c < width; c += 1) {
      for (let b = 0; b < 4; b += 1) value[b] = row[b * width + c]!;
      out[r * width + c] = value.readFloatBE(0);
    }
  }
  return out;
};

export type HeightSampler = (lat: number, lng: number) => Promise<number>;

/** Heights in metres at any point; 0 on the open sea, where there is no file. */
export const glo30Sampler = (fetchImpl: typeof fetch = fetch): HeightSampler => {
  const read = async (url: string, from: number, to: number): Promise<Buffer | null> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await fetchImpl(url, { headers: { Range: `bytes=${from}-${to}` } });
        if (response.status === 404 || response.status === 403) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        return response.status === 206 ? bytes : bytes.subarray(from, to + 1);
      } catch (error) {
        if (attempt >= 3) throw new Error(`glo30: ${url}: ${String(error)}`, { cause: error });
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
      }
    }
  };
  const layouts = new Map<string, Promise<TiffLayout | null>>();
  const blocks = new Map<string, Promise<Float32Array>>();
  const kept = <T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> => {
    let held = map.get(key);
    if (!held) {
      held = make();
      map.set(key, held);
    }
    return held;
  };
  const pixel = async (url: string, layout: TiffLayout, column: number, line: number): Promise<number> => {
    const x = Math.max(0, Math.min(layout.width - 1, column));
    const y = Math.max(0, Math.min(layout.height - 1, line));
    const across = Math.ceil(layout.width / layout.blockWidth);
    const index = Math.floor(y / layout.blockHeight) * across + Math.floor(x / layout.blockWidth);
    const block = await kept(blocks, `${url}#${index}`, async () => {
      const from = layout.offsets[index]!;
      const bytes = await read(url, from, from + layout.sizes[index]! - 1);
      if (!bytes) throw new Error(`glo30: ${url}: block ${index} missing`);
      return undoFloatPredictor(inflateSync(bytes), layout.blockWidth, layout.blockHeight);
    });
    return block[(y % layout.blockHeight) * layout.blockWidth + (x % layout.blockWidth)]!;
  };
  return async (lat, lng) => {
    const url = glo30Url(Math.floor(lat), Math.floor(lng));
    const layout = await kept(layouts, url, async () => {
      const header = await read(url, 0, HEADER_BYTES - 1);
      return header && readTiffLayout(header);
    });
    if (!layout) return 0;
    const u = (lng - layout.lng0) / layout.dLng;
    const v = (layout.lat0 - lat) / layout.dLat;
    const c = Math.floor(u);
    const r = Math.floor(v);
    const [a, b, d, e] = [await pixel(url, layout, c, r), await pixel(url, layout, c + 1, r), await pixel(url, layout, c, r + 1), await pixel(url, layout, c + 1, r + 1)];
    const top = a + (b - a) * (u - c);
    return top + (d + (e - d) * (u - c) - top) * (v - r);
  };
};
