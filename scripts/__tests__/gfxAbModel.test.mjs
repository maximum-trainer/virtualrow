import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { blindPairs, renderAbHtml, tallyPicks } from '../gfx-quality/abModel.mjs';

const shots = ['chase-bridge-midday', 'chase-bank-golden', 'phone-chase-medium', 'phone-chase-low'];

describe('blindPairs', () => {
  it('gives every shot one pair holding both variants, one per side', () => {
    const pairs = blindPairs(shots, 'flat', 'swell', 7);
    expect(pairs.map((p) => p.shot).sort()).toEqual([...shots].sort());
    for (const p of pairs) {
      expect([p.left, p.right].sort()).toEqual(['flat', 'swell']);
    }
  });

  it('is the same for the same seed, so a session can be scored later', () => {
    expect(blindPairs(shots, 'a', 'b', 42)).toEqual(blindPairs(shots, 'a', 'b', 42));
  });

  it('puts the first variant on the left for some shots and on the right for others', () => {
    // Over many seeds, a side never always holds the same variant.
    const lefts = new Set();
    for (let seed = 1; seed <= 20; seed += 1) {
      for (const p of blindPairs(shots, 'a', 'b', seed)) lefts.add(p.left);
    }
    expect(lefts).toEqual(new Set(['a', 'b']));
  });

  it('keeps the pairing law for any shot list and seed', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/), { maxLength: 12 }),
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      (list, seed) => {
        const pairs = blindPairs(list, 'x', 'y', seed);
        return pairs.length === list.length
          && pairs.every((p) => p.left !== p.right && [p.left, p.right].every((v) => v === 'x' || v === 'y'));
      },
    ));
  });
});

describe('tallyPicks', () => {
  const pairs = [
    { shot: 's1', left: 'a', right: 'b' },
    { shot: 's2', left: 'b', right: 'a' },
    { shot: 's3', left: 'a', right: 'b' },
  ];

  it('maps each side picked back to its variant', () => {
    expect(tallyPicks(pairs, { s1: 'left', s2: 'left', s3: 'right' })).toEqual({ a: 1, b: 2, same: 0, unanswered: 0 });
  });

  it('counts "same" and unanswered shots apart', () => {
    expect(tallyPicks(pairs, { s1: 'same', s2: 'right' })).toEqual({ a: 1, b: 0, same: 1, unanswered: 1 });
  });
});

describe('renderAbHtml', () => {
  const pairs = blindPairs(['s1', 's2'], 'flat', 'swell', 3);
  const html = renderAbHtml({ title: 'water', pairs, imagePath: (variant, shot) => `${variant}/${shot}.png` });

  it('is a page that shows each pair', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    for (const p of pairs) {
      expect(html).toContain(`${p.left}/${p.shot}.png`);
      expect(html).toContain(`${p.right}/${p.shot}.png`);
    }
  });

  it('names no variant in the visible text before the reveal', () => {
    // Cut the reveal script by position, not by an HTML-filtering regexp
    // (CodeQL js/bad-tag-filter); the page is our own, with one script.
    const start = html.indexOf('<script');
    const end = html.lastIndexOf('</script>');
    const withoutScript = start < 0 ? html : html.slice(0, start) + html.slice(end + '</script>'.length);
    const visible = withoutScript.replace(/<img[^>]*>/g, '');
    expect(visible).not.toMatch(/flat|swell/);
  });
});
