// #1713 — built courses' private bundles in Workers KV (free plan, no card).
// KV gives values up to 25 MiB and 1,000 writes a day on the free plan; a
// bundle is ≤ 8 MB (MAX_BUNDLE_BYTES) and a bake writes its head and chunks,
// so the budget holds. This adapts a KV namespace to the BundleStore the
// built-course routes use.
import type { BundleStore } from './builtCourses';

/** The slice of KVNamespace this adapter needs (structural, so tests can fake it). */
export interface BundleKv {
  get(key: string, type: 'text'): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export function kvBundleStore(kv: BundleKv): BundleStore {
  return {
    async get(key) {
      const text = await kv.get(key, 'text');
      if (text === null) return null;
      return { text: async () => text, size: new TextEncoder().encode(text).byteLength };
    },
    put: (key, value) => kv.put(key, value),
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) await kv.delete(key);
    },
    async list({ prefix }) {
      const objects: { key: string }[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await kv.list(cursor === undefined ? { prefix } : { prefix, cursor });
        objects.push(...page.keys.map((k) => ({ key: k.name })));
        if (page.list_complete || !page.cursor) return { objects };
        cursor = page.cursor;
      }
    },
  };
}
