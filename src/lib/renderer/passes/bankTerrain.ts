/// <reference types="@webgpu/types" />
/**
 * `terrain-heightmap` — draws the terrain mesh (`plan/terrainMesh.ts`) with
 * the bank's own fragment shader, so the land beyond the strips is the same
 * ground. Tiles out of view, or lost in the haze, are left out.
 */
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';
import { HORIZON_BLEND } from '../engine/shaderSnippets';
import { frustumPlanes, boxOutsideFrustum } from '../plan/instanceCells';
import type { TerrainMesh, TerrainTile } from '../plan/terrainMesh';
import type { FrameUniforms } from '../engine/frameGraph';

export interface BankTerrainInput {
  readonly device: GPUDevice;
  readonly module: GPUShaderModule;
  readonly format: GPUTextureFormat;
  readonly mesh: TerrainMesh;
  /** The bank's bind groups 0 and 1 (`frame`, `shadow`), and 2 for a ground-detail view. */
  readonly frameEntries: Iterable<GPUBindGroupEntry>;
  readonly shadowEntries: Iterable<GPUBindGroupEntry>;
  readonly grassEntries: () => Iterable<GPUBindGroupEntry>;
  /** The roads and grounds laid on it (group 3), as on the strips; null where there are none. */
  readonly patchGroup: (owner: GPURenderPipeline) => GPUBindGroup | null;
}

/** The mesh on the GPU, for a pass that draws it with a pipeline of its own (positions at 0, normals at 1). */
export interface TerrainGeometry {
  /** The tiles this eye sees; the pipeline and its groups are already set. */
  drawTiles(pass: GPURenderPassEncoder, frame: Pick<FrameUniforms, 'viewProj' | 'camPos'>): void;
  /** World y of the treeline, for its shading. */
  readonly treelineY: number;
}

export interface BankTerrain extends TerrainGeometry {
  /** What the last frame drew of it, for the render budget. */
  readonly drawn: { draws: number; triangles: number };
  draw(pass: GPURenderPassEncoder, frame: Pick<FrameUniforms, 'viewProj' | 'camPos'>): void;
  /** The ground-detail texture has arrived: bind it. */
  rebind(): void;
  dispose(): void;
}

/** Horizontal metres from (x, z) to the tile, 0 inside it. */
const tileDistance = (t: TerrainTile, x: number, z: number): number =>
  Math.hypot(Math.max(t.minX - x, 0, x - t.maxX), Math.max(t.minZ - z, 0, z - t.maxZ));

/**
 * The tiles an eye sees, nearest first: near hills hide far ones, and a hill
 * fading into the haze has the sky behind it, not a farther hill half drawn.
 */
export const visibleTiles = (tiles: readonly TerrainTile[], frame: Pick<FrameUniforms, 'viewProj' | 'camPos'>, reachM: number): TerrainTile[] => {
  const planes = frustumPlanes(frame.viewProj, new Float32Array(24));
  const x = frame.camPos[0]!;
  const z = frame.camPos[2]!;
  return tiles
    .map((tile) => ({ tile, distance: tileDistance(tile, x, z) }))
    .filter(({ tile, distance }) => distance < reachM && !boxOutsideFrustum(planes, [tile.minX, tile.minY, tile.minZ], [tile.maxX, tile.maxY, tile.maxZ]))
    .sort((a, b) => a.distance - b.distance)
    .map(({ tile }) => tile);
};

export const createBankTerrain = (input: BankTerrainInput): Promise<BankTerrain> => {
  const { device, module, mesh } = input;
  return renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'bank-terrain',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vs_terrain',
      buffers: [
        { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
        { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', constants: { TERRAIN: 1 }, targets: [{ format: input.format, blend: HORIZON_BLEND }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'less', format: 'depth32float' },
  }).then((pipeline) => {
    const upload = (label: string, data: Float32Array | Uint32Array, usage: number): GPUBuffer => {
      const buffer = device.createBuffer({ label, size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buffer, 0, data.buffer, data.byteOffset, data.byteLength);
      return buffer;
    };
    const positions = upload('bank-terrain-pos', mesh.positions, GPUBufferUsage.VERTEX);
    const normals = upload('bank-terrain-normal', mesh.normals, GPUBufferUsage.VERTEX);
    const indices = upload('bank-terrain-idx', mesh.indices, GPUBufferUsage.INDEX);
    const group = (n: number, entries: Iterable<GPUBindGroupEntry>): GPUBindGroup =>
      device.createBindGroup({ label: `bank-terrain-${n}`, layout: pipeline.getBindGroupLayout(n), entries });
    const frameGroup = group(0, input.frameEntries);
    const shadowGroup = group(1, input.shadowEntries);
    const patchGroup = input.patchGroup(pipeline);
    let grassGroup = group(2, input.grassEntries());
    const drawn = { draws: 0, triangles: 0 };
    const drawSeen = (pass: GPURenderPassEncoder, tiles: readonly TerrainTile[]): void => {
      if (tiles.length === 0) return;
      pass.setVertexBuffer(0, positions);
      pass.setVertexBuffer(1, normals);
      pass.setIndexBuffer(indices, 'uint32');
      for (const tile of tiles) pass.drawIndexed(tile.count, 1, tile.first);
    };
    return {
      drawn,
      drawTiles: (pass, frame) => drawSeen(pass, visibleTiles(mesh.tiles, frame, mesh.reachM)),
      treelineY: mesh.treelineY,
      rebind() {
        grassGroup = group(2, input.grassEntries());
      },
      draw(pass, frame) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, frameGroup);
        pass.setBindGroup(1, shadowGroup);
        pass.setBindGroup(2, grassGroup);
        if (patchGroup) pass.setBindGroup(3, patchGroup);
        const tiles = visibleTiles(mesh.tiles, frame, mesh.reachM);
        drawn.draws = tiles.length;
        drawn.triangles = tiles.reduce((sum, tile) => sum + tile.count / 3, 0);
        drawSeen(pass, tiles);
      },
      dispose() {
        for (const buffer of [positions, normals, indices]) buffer.destroy();
      },
    };
  });
};
