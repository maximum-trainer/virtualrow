#!/usr/bin/env node
/**
 * `woodhill-cards` — the wooded hillside (`f11-hillside-wooded`) as leaf
 * cards over solid cores, as `treeline-cards` did for the treeline strip.
 *
 * The kit's woodhill rebuild (`kit-woodhill`, removed; was `_f11_natural` in
 * scripts/scenery_kit/tier_f.py) is 55 smooth ellipsoid crowns over a hill
 * mass; on a phone across the water it reads as a pile of green balls
 * (reports/gfx/svp237). Same layout here (the kit's envelope, crown sizes
 * and heights), each crown a low-poly core in the shade green wrapped in
 * alpha-tested broadleaf cards from the shared atlas. The mass stays a
 * core: the crowns close over it.
 *
 *   node scripts/build-woodhill-cards.mjs   → public/assets/backdrop/woodhill-cards/
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { buildCardRung } from './build-treeline-cards.mjs';
import { rng } from './tree-cards/treeGen.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'assets', 'backdrop', 'woodhill-cards');
const ID = 'f11-hillside-wooded';

/** The kit recipe's numbers (tier_f.py `WOODHILL_*`), metres. */
/** The kit envelope's half extents, metres (89 x 53 m). */
const ENVELOPE = [44.5, 26.5];
export const WOODHILL = { half: [40, 24], massTop: 12, sunk: 1.5, topMax: 17, crowns: 55 };

/**
 * Rungs. The kit's are 6,126 / 1,916 / 32,000 triangles, all solid; cards
 * need more, and a woodhill stands a few times a course, far off.
 */
export const RUNGS = {
  '': { triangles: 16000, coreSegments: 8, coreRings: 6 },
  '.lod1': { triangles: 5200, coreSegments: 6, coreRings: 4 },
  '.lod0_hq': { triangles: 32000, coreSegments: 8, coreRings: 6 },
};

/** Kit greens (palette.py CANOPY, TREELINE, HEDGE) and the shade (SHADOW). */
const GREENS = ['#3A5E3A', '#3A5238', '#3E6B32'];
const SHADE = '#26402A';

/** The mass's surface height (m) at (x, z), as `_woodhill_ground`. */
export const woodhillGround = (x, z) => {
  const [hx, hz] = WOODHILL.half;
  const q = 1 - (x / hx) ** 2 - (z / hz) ** 2;
  return -WOODHILL.sunk + (WOODHILL.massTop + WOODHILL.sunk) * Math.sqrt(Math.max(0, q));
};

/** The mass and the crowns, `{ centre, radii }` in metres, y up. Pure. */
export const woodhillShapes = (seed = 111) => {
  const r = rng(seed);
  const u = (a, b) => a + (b - a) * r();
  const [hx, hz] = WOODHILL.half;
  const mass = { kind: 'mound', centre: [0, -WOODHILL.sunk, 0], radii: [hx, WOODHILL.massTop + WOODHILL.sunk, hz] };
  const crowns = [];
  for (let tries = 0; crowns.length < WOODHILL.crowns && tries < 4000; tries += 1) {
    const x = u(-hx, hx) * 0.92;
    const z = u(-hz, hz) * 0.92;
    if ((x / hx) ** 2 + (z / hz) ** 2 > 0.85) continue;
    const rad = u(4, 6.5);
    const ry = rad * 0.8;
    // Inside the kit's 89 x 53 m footprint (the relief planner scales by it).
    const cx = Math.max(-ENVELOPE[0] + rad, Math.min(ENVELOPE[0] - rad, x));
    const cz = Math.max(-ENVELOPE[1] + rad, Math.min(ENVELOPE[1] - rad, z));
    const y = Math.min(woodhillGround(cx, cz) + 0.15 * rad, WOODHILL.topMax - ry);
    crowns.push({ kind: 'crown', centre: [cx, y, cz], radii: [rad, ry, rad] });
  }
  return { mass, crowns };
};

const main = async () => {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  fs.mkdirSync(OUT, { recursive: true });
  const { mass, crowns } = woodhillShapes();
  for (const [suffix, rung] of Object.entries(RUNGS)) {
    const { bytes, cards, triangles } = await buildCardRung(rung, {
      id: ID, shapes: [mass, ...crowns], cardShapes: crowns, greens: GREENS, shade: SHADE, cardSeed: 11,
    });
    fs.writeFileSync(path.join(OUT, `${ID}${suffix}.glb`), bytes);
    console.log(`${ID}${suffix}`.padEnd(32), `${cards} cards`.padStart(12), `${triangles} tris`.padStart(12), `${bytes.length} B`);
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
