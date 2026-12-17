import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { keepLabelsClear, remoteChipWidthPx, REMOTE_CHIP_HEIGHT_PX, type LabelExclusion } from '../remoteRowerLabel';

// #1524 (UX-16) FR1 — boat labels keep out of the caption, the demo notice,
// the standings and the minimap.
const boxOf = (l: { x: number; y: number; text: string }): LabelExclusion => {
  const w = remoteChipWidthPx(l.text);
  return { left: l.x - w / 2, right: l.x + w / 2, top: l.y - REMOTE_CHIP_HEIGHT_PX, bottom: l.y };
};
const meets = (a: LabelExclusion, b: LabelExclusion): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const caption: LabelExclusion = { left: 400, top: 64, right: 624, bottom: 112 };
const demo: LabelExclusion = { left: 16, top: 600, right: 340, bottom: 630 };
const standings: LabelExclusion = { left: 16, top: 16, right: 220, bottom: 200 };
const minimap: LabelExclusion = { left: 800, top: 16, right: 1008, bottom: 220 };

describe('keepLabelsClear', () => {
  it('moves a label under the place caption to just below it', () => {
    const [moved] = keepLabelsClear([{ x: 512, y: 90, text: 'Bot 3  -2 m' }], [caption], 768);
    expect(moved!.y).toBe(112 + REMOTE_CHIP_HEIGHT_PX + 2);
    expect(meets(boxOf(moved!), caption)).toBe(false);
  });

  it('leaves a clear label where it is (same object)', () => {
    const label = { x: 512, y: 400, text: 'Bot 1  +4 m' };
    expect(keepLabelsClear([label], [caption], 768)[0]).toBe(label);
  });

  it('goes above a box near the bottom edge rather than off the canvas', () => {
    const [moved] = keepLabelsClear([{ x: 100, y: 620, text: 'Bot 2  -9 m' }], [demo], 640);
    expect(moved!.y).toBe(600 - 2);
  });

  it('five opponents and a caption: no label meets a HUD box or another label', () => {
    const labels = [0, 1, 2, 3, 4].map((i) => ({ x: 470 + i * 20, y: 95 + i * 3, text: `Bot ${i + 1}  -${i} m` }));
    const out = keepLabelsClear(labels, [caption, demo, standings, minimap], 768);
    for (const l of out) for (const e of [caption, demo, standings, minimap]) expect(meets(boxOf(l), e)).toBe(false);
    for (let i = 0; i < out.length; i += 1)
      for (let j = i + 1; j < out.length; j += 1) expect(meets(boxOf(out[i]!), boxOf(out[j]!))).toBe(false);
  });

  it('property: any label set ends clear of a single top-centre caption', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ x: fc.integer({ min: 300, max: 700 }), y: fc.integer({ min: 40, max: 140 }) }), { maxLength: 6 }),
        (pts) => {
          const out = keepLabelsClear(pts.map((p, i) => ({ ...p, text: `Bot ${i}  +1 m` })), [caption], 768);
          return out.every((l) => !meets(boxOf(l), caption));
        },
      ),
    );
  });
});
