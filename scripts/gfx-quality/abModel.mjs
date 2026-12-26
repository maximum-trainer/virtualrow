/**
 * Blind A/B page for the graphics lab (roadmap phase 7): two frames of the
 * same shot side by side, the viewer picks one, and only at the end does the
 * page say which variant was which. For features the numbers cannot settle.
 *
 * Pure: `ab.mjs` does the files.
 */

/** Mulberry32: a small seeded generator, so a session can be re-scored. */
const seeded = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * One pair a shot, the two variants on random sides, the shots in random order.
 * @returns {{ shot: string, left: string, right: string }[]}
 */
export const blindPairs = (shots, a, b, seed) => {
  const rand = seeded(seed);
  const pairs = shots.map((shot) => (rand() < 0.5 ? { shot, left: a, right: b } : { shot, left: b, right: a }));
  for (let i = pairs.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  return pairs;
};

/**
 * Picks are by side ('left' | 'right' | 'same'), keyed by shot; the tally is
 * by variant.
 */
export const tallyPicks = (pairs, picks) => {
  const [first] = pairs;
  const a = first ? [first.left, first.right].sort()[0] : 'a';
  const b = first ? [first.left, first.right].sort()[1] : 'b';
  const tally = { [a]: 0, [b]: 0, same: 0, unanswered: 0 };
  for (const p of pairs) {
    const pick = picks[p.shot];
    if (pick === 'left' || pick === 'right') tally[p[pick]] += 1;
    else if (pick === 'same') tally.same += 1;
    else tally.unanswered += 1;
  }
  return tally;
};

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The page. Variant names live only in the script's data until the reveal.
 * `imagePath(variant, shot)` gives each frame's src.
 */
export const renderAbHtml = ({ title, pairs, imagePath }) => {
  const rows = pairs.map((p, i) => `
<section class="pair" data-shot="${i}">
  <h2>${i + 1} / ${pairs.length}</h2>
  <div class="frames">
    <button class="pick" data-side="left"><img src="${escapeHtml(imagePath(p.left, p.shot))}" alt="left"></button>
    <button class="pick" data-side="right"><img src="${escapeHtml(imagePath(p.right, p.shot))}" alt="right"></button>
  </div>
  <button class="pick same" data-side="same">No difference</button>
  <p class="reveal"></p>
</section>`).join('');
  const data = JSON.stringify(pairs).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Blind A/B: ${escapeHtml(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:15px/1.4 system-ui,sans-serif;margin:0 auto;max-width:1400px;padding:1rem;background:#1b1d1f;color:#e6e6e6}
.frames{display:flex;gap:.5rem}.frames .pick{flex:1;padding:0;border:3px solid transparent;background:none;cursor:pointer}
.frames img{width:100%;display:block}.pick.chosen{border-color:#e8b04a}
.same{margin:.5rem 0;padding:.4rem 1rem}.same.chosen{background:#e8b04a;color:#000}
.pair{margin-bottom:2rem}#result{font-size:1.1rem;white-space:pre-line}
</style></head><body>
<h1>Pick the better frame</h1>
<p>Each pair is the same moment drawn two ways, on random sides. Click the one that looks better, or "No difference". The answer shows after the last pick.</p>
${rows}
<button id="done">Show the result</button>
<p id="result"></p>
<script>
const pairs = ${data};
const picks = {};
document.querySelectorAll('.pair').forEach((sec) => {
  sec.querySelectorAll('.pick').forEach((btn) => btn.addEventListener('click', () => {
    sec.querySelectorAll('.pick').forEach((b) => b.classList.remove('chosen'));
    btn.classList.add('chosen');
    picks[pairs[Number(sec.dataset.shot)].shot] = btn.dataset.side;
  }));
});
document.getElementById('done').addEventListener('click', () => {
  const names = [pairs[0].left, pairs[0].right].sort();
  const tally = { [names[0]]: 0, [names[1]]: 0, same: 0, unanswered: 0 };
  document.querySelectorAll('.pair').forEach((sec) => {
    const p = pairs[Number(sec.dataset.shot)];
    const pick = picks[p.shot];
    if (pick === 'left' || pick === 'right') tally[p[pick]] += 1;
    else if (pick === 'same') tally.same += 1;
    else tally.unanswered += 1;
    sec.querySelector('.reveal').textContent = p.shot + ': left ' + p.left + ', right ' + p.right;
  });
  document.getElementById('result').textContent =
    names[0] + ': ' + tally[names[0]] + '\\n' + names[1] + ': ' + tally[names[1]] +
    '\\nno difference: ' + tally.same + '\\nunanswered: ' + tally.unanswered +
    '\\n\\npicks: ' + JSON.stringify(picks);
});
</script>
</body></html>
`;
};
