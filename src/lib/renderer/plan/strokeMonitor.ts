/**
 * #1142 FR5 — the stroke coach on the foot-stretcher: a SpeedCoach / CoxBox
 * style LCD showing the live split (top line, large) and stroke rate
 * (bottom line), as a small texture the engine writes to the monitor's
 * screen (`Monitor_Screen` in the scull GLB, uv from `screenUvs`).
 *
 * Drawn as seven-segment digits by this module, not with a font: it looks
 * like the real instrument, costs nothing to raster, and a test can read the
 * digits back off the pixels (`readStrokeMonitor`). Pure and GPU-free.
 */

export const STROKE_MONITOR_NODE = 'Monitor_Screen';

/** Texture size. 128 × 4 B rows meet WebGPU's 256 B `bytesPerRow` alignment. */
export const MONITOR_WIDTH = 128;
export const MONITOR_HEIGHT = 72;

/** LCD background and ink, as texel bytes (the vertex colour tints them). */
const BACKGROUND = 255;
const INK = 28;

/** The most often a changed readout is rewritten, in seconds. */
export const MONITOR_MIN_INTERVAL_S = 0.25;

export interface StrokeMonitorReadout {
  /** m:ss per 500 m, or `-:--` with no pace. */
  readonly split: string;
  /** Strokes per minute, whole, or `--`. */
  readonly rate: string;
}

/** Format the live numbers as the monitor shows them. */
export const strokeMonitorReadout = (paceSPer500: number, cadenceSpm: number): StrokeMonitorReadout => {
  const split =
    Number.isFinite(paceSPer500) && paceSPer500 > 0 && paceSPer500 < 6000
      ? `${Math.floor(paceSPer500 / 60)}:${String(Math.floor(paceSPer500 % 60)).padStart(2, '0')}`
      : '-:--';
  const rate =
    Number.isFinite(cadenceSpm) && cadenceSpm > 0 && cadenceSpm < 100 ? String(Math.round(cadenceSpm)) : '--';
  return { split, rate };
};

// Segments: a top, b top-right, c bottom-right, d bottom, e bottom-left,
// f top-left, g middle.
type Segment = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';
const SEGMENTS: readonly Segment[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

const GLYPHS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  '-': 'g',
};

interface LineStyle {
  /** Digit cell width and height, stroke, gap between cells, colon width. */
  readonly w: number;
  readonly h: number;
  readonly t: number;
  readonly gap: number;
  readonly colon: number;
  /** Top of the line, and the right edge it is aligned to. */
  readonly top: number;
  readonly right: number;
}

const SPLIT_LINE: LineStyle = { w: 20, h: 36, t: 4, gap: 5, colon: 6, top: 6, right: 122 };
const RATE_LINE: LineStyle = { w: 12, h: 20, t: 3, gap: 4, colon: 4, top: 48, right: 122 };

interface Cell {
  readonly char: string;
  readonly x: number;
  readonly style: LineStyle;
}

const cellWidth = (char: string, style: LineStyle): number => (char === ':' ? style.colon : style.w);

/** Right-aligned glyph cells for a line of text. */
const layoutLine = (text: string, style: LineStyle): Cell[] => {
  const cells: Cell[] = [];
  let x = style.right;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const char = text[i] ?? ' ';
    x -= cellWidth(char, style);
    cells.unshift({ char, x, style });
    x -= style.gap;
  }
  return cells;
};

type Rect = readonly [number, number, number, number];

/** Each segment's rectangle in a cell: [x0, y0, x1, y1), pixels. */
const segmentRect = (seg: Segment, x: number, s: LineStyle): Rect => {
  const { w, h, t, top } = s;
  const mid = top + Math.floor((h - t) / 2);
  switch (seg) {
    case 'a':
      return [x + t, top, x + w - t, top + t];
    case 'b':
      return [x + w - t, top + t, x + w, mid];
    case 'c':
      return [x + w - t, mid + t, x + w, top + h - t];
    case 'd':
      return [x + t, top + h - t, x + w - t, top + h];
    case 'e':
      return [x, mid + t, x + t, top + h - t];
    case 'f':
      return [x, top + t, x + t, mid];
    case 'g':
      return [x + t, mid, x + w - t, mid + t];
  }
};

const colonDots = (x: number, s: LineStyle): Rect[] => {
  const d = Math.max(2, Math.floor(s.colon * 0.67));
  const cx = x + Math.floor((s.colon - d) / 2);
  return [
    [cx, s.top + Math.floor(s.h * 0.28), cx + d, s.top + Math.floor(s.h * 0.28) + d],
    [cx, s.top + Math.floor(s.h * 0.66), cx + d, s.top + Math.floor(s.h * 0.66) + d],
  ];
};

const fillRect = (pixels: Uint8Array, [x0, y0, x1, y1]: Rect, value: number): void => {
  for (let y = Math.max(0, y0); y < Math.min(MONITOR_HEIGHT, y1); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(MONITOR_WIDTH, x1); x += 1) {
      const o = (y * MONITOR_WIDTH + x) * 4;
      pixels[o] = value;
      pixels[o + 1] = value;
      pixels[o + 2] = value;
      pixels[o + 3] = 255;
    }
  }
};

/** Raster a readout into an RGBA8 buffer (MONITOR_WIDTH × MONITOR_HEIGHT). */
export const rasterStrokeMonitor = (
  readout: StrokeMonitorReadout,
  out: Uint8Array = new Uint8Array(MONITOR_WIDTH * MONITOR_HEIGHT * 4),
): Uint8Array => {
  fillRect(out, [0, 0, MONITOR_WIDTH, MONITOR_HEIGHT], BACKGROUND);
  for (const [text, style] of [
    [readout.split, SPLIT_LINE],
    [readout.rate, RATE_LINE],
  ] as const) {
    for (const cell of layoutLine(text, style)) {
      if (cell.char === ':') {
        for (const dot of colonDots(cell.x, style)) fillRect(out, dot, INK);
        continue;
      }
      for (const seg of GLYPHS[cell.char] ?? '') fillRect(out, segmentRect(seg as Segment, cell.x, style), INK);
    }
  }
  return out;
};

const inkAt = (pixels: Uint8Array, [x0, y0, x1, y1]: Rect): boolean => {
  const x = Math.floor((x0 + x1) / 2);
  const y = Math.floor((y0 + y1) / 2);
  return (pixels[(y * MONITOR_WIDTH + x) * 4] ?? BACKGROUND) < 128;
};

const readLine = (pixels: Uint8Array, style: LineStyle, length: number, colonAt: number): string => {
  // Lay out a template of the right shape, then read each cell's segments.
  const template = Array.from({ length }, (_, i) => (i === colonAt ? ':' : '8')).join('');
  let text = '';
  for (const cell of layoutLine(template, style)) {
    if (cell.char === ':') {
      text += colonDots(cell.x, style).every((dot) => inkAt(pixels, dot)) ? ':' : ' ';
      continue;
    }
    const lit = SEGMENTS.filter((seg) => inkAt(pixels, segmentRect(seg, cell.x, style))).join('');
    const match = Object.entries(GLYPHS).find(([, segs]) => segs === lit);
    text += match ? match[0] : lit === '' ? ' ' : '?';
  }
  return text.trim();
};

/**
 * Read the digits back off a rastered monitor: the inverse of
 * `rasterStrokeMonitor` for any split up to 99:59 and rate up to 99.
 */
export const readStrokeMonitor = (pixels: Uint8Array): StrokeMonitorReadout => ({
  // Right-aligned, so a 4-character split fills the last four of five cells.
  split: readLine(pixels, SPLIT_LINE, 5, 2),
  rate: readLine(pixels, RATE_LINE, 2, -1),
});

/**
 * The monitor's refresh: `update` returns fresh pixels when the readout has
 * changed and at least `MONITOR_MIN_INTERVAL_S` has passed since the last
 * write, so a new split shows within that interval and the texture is
 * written at most four times a second.
 */
export interface StrokeMonitor {
  update(nowS: number, paceSPer500: number, cadenceSpm: number): Uint8Array | null;
  readonly shown: StrokeMonitorReadout | null;
}

export const createStrokeMonitor = (): StrokeMonitor => {
  const pixels = new Uint8Array(MONITOR_WIDTH * MONITOR_HEIGHT * 4);
  let shown: StrokeMonitorReadout | null = null;
  let lastWrite = -Infinity;
  return {
    get shown() {
      return shown;
    },
    update(nowS, paceSPer500, cadenceSpm) {
      const next = strokeMonitorReadout(paceSPer500, cadenceSpm);
      if (shown && next.split === shown.split && next.rate === shown.rate) return null;
      if (shown && nowS - lastWrite < MONITOR_MIN_INTERVAL_S) return null;
      shown = next;
      lastWrite = nowS;
      return rasterStrokeMonitor(next, pixels);
    },
  };
};
