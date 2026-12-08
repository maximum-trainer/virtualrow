#!/usr/bin/env node
/**
 * Give a model with no CAD source an HQ rung, from its shipped mesh.
 *
 * The mountains (`tier-m`) and the route-specific models (`tier-r`) are
 * generated output: no script in this repository rebuilds them, so
 * `build_scenery.py --lod hq` cannot tessellate them finer. What their LOD0
 * does still hold is its vertex normals, and `refineCurved` uses those to
 * put the curve back into every smooth-shaded edge (see
 * `scenery-refine.mjs`). Hillsides, crowns, arches, silos and riprap come
 * out rounder; flat walls and decks are untouched.
 *
 * The route-specific models are then dressed by material: frames and sills
 * round windows, planks on doors, seams down roofs, coursed blocks on
 * masonry, stiffeners on girders, stones on riprap, tufts on grass.
 *
 *   node scripts/build-scenery-hq-from-mesh.mjs [--dry-run] [--force]
 *
 * Writes `<id>.lod0_hq.glb`, uncompressed, beside every LOD0 that has no
 * HQ file; `npm run build:assets` then compresses it, bakes its occlusion
 * and lists it in the manifest. A model neither step can add to gets no
 * HQ file, because it would be its LOD0 again. `--force` rebuilds the files
 * this script owns (the tiers in `TIERS`) and no others.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { clearNodeTransform, dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { raycaster } from './scenery-ao.mjs';
import { dress } from './scenery-detail.mjs';
import { refineCurved, smoothNormals } from './scenery-refine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCENERY = path.join(ROOT, 'public', 'assets', 'scenery');
/** The tiers with no CAD source. Every other tier's HQ comes from `build_scenery.py`. */
const TIERS = ['tier-m', 'tier-r'];
/** What `compress-scenery.mjs` would cut an HQ model back to anyway. */
const TRIANGLE_CEILING = 32_000;
const MAX_LEVELS = 2;
/** The tiers whose materials are named for what they are, and so can be dressed. */
const DRESSED_TIERS = ['tier-r'];
/**
 * The up the detail is built about. The generated models are drawn z-up and
 * stood up by `scenery-upright.mjs`, a turn this script bakes into the
 * vertices it reads: run that first on a model fresh from a run.
 */
const DRESSED_UP = [0, 1, 0];
/** Faces turning more than this apart meet at a hard edge and are not rounded. */
const CREASE_DEGREES = 40;
const HQ_SUFFIX = '.lod0_hq.glb';

/** Per-corner copies of an accessor, as floats. */
const corners = (accessor, indices, size) => {
  const out = new Float32Array(indices.length * size);
  const element = [];
  for (let i = 0; i < indices.length; i += 1) {
    accessor.getElement(indices[i], element);
    for (let c = 0; c < size; c += 1) out[i * size + c] = element[c];
  }
  return out;
};

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

  const written = [];
  const flat = [];
  const under = (dir) =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((entry) =>
            entry.isDirectory()
              ? under(path.join(dir, entry.name))
              : entry.name.endsWith('.glb') && !entry.name.includes('.lod')
                ? [path.join(dir, entry.name)]
                : [],
          )
          .sort()
      : [];
  for (const tier of TIERS) {
    for (const file of under(path.join(SCENERY, tier))) {
      const id = path.basename(file, '.glb');
      const hqFile = file.replace(/\.glb$/, HQ_SUFFIX);
      if (fs.existsSync(hqFile) && !force) continue;

      const document = await io.read(file);
      await document.transform(dequantize());
      for (const node of document.getRoot().listNodes()) {
        if (node.getMesh()) clearNodeTransform(node);
      }

      // Everything into one soup, so an edge shared by two primitives is
      // decided once; the tag says which primitive a triangle goes back to.
      const primitives = [];
      for (const mesh of document.getRoot().listMeshes()) {
        for (const primitive of mesh.listPrimitives()) {
          if (primitive.getAttribute('POSITION') && primitive.getAttribute('NORMAL')) primitives.push(primitive);
        }
      }
      const extra = ['TEXCOORD_0', 'COLOR_0'].filter((semantic) =>
        primitives.every((primitive) => primitive.getAttribute(semantic)),
      );
      const sizes = extra.map((semantic) => primitives[0].getAttribute(semantic).getElementSize());
      const parts = primitives.map((primitive, tag) => {
        const position = primitive.getAttribute('POSITION');
        const indices = primitive.getIndices()
          ? primitive.getIndices().getArray()
          : Uint32Array.from({ length: position.getCount() }, (_, i) => i);
        const whole = indices.subarray(0, indices.length - (indices.length % 3));
        const normals = corners(primitive.getAttribute('NORMAL'), whole, 3);
        for (let i = 0; i < normals.length; i += 3) {
          const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
          normals[i] /= length;
          normals[i + 1] /= length;
          normals[i + 2] /= length;
        }
        return {
          tag,
          positions: corners(position, whole, 3),
          normals,
          attributes: extra.map((semantic, i) => corners(primitive.getAttribute(semantic), whole, sizes[i])),
        };
      });
      const join = (pick, size) => {
        const out = new Float32Array(parts.reduce((n, part) => n + pick(part).length, 0));
        let at = 0;
        for (const part of parts) {
          out.set(pick(part), at);
          at += pick(part).length;
        }
        return { size, data: out };
      };
      const positions = join((part) => part.positions, 3).data;
      const authored = join((part) => part.normals, 3).data;
      // The curve comes from what the faces say about the surface, which a
      // flat-shaded model's own normals do not; those are kept for shading.
      const { normals: smooth, faceNormals } = smoothNormals(positions, { creaseDegrees: CREASE_DEGREES });
      const before = positions.length / 9;
      const primitiveOf = parts.flatMap((part) => new Array(part.positions.length / 9).fill(part.tag));
      const tags = Uint32Array.from({ length: before }, (_, t) => {
        // Flat-shaded where every corner carries its own face's normal.
        let flatShaded = 1;
        for (let c = 0; c < 3; c += 1) {
          const at = t * 9 + c * 3;
          const dot =
            authored[at] * faceNormals[t * 3] +
            authored[at + 1] * faceNormals[t * 3 + 1] +
            authored[at + 2] * faceNormals[t * 3 + 2];
          if (dot < 0.996) flatShaded = 0;
        }
        return primitiveOf[t] * 2 + flatShaded;
      });
      const soup = {
        positions,
        normals: smooth,
        attributes: [{ size: 3, data: authored }, ...extra.map((_, i) => join((part) => part.attributes[i], sizes[i]))],
        tags,
      };

      // As many passes as stay under the ceiling, then fewer.
      let refined = null;
      for (let levels = MAX_LEVELS; levels >= 1; levels -= 1) {
        const attempt = refineCurved(soup, { levels });
        if (attempt.positions.length / 9 <= TRIANGLE_CEILING || levels === 1) {
          refined = attempt;
          break;
        }
      }
      // Then dressed by what each material says it is (see `scenery-detail.mjs`).
      // The mountains are bare terrain and stay as refined.
      const detail = DRESSED_TIERS.some((dressed) => file.includes(path.join(SCENERY, dressed)))
        ? dress(
            primitives.map((primitive, tag) => {
              const mine = [];
              for (let k = 0; k < refined.tags.length; k += 1) {
                if (refined.tags[k] >> 1 === tag) mine.push(...refined.positions.subarray(k * 9, k * 9 + 9));
              }
              const material = primitive.getMaterial();
              return {
                name: material?.getName() ?? '',
                colour: material ? material.getBaseColorFactor().slice(0, 3) : [0.7, 0.7, 0.7],
                positions: Float32Array.from(mine),
              };
            }),
            { seed: [...id].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7), cast: raycaster(refined.positions), up: DRESSED_UP },
          )
        : [];
      const added = detail.reduce((n, soup) => n + soup.positions.length / 9, 0);
      const after = refined.positions.length / 9 + added;
      if (after === before) {
        flat.push(id);
        if (fs.existsSync(hqFile) && !dryRun) fs.rmSync(hqFile);
        continue;
      }

      const buffer = document.getRoot().listBuffers()[0];
      primitives.forEach((primitive, tag) => {
        const mine = [];
        for (let t = 0; t < refined.tags.length; t += 1) if (refined.tags[t] >> 1 === tag) mine.push(t);
        const take = (data, size) => {
          const out = new Float32Array(mine.length * 3 * size);
          mine.forEach((t, i) => out.set(data.subarray(t * 3 * size, (t + 1) * 3 * size), i * 3 * size));
          return out;
        };
        const set = (semantic, type, array) => {
          const old = primitive.getAttribute(semantic);
          primitive.setAttribute(semantic, document.createAccessor().setType(type).setArray(array).setBuffer(buffer));
          if (old && old.listParents().length <= 1) old.dispose();
        };
        const oldIndices = primitive.getIndices();
        primitive.setIndices(null);
        if (oldIndices && oldIndices.listParents().length <= 1) oldIndices.dispose();
        set('POSITION', 'VEC3', take(refined.positions, 3));
        // Shaded as authored: a faceted model stays faceted, on its new,
        // finer faces; a smooth one keeps its interpolated normals.
        const shading = take(refined.attributes[0].data, 3);
        const placed = take(refined.positions, 3);
        mine.forEach((t, i) => {
          const p = placed.subarray(i * 9, i * 9 + 9);
          let n = null;
          if (refined.tags[t] & 1) {
            const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]];
            const v = [p[6] - p[0], p[7] - p[1], p[8] - p[2]];
            n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          }
          for (let c = 0; c < 3; c += 1) {
            const at = i * 9 + c * 3;
            const m = n ?? [shading[at], shading[at + 1], shading[at + 2]];
            const length = Math.hypot(m[0], m[1], m[2]) || 1;
            shading.set([m[0] / length, m[1] / length, m[2] / length], at);
          }
        });
        set('NORMAL', 'VEC3', shading);
        extra.forEach((semantic, i) => {
          const type = ['SCALAR', 'VEC2', 'VEC3', 'VEC4'][sizes[i] - 1];
          set(semantic, type, take(refined.attributes[i + 1].data, sizes[i]));
        });
        // Anything else was per vertex of the old mesh (baked occlusion); the pipeline bakes it again.
        for (const semantic of primitive.listSemantics()) {
          if (!['POSITION', 'NORMAL', ...extra].includes(semantic)) primitive.setAttribute(semantic, null);
        }
      });
      const host = document.getRoot().listMeshes()[0];
      detail.forEach((soup, i) => {
        const normals = new Float32Array(soup.positions.length);
        for (let k = 0; k < soup.positions.length; k += 9) {
          const p = soup.positions.subarray(k, k + 9);
          const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]];
          const v = [p[6] - p[0], p[7] - p[1], p[8] - p[2]];
          const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          const length = Math.hypot(n[0], n[1], n[2]) || 1;
          for (let c = 0; c < 3; c += 1) normals.set([n[0] / length, n[1] / length, n[2] / length], k + c * 3);
        }
        const material = document
          .createMaterial(`detail-${i}`)
          .setBaseColorFactor([...soup.colour, 1])
          .setRoughnessFactor(0.9)
          .setMetallicFactor(0);
        host.addPrimitive(
          document
            .createPrimitive()
            .setMaterial(material)
            .setAttribute('POSITION', document.createAccessor().setType('VEC3').setArray(soup.positions).setBuffer(buffer))
            .setAttribute('NORMAL', document.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer)),
        );
      });
      // Written plain: `compress-scenery.mjs` takes it from here like any CAD export.
      for (const extension of document.getRoot().listExtensionsUsed()) {
        if (['EXT_meshopt_compression', 'KHR_mesh_quantization'].includes(extension.extensionName)) extension.dispose();
      }
      if (!dryRun) fs.writeFileSync(hqFile, await io.writeBinary(document));
      written.push(id);
      console.log(`${id.padEnd(46)} ${String(before).padStart(6)} -> ${String(after).padStart(6)} tris`);
    }
  }
  console.log(
    `\n${written.length} HQ models written.${flat.length ? ` Nothing to add to: ${flat.join(', ')}` : ''}`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
