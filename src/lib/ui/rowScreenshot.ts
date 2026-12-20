/**
 * #1578 — the row's end-of-row screenshot.
 *
 * The ride's canvas host registers where a frame can be grabbed from; when a
 * row ends, the ride session grabs one before the row screen goes, encodes it
 * as a JPEG, and keeps it here by session id for the summary to post with the
 * row. Only the latest row's screenshot is kept.
 */
import { encodeFrameJpeg, type JpegEncoder, type RawFrame } from '../utils/frameJpeg';

type FrameSource = () => Promise<RawFrame | null>;

let source: FrameSource | null = null;
let latest: { sessionId: string; shot: Promise<Blob | null> } | null = null;

/** The canvas host's grab. Returns the unregister function. */
export function setRowFrameSource(next: FrameSource): () => void {
  source = next;
  return () => {
    if (source === next) source = null;
  };
}

/** Grab and encode now, while the scene is still on screen. A no-op without a live scene. */
export function captureRowScreenshot(sessionId: string, encode?: JpegEncoder): void {
  const grab = source;
  if (!grab) {
    latest = null;
    return;
  }
  const shot = grab()
    .then((frame) => (frame ? encodeFrameJpeg(frame, encode) : null))
    .catch(() => null);
  latest = { sessionId, shot };
}

/** The screenshot for that row, or null if none was taken. */
export function rowScreenshotFor(sessionId: string): Promise<Blob | null> {
  return latest && latest.sessionId === sessionId ? latest.shot : Promise.resolve(null);
}

export function __resetRowScreenshotForTests(): void {
  source = null;
  latest = null;
}
