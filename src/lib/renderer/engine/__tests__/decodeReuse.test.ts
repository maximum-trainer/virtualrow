// #870 FR4 — a GLB shared by a model and its silhouettes is fetched once.
import { describe, expect, it, vi } from 'vitest';
import { createDecodeReuse } from '../decodeReuse';

describe('createDecodeReuse', () => {
  it('fetches a URL once while it is in flight and shares the result', async () => {
    const decode = vi.fn(async (key: string) => ({ key }));
    const once = createDecodeReuse(decode);
    const [a, b] = await Promise.all([
      once('f46-hill-ridge-far', '/f46.glb', 'tier-f'),
      once('f46-hill-ridge-far@far', '/f46.glb', 'tier-f'),
    ]);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
  });

  it('reuses a recently settled decode', async () => {
    const decode = vi.fn(async (key: string) => ({ key }));
    const once = createDecodeReuse(decode);
    await once('a', '/a.glb', 'none');
    await once('a@mid', '/a.glb', 'none');
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('keeps only the last few URLs, evicting the least recently used', async () => {
    const decode = vi.fn(async (key: string) => ({ key }));
    const once = createDecodeReuse(decode, 2);
    await once('a', '/a.glb', 'none');
    await once('b', '/b.glb', 'none');
    await once('a', '/a.glb', 'none'); // a is now the most recent
    await once('c', '/c.glb', 'none'); // evicts b
    await once('a', '/a.glb', 'none');
    expect(decode).toHaveBeenCalledTimes(3);
    await once('b', '/b.glb', 'none');
    expect(decode).toHaveBeenCalledTimes(4);
  });

  it('forgets a failed decode so the next ask fetches again', async () => {
    let fail = true;
    const decode = vi.fn(async () => {
      if (fail) throw new Error('503');
      return { ok: true };
    });
    const once = createDecodeReuse(decode);
    await expect(once('a', '/a.glb', 'none')).rejects.toThrow('503');
    fail = false;
    await expect(once('a', '/a.glb', 'none')).resolves.toEqual({ ok: true });
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('different URLs are fetched separately', async () => {
    const decode = vi.fn(async (key: string) => ({ key }));
    const once = createDecodeReuse(decode);
    await Promise.all([once('a', '/a.glb', 'none'), once('a.lod1', '/a.lod1.glb', 'none')]);
    expect(decode).toHaveBeenCalledTimes(2);
  });
});
