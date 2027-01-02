#!/usr/bin/env node
/**
 * The puppet crews' two cheapest rungs (`boat-lod`), from the full models:
 *
 *   <name>-far.glb     a boat some eighty metres off: small fittings left out,
 *                      parts that move, paint and show together made one node
 *   <name>-shadow.glb  what casts the shadow at any distance: one node for each
 *                      thing that moves, no colours to keep apart
 *
 *   node scripts/build-distant-boats.mjs [--out <dir>]
 *
 * Every node keeps a name and a place of the full model, so the same rig poses
 * it, the same picker paints it and the same rules hide it. Run it after
 * `build-light-boats.mjs`; it can be run again at any time.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, prune, quantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BOATS = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'public', 'assets', 'boat');
/** Faces meeting at less than this keep one smooth normal. */
const CREASE_COS = Math.cos((50 * Math.PI) / 180);

/** A node of each side: `#` in a pattern or name is Left, then Right. */
const bothSides = (rows) => rows.flatMap(([node, parts, error]) => (node.includes('#') ? ['Left', 'Right'].map((s) => [node.replace('#', s), new RegExp(parts.replaceAll('#', s)), error]) : [[node, new RegExp(parts), error]]));

/** [node kept, the nodes it takes in, how far the surface may move in metres]. */
const FAR = bothSides([
  ['Hull', '^Hull$', 0.006],
  ['Hull_Underside', '^Hull_Underside$', 0.006],
  ['Sheer_Trim', '^(Sheer_Trim|Splashboard_Trim|BowBall)$', 0.006],
  ['Deck', '^(Deck|Cockpit|SlideDeck)$', 0.006],
  ['LeftRig_Stay1', '^(Left|Right)(Rig_Stay\\d|Gate)$', 0.008],
  ['#Oar_Shaft', '^#Oar_(Shaft|Grip|Collar)$', 0.006],
  ['#Oar_Blade', '^#Oar_Blade$', 0.008],
  ['Pelvis', '^Pelvis$', 0.012],
  ['Torso_Spine', '^Torso_(Spine|Shoulders)$', 0.01],
  ['Torso_Band_Trim', '^Torso_(Band|Collar)_Trim$', 0.006],
  ['Head_Wood', '^(Head|Neck)_Wood$', 0.008],
  ...['Short', 'Long', 'Buzz', 'Bun'].map((h) => [`Hair_${h}_Carved`, `^Hair_${h}_`, 0.008]),
  ['Hat_Cap_Crown', '^Hat_Cap_(Crown|Brim)$', 0.006],
  ['Hat_Visor_Band', '^Hat_Visor_', 0.006],
  ['Hat_Beanie_Dome', '^Hat_Beanie_', 0.006],
  ['#Arm_Upper_Sleeve', '^#Arm_Upper_Sleeve$', 0.008],
  ['#Arm_Upper_Wood', '^#Arm_Upper_Wood$', 0.008],
  ['#Arm_Upper_Jacket', '^#Arm_Upper_Jacket$', 0.008],
  ['#Arm_Fore_Wood', '^#(Arm_Fore|Hand)_Wood$', 0.008],
  ['#Arm_Fore_Jacket', '^#Arm_Fore_Jacket$', 0.008],
  ['#Thigh', '^#Thigh$', 0.01],
  ['#Thigh_Wood', '^#Thigh_Wood$', 0.01],
  ['#Thigh_Trouser', '^#Thigh_Trouser$', 0.01],
  ['#Shin_Wood', '^#Shin_Wood$', 0.01],
  ['#Shin_Trouser', '^#Shin_Trouser$', 0.01],
  ['#Foot', '^#Foot$', 0.01],
]);

const SHADOW = bothSides([
  ['Hull', '^(Hull|Hull_Underside|Deck|Splashboard_Trim|(Left|Right)(Rig_Stay\\d|Gate|Foot))$', 0.006],
  ['#Oar_Shaft', '^#Oar_(Shaft|Blade)$', 0.006],
  ['Pelvis', '^Pelvis$', 0.008],
  ['Torso_Spine', '^(Torso_(Spine|Shoulders)|Neck_Wood)$', 0.006],
  ['Head_Wood', '^(Head_Wood|Hair_Short_Carved)$', 0.006],
  ['#Arm_Upper_Sleeve', '^#Arm_Upper_(Sleeve|Wood)$', 0.006],
  ['#Arm_Fore_Wood', '^#(Arm_Fore|Hand)_Wood$', 0.006],
  ['#Thigh', '^#Thigh(_Wood)?$', 0.006],
  ['#Shin_Wood', '^#Shin_Wood$', 0.006],
]);

const RUNGS = [
  { suffix: '-far.glb', table: FAR },
  { suffix: '-shadow.glb', table: SHADOW },
];

/** Column-major a × b. */
const times = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0));
/** The inverse of an affine matrix. */
const inverse = (m) => {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const r = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d].map((v) => v / det);
  const t = [0, 1, 2].map((k) => -(r[k] * m[12] + r[3 + k] * m[13] + r[6 + k] * m[14]));
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, ...t, 1];
};
const at = (m, [x, y, z]) => [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]);

/** The nodes' surfaces as one, in scull space, its corners welded by place alone. */
const gather = (nodes) => {
  const points = [];
  const index = [];
  const seen = new Map();
  for (const node of nodes) {
    const world = node.getWorldMatrix();
    for (const primitive of node.getMesh().listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      for (const corner of primitive.getIndices().getArray()) {
        const p = at(world, position.getElement(corner, []));
        const key = p.map((v) => Math.round(v * 2e4)).join();
        if (!seen.has(key)) {
          seen.set(key, points.length);
          points.push(p);
        }
        index.push(seen.get(key));
      }
    }
  }
  return { points, index };
};

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a, b) => a.map((v, k) => v - b[k]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => a.map((v) => v / (Math.hypot(...a) || 1));

/** Vertices with normals smooth across gentle edges and split at the sharp ones. */
const shaded = (points, index) => {
  const faces = [];
  const around = new Map();
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [points[index[i]], points[index[i + 1]], points[index[i + 2]]];
    faces.push(cross(minus(b, a), minus(c, a)));
    for (let k = 0; k < 3; k += 1) around.set(index[i + k], [...(around.get(index[i + k]) ?? []), i / 3]);
  }
  const out = { position: [], normal: [], index: [] };
  const seen = new Map();
  index.forEach((v, i) => {
    const own = unit(faces[Math.floor(i / 3)]);
    const near = around.get(v).map((f) => faces[f]).filter((n) => dot(unit(n), own) > CREASE_COS);
    const n = unit(near.reduce((s, m) => s.map((q, k) => q + m[k]), [0, 0, 0]));
    const key = `${v}|${n.map((q) => Math.round(q * 60)).join()}`;
    if (!seen.has(key)) {
      seen.set(key, out.position.length / 3);
      out.position.push(...points[v]);
      out.normal.push(...n);
    }
    out.index.push(seen.get(key));
  });
  return out;
};

const simplified = ({ points, index }, error) =>
  Array.from(MeshoptSimplifier.simplify(new Uint32Array(index), new Float32Array(points.flat()), 3, 0, error, ['ErrorAbsolute', 'Prune'])[0]);

/** Put a scull-space surface into `node`, in the node's own frame. */
const fill = (document, node, surface) => {
  const local = inverse(node.getWorldMatrix());
  const turn = [...local.slice(0, 12), 0, 0, 0, 1];
  const buffer = document.getRoot().listBuffers()[0];
  const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const mapped = (flat, m, tidy) => new Float32Array(Array.from({ length: flat.length / 3 }, (_, i) => tidy(at(m, flat.slice(i * 3, i * 3 + 3)))).flat());
  const material = node.getMesh().listPrimitives()[0].getMaterial();
  const primitive = document.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', accessor('VEC3', mapped(surface.position, local, (p) => p)))
    .setAttribute('NORMAL', accessor('VEC3', mapped(surface.normal, turn, unit)))
    .setIndices(accessor('SCALAR', new Uint16Array(surface.index)));
  return document.createMesh(node.getName()).addPrimitive(primitive);
};

const rebuilt = async (io, file, table) => {
  const document = await io.read(file);
  await document.transform(dequantize());
  const nodes = document.getRoot().listNodes().filter((n) => n.getMesh());
  const meshes = new Map(table.map(([name, parts, error]) => {
    const target = nodes.find((n) => n.getName() === name);
    const { points, index } = gather(nodes.filter((n) => parts.test(n.getName())));
    return [target, fill(document, target, shaded(points, simplified({ points, index }, error)))];
  }));
  for (const node of nodes) node.setMesh(meshes.get(node) ?? null);
  await document.transform(prune(), quantize(), meshopt({ encoder: MeshoptEncoder }));
  document.getRoot().setExtras({});
  const triangles = document.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
  return { bytes: await io.writeBinary(document), triangles, nodes: meshes.size };
};

const main = async () => {
  const arg = process.argv.indexOf('--out');
  const out = arg > 0 ? process.argv[arg + 1] : BOATS;
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  for (const file of fs.readdirSync(BOATS).filter((f) => /^scull-puppet-\w+\.glb$/.test(f)).sort()) {
    for (const { suffix, table } of RUNGS) {
      const name = file.replace(/\.glb$/, suffix);
      const { bytes, triangles, nodes } = await rebuilt(io, path.join(BOATS, file), table);
      fs.writeFileSync(path.join(out, name), bytes);
      console.log(`${name}: ${triangles} triangles, ${nodes} nodes, ${Math.round(bytes.byteLength / 1024)} KB`);
    }
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
