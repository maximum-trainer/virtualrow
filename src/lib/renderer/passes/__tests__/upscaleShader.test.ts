// `upscale-sharp` — the upscale shader runs at the screen's full pixel count,
// so its fetches a pixel are pinned.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const wgsl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'upscale.wgsl'), 'utf8');
const fragment = wgsl.slice(wgsl.indexOf('fn fs_main'));

describe('upscale.wgsl', () => {
  it('fetches nine times a pixel: five bicubic taps and the four clamp texels', () => {
    expect(fragment.match(/\btap\(/g)).toHaveLength(5);
    expect(fragment.match(/textureLoad\(/g)).toHaveLength(4);
    expect(fragment).not.toContain('textureSampleLevel(');
  });

  it('renormalises the five-tap cross and clamps to the four nearest texels', () => {
    expect(fragment).toContain('/ (wc + wn + ws + ww + we)');
    expect(fragment).toContain('return vec4<f32>(clamp(sharp, lo, hi), 1.0);');
  });

  it('takes the unsharp step against the bilinear blend of the same four texels', () => {
    expect(fragment).toContain('let soft = mix(mix(a, b, f.x), mix(d, e, f.x), f.y);');
  });
});
