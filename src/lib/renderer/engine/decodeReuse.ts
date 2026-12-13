/**
 * #870 FR4 — one fetch per GLB URL. A model and its distant silhouettes
 * (`…@far`, `…@mid`) share one GLB and arrive in the same start window, so
 * a decode already in flight, or one of the last few settled, is reused
 * rather than fetched again. Callers only read the decoded arrays (they are
 * copied into GPU buffers), so two registrations can share them. A failed
 * decode is forgotten, so the next ask tries again.
 */
export const DECODE_REUSE_MAX = 8;

export const createDecodeReuse = <Look, Out>(
  decode: (key: string, url: string, look: Look) => Promise<Out>,
  max: number = DECODE_REUSE_MAX,
) => {
  const decodes = new Map<string, Promise<Out>>();
  return (key: string, url: string, look: Look): Promise<Out> => {
    const cached = decodes.get(url);
    if (cached) {
      // Most recently used goes to the back of the eviction order.
      decodes.delete(url);
      decodes.set(url, cached);
      return cached;
    }
    const pending = decode(key, url, look);
    decodes.set(url, pending);
    pending.catch(() => {
      if (decodes.get(url) === pending) decodes.delete(url);
    });
    while (decodes.size > max) {
      const oldest = decodes.keys().next();
      if (oldest.done) break;
      decodes.delete(oldest.value);
    }
    return pending;
  };
};
