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

  describe('#1582', () => {
    // The side camera at the start: boats nose-to-tail, their chips stacked
    // under the caption and into the race call below it.
    const call: LabelExclusion = { left: 330, top: 250, right: 694, bottom: 330 };
    const button: LabelExclusion = { left: 420, top: 336, right: 604, bottom: 372 };

    it('FR1 a stack under the caption clears the race call and its button too', () => {
      const labels = [0, 1, 2].map((i) => ({ x: 512, y: 270 + i * 26, text: `Bot ${i + 1}  0 m` }));
      const out = keepLabelsClear(labels, [caption, call, button], 768);
      for (const l of out) for (const e of [caption, call, button]) expect(meets(boxOf(l), e)).toBe(false);
    });

    it('FR2 a label is never placed partly above the top of the view', () => {
      const [moved] = keepLabelsClear([{ x: 512, y: 6, text: 'Bot 3  0 m' }], [], 768);
      expect(boxOf(moved!).top).toBeGreaterThanOrEqual(0);
    });

    it('FR2 a label with no clear place inside the view is left out, never clipped at the top', () => {
      const tall: LabelExclusion = { left: 400, top: 10, right: 624, bottom: 760 };
      expect(keepLabelsClear([{ x: 512, y: 300, text: 'Bot 1  0 m' }], [tall], 768)).toEqual([]);
    });

    it('property: no chip ever extends above the view', () => {
      fc.assert(
        fc.property(
          fc.array(fc.record({ x: fc.integer({ min: 0, max: 1000 }), y: fc.integer({ min: -40, max: 700 }) }), { maxLength: 6 }),
          (pts) =>
            keepLabelsClear(pts.map((p, i) => ({ ...p, text: `Bot ${i}  +1 m` })), [caption, call, button, standings, minimap], 768).every(
              (l) => boxOf(l).top >= 0,
            ),
        ),
      );
    });
  });
});
