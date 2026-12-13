/**
 * Run `fn` over `items` with at most `limit` running at once, in order of
 * starting; resolves when every call has settled (a rejection is the
 * caller's to catch inside `fn`).
 */
export const mapWithLimit = async <T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> => {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await fn(item!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
};

/** #287 / #870 FR5 — GLB fetches the start runs at once (the static host answers 503 past ~20). */
export const START_FETCH_CONCURRENCY = 12;
