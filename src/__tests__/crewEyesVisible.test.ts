/**
 * The rower's eyes show (found 2026-12-22).
 *
 * `crew_body.py` set the eyes 81 mm in front of the head's centre, but the
 * cranium's front at eye height is ~92 mm out: 99 % of each eye lay inside
 * the skull and every rower, male or female, had a blank face. This reads
 * the shipped GLBs and casts a ray at each eye from in front of the face:
 * part of every eye must be the first thing it meets.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const BOAT = path.resolve(__dirname, '..', '..', 'public', 'assets', 'boat');
type V = [number, number, number];

/** World-space triangles of every mesh node whose name passes `keep`. */
const triangles = (doc: Document, keep: (name: string) => boolean): V[][] => {
  const out: V[][] = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || !keep(node.getName())) continue;
    const m = (node as Node).getWorldMatrix();
    const world = (p: number[]): V => [
      m[0] * p[0]! + m[4] * p[1]! + m[8] * p[2]! + m[12],
      m[1] * p[0]! + m[5] * p[1]! + m[9] * p[2]! + m[13],
      m[2] * p[0]! + m[6] * p[1]! + m[10] * p[2]! + m[14],
    ];
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const idx = prim.getIndices();
      const n = idx ? idx.getCount() : pos.getCount();
      const at = (i: number): V => world(pos.getElement(idx ? idx.getScalar(i) : i, []));
      for (let i = 0; i + 2 < n; i += 3) out.push([at(i), at(i + 1), at(i + 2)]);
    }
  }
  return out;
};

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Distance along `dir` from `o` to triangle `t`, or Infinity (Möller–Trumbore). */
const hit = (o: V, dir: V, t: V[]): number => {
  const e1 = sub(t[1]!, t[0]!);
  const e2 = sub(t[2]!, t[0]!);
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return Infinity;
  const s = sub(o, t[0]!);
  const u = dot(s, p) / det;
  if (u < 0 || u > 1) return Infinity;
  const q = cross(s, e1);
  const v = dot(dir, q) / det;
  if (v < 0 || u + v > 1) return Infinity;
  const d = dot(e2, q) / det;
  return d > 0 ? d : Infinity;
};

const centroid = (tris: V[][]): V => {
  const c: V = [0, 0, 0];
  let n = 0;
  for (const t of tris) for (const p of t) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; n += 1; }
  return [c[0] / n, c[1] / n, c[2] / n];
};

describe('the rower has eyes to see', () => {
  for (const file of ['scull-male.glb', 'scull-female.glb', 'scull-male.lod0_hq.glb', 'scull-female.lod0_hq.glb']) {
    it(`${file}: a ray from in front of the face reaches each eye before the head`, { timeout: 60_000 }, async () => {
      await MeshoptDecoder.ready;
      const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
      const doc = await io.read(path.join(BOAT, file));
      const eyes = triangles(doc, (n) => n.startsWith('Head_Eyes'));
      const head = triangles(doc, (n) => /^Head(_\d+)?$/.test(n) || n === 'Neck');
      expect(eyes.length).toBeGreaterThan(0);
      expect(head.length).toBeGreaterThan(0);
      const c = centroid(head);
      const e = centroid(eyes);
      const f: V = [e[0] - c[0], 0, e[2] - c[2]];
      const len = Math.hypot(f[0], f[2]);
      const fwd: V = [f[0] / len, 0, f[2] / len];
      const back: V = [-fwd[0], 0, -fwd[2]];
      const side = cross([0, 1, 0], fwd);
      // One eye each side of the face's mid-plane; per eye, the share of its
      // vertices the ray meets before any head triangle.
      for (const sign of [-1, 1]) {
        const pts = eyes.flat().filter((p) => sign * dot(sub(p, c), side) > 0);
        expect(pts.length, `eye on side ${sign}`).toBeGreaterThan(0);
        let seen = 0;
        for (const p of pts) {
          const o: V = [p[0] + fwd[0] * 0.5, p[1], p[2] + fwd[2] * 0.5];
          const toEye = 0.5;
          const first = Math.min(...head.map((t) => hit(o, back, t)));
          if (first >= toEye - 1e-4) seen += 1;
        }
        expect(seen / pts.length, `share of the side-${sign} eye in view`).toBeGreaterThan(0.2);
      }
    });
  }
});
