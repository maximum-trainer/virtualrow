import { describe, expect, it } from 'vitest';
import { kvBundleStore, type BundleKv } from '../src/kvBundleStore';

// #1713 — the KV store behind built courses' bundles: get/put/delete/list
// with KV's paged list, as the built-course routes expect of a BundleStore.

class MemoryKv implements BundleKv {
  readonly map = new Map<string, string>();
  constructor(private readonly pageSize = 1000) {}
  async get(key: string) { return this.map.get(key) ?? null; }
  async put(key: string, value: string) { this.map.set(key, value); }
  async delete(key: string) { this.map.delete(key); }
  async list({ prefix, cursor }: { prefix: string; cursor?: string }) {
    const names = [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const keys = names.slice(start, start + this.pageSize).map((name) => ({ name }));
    const next = start + this.pageSize;
    return next < names.length ? { keys, list_complete: false, cursor: String(next) } : { keys, list_complete: true };
  }
}

describe('kvBundleStore', () => {
  it('reads back what it stored, with its byte size, and null for a missing key', async () => {
    const store = kvBundleStore(new MemoryKv());
    await store.put('v1/k.json', '{"é":1}');
    const got = await store.get('v1/k.json');
    expect(await got?.text()).toBe('{"é":1}');
    expect(got?.size).toBe(8); // é is two bytes
    expect(await store.get('v1/none.json')).toBeNull();
  });

  it('lists every key under a prefix across KV pages, and deletes a list of keys', async () => {
    const kv = new MemoryKv(2);
    const store = kvBundleStore(kv);
    for (const name of ['v1/a.json', 'v1/a.c0.json', 'v1/a.c1.json', 'v1/b.json']) await store.put(name, '{}');
    const { objects } = await store.list({ prefix: 'v1/a.' });
    expect(objects.map((o) => o.key).sort()).toEqual(['v1/a.c0.json', 'v1/a.c1.json', 'v1/a.json']);
    await store.delete(objects.map((o) => o.key));
    expect([...kv.map.keys()]).toEqual(['v1/b.json']);
  });
});
