// #1654 FR2 — the Thursday bake of next week's course, and the guard that a
// re-bake never replaces a complete bundle with a partial one.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isDowngrade, keepComplete, nextCourse } from '../../scripts/route-of-the-week-bake.mjs';

const full = { courseId: '142', waterway: { line: [] }, landscape: { a: 1 }, elevation: [1, 2] };
const noElevation = { ...full, elevation: [] };

describe('route-of-the-week bake (#1654 FR2)', () => {
  it('a bundle missing a layer the published one has is a downgrade', () => {
    expect(isDowngrade(noElevation, full)).toBe(true);
    expect(isDowngrade({ ...full, landscape: null }, full)).toBe(true);
    expect(isDowngrade(full, noElevation)).toBe(false);
    expect(isDowngrade(full, full)).toBe(false);
    expect(isDowngrade(noElevation, noElevation)).toBe(false);
  });

  it('keeps the published bundle back when the new bake is partial, chunks too', () => {
    const root = mkdtempSync(join(tmpdir(), 'rotw-bake-'));
    const out = join(root, 'out');
    const existing = join(root, 'existing');
    mkdirSync(out);
    mkdirSync(existing);
    writeFileSync(join(existing, '142.json'), JSON.stringify(full));
    writeFileSync(join(out, '142.json'), JSON.stringify(noElevation));
    writeFileSync(join(out, '142.c0.json'), '{}');
    writeFileSync(join(existing, '61.json'), JSON.stringify(noElevation));
    writeFileSync(join(out, '61.json'), JSON.stringify(full));
    writeFileSync(join(out, '7.json'), JSON.stringify(noElevation));
    expect(keepComplete(out, existing)).toEqual(['142']);
    expect(existsSync(join(out, '142.json'))).toBe(false);
    expect(existsSync(join(out, '142.c0.json'))).toBe(false);
    expect(existsSync(join(out, '61.json'))).toBe(true);
    expect(existsSync(join(out, '7.json'))).toBe(true);
  });

  it('reads next week’s course from the Worker, or nothing', async () => {
    const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
    expect(await nextCourse('https://api.test/', reply({ next: { routeId: '142' } }) as unknown as typeof fetch)).toBe('142');
    expect(await nextCourse('https://api.test', reply({ next: null }) as unknown as typeof fetch)).toBeNull();
    expect(await nextCourse('https://api.test', reply({}, 503) as unknown as typeof fetch)).toBeNull();
    expect(await nextCourse('https://api.test', reply({ next: { routeId: '1; rm -rf /' } }) as unknown as typeof fetch)).toBeNull();
    expect(await nextCourse(undefined)).toBeNull();
  });
});
