/**
 * `foliage-cards` — a reed clump as crossed vertical cards cut from the reed
 * tile of the leaf atlas (`REED_TILE`): blade cards from the ground up, and a
 * plume card over each, in its own material so it keeps its own colour.
 * Cards are two-sided like the tree cards, with normals tilted up so the
 * clump is lit as foliage rather than as flat walls.
 */
import { ATLAS_GRID, rng } from './treeGen.mjs';
import { REED_PLUME_SHARE, REED_TILE } from './leafAtlas.mjs';

const tileUv = () => {
  const tw = 1 / ATLAS_GRID.columns;
  const th = 1 / ATLAS_GRID.rows;
  return { u0: (REED_TILE % ATLAS_GRID.columns) * tw, v0: Math.floor(REED_TILE / ATLAS_GRID.columns) * th, tw, th };
};

/**
 * Quads (each `{ base, yaw, width, bottom, top, vTop, vBottom, flip }`) to
 * two-sided geometry; `rect` the texture's u range (`{ u0, tw }`): the reed
 * tile by default, `{ u0: 0, tw: 1 }` for a card with its own texture.
 */
export const quadMesh = (quads, rect = tileUv()) => {
  const { u0, tw } = rect;
  const positions = new Float32Array(quads.length * 8 * 3);
  const normals = new Float32Array(quads.length * 8 * 3);
  const uvs = new Float32Array(quads.length * 8 * 2);
  const indices = new Uint32Array(quads.length * 12);
  quads.forEach((q, i) => {
    const rx = Math.cos(q.yaw);
    const rz = Math.sin(q.yaw);
    const h = q.width / 2;
    const corners = [
      [q.base[0] - rx * h, q.bottom, q.base[2] - rz * h],
      [q.base[0] + rx * h, q.bottom, q.base[2] + rz * h],
      [q.base[0] + rx * h + q.lean[0], q.top, q.base[2] + rz * h + q.lean[1]],
      [q.base[0] - rx * h + q.lean[0], q.top, q.base[2] - rz * h + q.lean[1]],
    ];
    // Face normal (horizontal) tilted well up.
    const n = [-rz * 0.45, 1, rx * 0.45];
    const l = Math.hypot(n[0], n[1], n[2]);
    const normal = [n[0] / l, n[1] / l, n[2] / l];
    const us = q.flip ? [1, 0] : [0, 1];
    const uv = [
      [u0 + us[0] * tw, q.vBottom],
      [u0 + us[1] * tw, q.vBottom],
      [u0 + us[1] * tw, q.vTop],
      [u0 + us[0] * tw, q.vTop],
    ];
    for (let side = 0; side < 2; side += 1) {
      for (let k = 0; k < 4; k += 1) {
        const vi = i * 8 + side * 4 + k;
        positions.set(corners[k], vi * 3);
        normals.set(normal, vi * 3);
        uvs.set(uv[k], vi * 2);
      }
    }
    const b = i * 8;
    indices.set([b, b + 1, b + 2, b, b + 2, b + 3, b + 4, b + 6, b + 5, b + 4, b + 7, b + 6], i * 12);
  });
  return { positions, normals, uvs, indices };
};

/**
 * A clump up to `height` m tall (each card `minShare`..1 of it) over a
 * footprint of `radius` m, or over the box `extent` (`{ x: [min, max], z:
 * [min, max] }`, metres): `count` blade cards, every `tanEvery`-th one tan
 * (`tan: true`; 0 for none), and a plume card over every other one
 * (`plumes: false`, a grass tuft: none, and the blades run full height).
 * `fullTexture` (`bank-grass`): each card cuts its own whole texture, not
 * the reed tile; `widthShare` a card's width over its height (0.32-0.44).
 * Returns `{ blades, plumes }` quads.
 */
export const reedClump = ({ height, radius = 0.5, extent, count, minShare = 0.72, tanEvery = 0, plumes: withPlumes = true, fullTexture = false, widthShare }, seed) => {
  const r = rng(seed);
  const { v0, th } = fullTexture ? { v0: 0, th: 1 } : tileUv();
  const vPlume = v0 + th * REED_PLUME_SHARE;
  const blades = [];
  const plumes = [];
  for (let k = 0; k < count; k += 1) {
    let base;
    if (extent) {
      base = [extent.x[0] + (extent.x[1] - extent.x[0]) * r(), 0, extent.z[0] + (extent.z[1] - extent.z[0]) * r()];
    } else {
      const a = r() * Math.PI * 2;
      const d = radius * Math.sqrt(r());
      base = [Math.cos(a) * d, 0, Math.sin(a) * d];
    }
    // Crossed: each card turned well away from the last.
    const yaw = (k * 2.399963) % Math.PI + (r() - 0.5) * 0.4;
    const tall = height * (minShare + (1 - minShare) * r());
    const width = tall * (widthShare ?? 0.32) * (1 + 0.375 * r());
    const lean = [(r() - 0.5) * 0.1 * tall, (r() - 0.5) * 0.1 * tall];
    const flip = r() < 0.5;
    const tan = tanEvery > 0 && k % tanEvery === 0;
    blades.push({ base, yaw, width, bottom: 0, top: withPlumes ? tall * 0.82 : tall, lean, vTop: fullTexture ? v0 : vPlume, vBottom: v0 + th, flip, tan });
    if (withPlumes && k % 2 === 0) {
      plumes.push({
        base: [base[0] + lean[0], 0, base[2] + lean[1]],
        yaw,
        width: width * 0.8,
        bottom: tall * 0.74,
        top: tall,
        lean: [lean[0] * 0.3, lean[1] * 0.3],
        vTop: v0,
        vBottom: vPlume,
        flip,
      });
    }
  }
  return { blades, plumes };
};
