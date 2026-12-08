import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
// @ts-expect-error — a build script, plain JavaScript with JSDoc types.
import { standUp, standUpGlb, turnBounds, turnPoint } from '../../scripts/scenery-upright.mjs';

interface GltfNode {
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  matrix?: number[];
}
interface Gltf {
  nodes: GltfNode[];
  scenes: { nodes: number[]; extras?: Record<string, unknown> }[];
}
const stand = standUp as (json: Gltf) => boolean;
const standGlb = standUpGlb as (glb: Buffer) => Buffer | null;
const point = turnPoint as (p: number[]) => number[];
const bounds = turnBounds as (b: number[]) => number[];

const ROOT = path.resolve(__dirname, '..', '..');
const TIER_R = path.join(ROOT, 'public/assets/scenery/tier-r');

/** Rotate `p` by the unit quaternion `q` (xyzw). */
const rotate = ([x, y, z, w]: number[], p: number[]): number[] => {
  const [px, py, pz] = p as [number, number, number];
  const [qx, qy, qz, qw] = [x!, y!, z!, w!];
  const tx = 2 * (qy * pz - qz * py);
  const ty = 2 * (qz * px - qx * pz);
  const tz = 2 * (qx * py - qy * px);
  return [px + qw * tx + (qy * tz - qz * ty), py + qw * ty + (qz * tx - qx * tz), pz + qw * tz + (qx * ty - qy * tx)];
};

describe('standing a route model upright', () => {
  it('takes what CAD calls up to what glTF calls up', () => {
    expect(point([0, 0, 1])).toEqual([0, 1, 0]);
    expect(point([1, 2, 3])).toEqual([1, 3, -2]);
  });

  it('turns a root node about its own translation and scale', () => {
    const json: Gltf = {
      nodes: [{ translation: [0, 6050, 4200], scale: [2, 2, 2] }],
      scenes: [{ nodes: [0] }],
    };
    expect(stand(json)).toBe(true);
    const node = json.nodes[0]!;
    expect(node.translation).toEqual([0, 4200, -6050]);
    expect(node.scale).toEqual([2, 2, 2]);
    // A point one unit up the mesh's own Z ends one unit up Y.
    const up = rotate(node.rotation!, [0, 0, 1]);
    expect(up[0]).toBeCloseTo(0, 6);
    expect(up[1]).toBeCloseTo(1, 6);
    expect(up[2]).toBeCloseTo(0, 6);
  });

  it('turns a root given as a matrix', () => {
    const identityAt = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];
    const json: Gltf = { nodes: [{ matrix: identityAt }], scenes: [{ nodes: [0] }] };
    stand(json);
    expect(json.nodes[0]!.matrix).toEqual([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 5, 7, -6, 1]);
  });

  it('leaves a model it has already stood up alone', () => {
    const json: Gltf = { nodes: [{ translation: [1, 2, 3] }], scenes: [{ nodes: [0] }] };
    stand(json);
    const once = JSON.stringify(json);
    expect(stand(json)).toBe(false);
    expect(JSON.stringify(json)).toBe(once);
  });

  it('turns a recorded bounding box with its model', () => {
    expect(bounds([-8400, -6600, 0, 8400, 6600, 13500])).toEqual([-8400, 0, -6600, 8400, 13500, 6600]);
  });
});

describe('the shipped route models', () => {
  const files = fs
    .readdirSync(TIER_R, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.glb'))
    .map((name) => path.join(TIER_R, name));

  it('are all stood up already', () => {
    expect(files.length).toBeGreaterThan(200);
    const lying = files.filter((file) => standGlb(fs.readFileSync(file)) !== null);
    expect(lying.map((file) => path.basename(file))).toEqual([]);
  });

  it('stand on the ground, taller than they are sunk', { timeout: 120_000 }, async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    // A villa, a bell tower and a lift bridge: tall things whose height is unmistakable.
    const tall: [string, number][] = [
      ['123/r-123-white-alster-villa.glb', 13_500],
      ['125/r-125-harvard-house-bell-tower.glb', 39_000],
      ['140/r-140-aarkanaal-lift-bridge.lod0_hq.glb', 21_600],
    ];
    for (const [name, height] of tall) {
      const document = await io.read(path.join(TIER_R, name));
      const { min, max } = getBounds(document.getRoot().listScenes()[0]!);
      expect(max[1] - min[1], `${name} height (mm)`).toBeGreaterThan(height * 0.97);
      expect(max[1] - min[1], `${name} height (mm)`).toBeLessThan(height * 1.03);
      expect(min[1], `${name} base (mm)`).toBeGreaterThan(-1500);
    }
  });
});

describe('the shipped mountain kit', () => {
  const TIER_M = path.join(ROOT, 'public/assets/scenery/tier-m');
  const files = fs
    .readdirSync(TIER_M, { encoding: 'utf8' })
    .filter((name) => name.endsWith('.glb'))
    .map((name) => path.join(TIER_M, name));

  it('is stood up, like the route models the same generator writes', () => {
    expect(files.length).toBeGreaterThanOrEqual(18);
    const lying = files.filter((file) => standGlb(fs.readFileSync(file)) !== null);
    expect(lying.map((file) => path.basename(file))).toEqual([]);
  });

  it('rises from the ground: every mountain is higher than it is deep, with its foot at zero', async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    for (const file of files) {
      const document = await io.read(file);
      const { min, max } = getBounds(document.getRoot().listScenes()[0]!);
      const name = path.basename(file);
      // Millimetres: the kit runs from a 147 m ridge to a 720 m peak.
      expect(max[1] - min[1], `${name} height (mm)`).toBeGreaterThan(140_000);
      expect(max[1] - min[1], `${name} height (mm)`).toBeLessThan(760_000);
      expect(Math.abs(min[1]), `${name} foot (mm)`).toBeLessThan(5000);
      expect(max[0] - min[0], `${name} is a ridge, wider than tall`).toBeGreaterThan(max[1] - min[1]);
    }
  });
});
