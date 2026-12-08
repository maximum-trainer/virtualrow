#!/usr/bin/env node
/**
 * Stand the generated models upright: the route models (tier-r, #449) and
 * the mountain kit (tier-m, #972), which the same generator writes.
 *
 * The llm-cad run writes its models the way CAD draws them, +Z up, and glTF
 * and the engine are +Y up. The hand-built kit carries the quarter turn that
 * stands a model up (`_to_gltf_axes` in `build_scenery.py`, a root rotation
 * on the built parts); the generated models never got one, so the engine
 * drew every one lying on its back, its height along the ground.
 *
 * This gives each scene root of a generated GLB that same turn, (x, y, z) to
 * (x, z, -y). It edits the GLB's JSON only: no vertex is read, moved or
 * re-encoded, so a compressed file stays byte for byte what it was beyond
 * its node table. A file already stood up is marked in its scene's extras
 * and left alone, so a second run changes nothing.
 *
 *   node scripts/scenery-upright.mjs [--dry-run]
 *
 * Run first in `build:assets`, before `compress-scenery.mjs` measures a new
 * model, so the bounds it records are the upright ones. The bounds already
 * recorded for a model stood up here are turned with it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The tiers the llm-cad run writes, +Z up. */
const GENERATED_TIERS = ['tier-r', 'tier-m'].map((tier) => path.join(ROOT, 'public', 'assets', 'scenery', tier));
const REPORT = path.join(ROOT, 'assets-src', 'scenery', 'compression-report.json');

const HALF = Math.SQRT1_2;
/** A quarter turn about +X that takes +Z to +Y: (x, y, z) to (x, z, -y). */
const TURN = [-HALF, 0, 0, HALF];
/** What a stood-up scene carries in its extras. */
export const UPRIGHT_MARK = 'Y';

/** (x, y, z) to (x, z, -y). */
export const turnPoint = ([x, y, z]) => [x, z, -y || 0];

const multiplyQuat = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];

/** A column-major 4x4 with the turn applied after it. */
const turnMatrix = (m) => {
  const out = [...m];
  for (let column = 0; column < 4; column += 1) {
    const [x, y, z] = [m[column * 4], m[column * 4 + 1], m[column * 4 + 2]];
    [out[column * 4], out[column * 4 + 1], out[column * 4 + 2]] = turnPoint([x, y, z]);
  }
  return out;
};

/**
 * Turn every scene root of a glTF JSON so +Z becomes +Y, in place.
 *
 * @param {{nodes?: object[], scenes?: {nodes?: number[], extras?: object}[]}} json
 * @returns {boolean} whether anything changed
 */
export const standUp = (json) => {
  let changed = false;
  for (const scene of json.scenes ?? []) {
    if (scene.extras?.upAxis === UPRIGHT_MARK) continue;
    for (const index of scene.nodes ?? []) {
      const node = json.nodes[index];
      if (node.matrix) {
        node.matrix = turnMatrix(node.matrix);
        continue;
      }
      if (node.translation) node.translation = turnPoint(node.translation);
      node.rotation = multiplyQuat(TURN, node.rotation ?? [0, 0, 0, 1]);
    }
    scene.extras = { ...scene.extras, upAxis: UPRIGHT_MARK };
    changed = true;
  }
  return changed;
};

/** A box `[minX, minY, minZ, maxX, maxY, maxZ]`, turned with its model. */
export const turnBounds = ([minX, minY, minZ, maxX, maxY, maxZ]) => [minX, minZ, -maxY || 0, maxX, maxZ, -minY || 0];

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

/**
 * Stand a GLB up.
 *
 * @param {Buffer} glb
 * @returns {Buffer | null} the new file, or null when it already stands
 */
export const standUpGlb = (glb) => {
  if (glb.readUInt32LE(0) !== GLB_MAGIC || glb.readUInt32LE(16) !== JSON_CHUNK) throw new Error('not a GLB');
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));
  if (!standUp(json)) return null;
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  // A chunk is a whole number of 4 bytes; JSON is padded with spaces.
  if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
  const rest = glb.subarray(20 + jsonLength);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(glb.readUInt32LE(4), 4);
  header.writeUInt32LE(20 + text.length + rest.length, 8);
  header.writeUInt32LE(text.length, 12);
  header.writeUInt32LE(JSON_CHUNK, 16);
  return Buffer.concat([header, text, rest]);
};

const glbsUnder = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return glbsUnder(full);
        return entry.name.endsWith('.glb') ? [full] : [];
      })
    : [];

const main = () => {
  const dryRun = process.argv.includes('--dry-run');
  const report = fs.existsSync(REPORT) ? JSON.parse(fs.readFileSync(REPORT, 'utf8')) : { models: {} };
  const byPath = new Map(Object.values(report.models).map((entry) => [entry.path, entry]));
  let stood = 0;
  const files = GENERATED_TIERS.flatMap(glbsUnder);
  for (const file of files) {
    const out = standUpGlb(fs.readFileSync(file));
    if (!out) continue;
    stood += 1;
    const entry = byPath.get(path.relative(ROOT, file).split(path.sep).join('/'));
    if (entry?.bounds) entry.bounds = turnBounds(entry.bounds);
    if (!dryRun) fs.writeFileSync(file, out);
  }
  if (stood > 0 && !dryRun) fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`${files.length} generated models, ${stood} stood up${dryRun ? ' (dry run)' : ''}.`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
