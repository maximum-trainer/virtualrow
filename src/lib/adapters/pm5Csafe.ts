/**
 * Minimal CSAFE framing for the PM5 control service (#1147 FR2).
 *
 * The PM5 takes CSAFE frames on its control transmit characteristic
 * (CE060021) and answers on control receive (CE060022). Concept2's PM
 * CSAFE spec: a standard frame is
 *
 *   0xF1  contents…  checksum  0xF2
 *
 * where the checksum is the XOR of every content byte, and any of
 * 0xF0–0xF3 inside contents or checksum is byte-stuffed as 0xF3 followed by
 * (byte − 0xF0). PM-specific commands ride inside the CSAFE_SETUSERCFG1
 * wrapper (0x1A, length, commands…), as PyRow and Concept2's samples send
 * them. Only the drag-factor read is implemented: CSAFE_PM_GET_DRAGFACTOR
 * (0xC1), answered with one byte.
 *
 * Pure, framework-free, strict-ready.
 */

export const CSAFE_EXT_FRAME_START = 0xf0;
export const CSAFE_FRAME_START = 0xf1;
export const CSAFE_FRAME_STOP = 0xf2;
export const CSAFE_STUFF = 0xf3;
export const CSAFE_SETUSERCFG1 = 0x1a;
export const CSAFE_PM_GET_DRAGFACTOR = 0xc1;

const needsStuffing = (b: number): boolean => b >= 0xf0 && b <= 0xf3;

const stuff = (bytes: readonly number[]): number[] =>
  bytes.flatMap((b) => (needsStuffing(b) ? [CSAFE_STUFF, b - 0xf0] : [b]));

const xor = (bytes: readonly number[]): number => bytes.reduce((acc, b) => acc ^ b, 0);

/** Wrap contents in a standard CSAFE frame, with checksum and stuffing. */
export const buildCsafeFrame = (contents: readonly number[]): Uint8Array<ArrayBuffer> =>
  new Uint8Array([CSAFE_FRAME_START, ...stuff([...contents, xor(contents)]), CSAFE_FRAME_STOP]);

/** CSAFE_SETUSERCFG1 { CSAFE_PM_GET_DRAGFACTOR } — `F1 1A 01 C1 DA F2`. */
export const encodeGetDragFactor = (): Uint8Array<ArrayBuffer> =>
  buildCsafeFrame([CSAFE_SETUSERCFG1, 0x01, CSAFE_PM_GET_DRAGFACTOR]);

/**
 * Unframe a CSAFE response: strip start/stop, undo stuffing, check the
 * checksum. Returns the contents (status byte first), or `null` when the
 * bytes are not one valid frame.
 */
export const unframeCsafe = (raw: Uint8Array): number[] | null => {
  const start = raw.indexOf(CSAFE_FRAME_START);
  const stop = raw.lastIndexOf(CSAFE_FRAME_STOP);
  if (start < 0 || stop <= start) return null;
  const body: number[] = [];
  for (let i = start + 1; i < stop; i++) {
    const b = raw[i] ?? 0;
    if (b === CSAFE_STUFF) {
      const next = raw[i + 1];
      if (next === undefined || next > 0x03) return null;
      body.push(0xf0 + next);
      i += 1;
    } else {
      body.push(b);
    }
  }
  if (body.length < 2) return null;
  const checksum = body.pop() as number;
  if (xor(body) !== checksum) return null;
  return body;
};

/**
 * Walk `id, length, data…` command responses and return the data of the
 * first one whose id is `want`, looking inside a CSAFE_SETUSERCFG1 wrapper.
 */
const findResponse = (items: readonly number[], want: number): number[] | null => {
  let i = 0;
  while (i + 1 < items.length) {
    const id = items[i] ?? 0;
    const len = items[i + 1] ?? 0;
    const data = items.slice(i + 2, i + 2 + len);
    if (data.length < len) return null;
    if (id === want) return data;
    if (id === CSAFE_SETUSERCFG1) {
      const inner = findResponse(data, want);
      if (inner) return inner;
    }
    i += 2 + len;
  }
  return null;
};

/**
 * Read the drag factor from a CSAFE_PM_GET_DRAGFACTOR response. `null` when
 * the bytes are not that response. A PM5 that has not seen the flywheel
 * spin since power-on answers 0, which is returned as is.
 */
export const parseDragFactorResponse = (raw: Uint8Array): number | null => {
  const contents = unframeCsafe(raw);
  if (!contents) return null;
  // contents[0] is the CSAFE status byte; responses follow it.
  const data = findResponse(contents.slice(1), CSAFE_PM_GET_DRAGFACTOR);
  if (!data || data.length < 1) return null;
  return data[0] ?? null;
};
