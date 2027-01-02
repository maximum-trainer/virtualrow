// `block-setbacks` — the flat seven-storey block with a set-back top storey.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETBACK_BASES, SETBACK_SHARE, setbackId } from '../blockSetbacks';

describe('setbackId', () => {
  it('steps back the top storey of about its share of the flat blocks, stably per building', () => {
    for (const base of SETBACK_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => setbackId(base, id));
      expect(ids.filter((v) => v === `${base}-setback`).length / 4000).toBeCloseTo(SETBACK_SHARE, 1);
      expect(ids.every((v) => v === base || v === `${base}-setback`)).toBe(true);
    }
  });

  it('leaves the pitched blocks and every other model as they are', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-large-hip', 'd-osm-residential-large-mansard', 'd-osm-apartments-large', 'd-osm-commercial-large'), fc.nat(), (base, id) => setbackId(base, id) === base),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of SETBACK_BASES) expect(manifest.models[`${base}-setback`]).toBeDefined();
  });
});
