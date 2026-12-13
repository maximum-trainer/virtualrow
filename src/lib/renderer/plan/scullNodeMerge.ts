/**
 * #1187 — the scull as one mesh per articulated node.
 *
 * glTF splits the scull GLB into one primitive per material: 251 of them
 * (250 for the female crew), each a draw in the lit pass, in every shadow
 * cascade, and again for the ghost and every fleet member: about 670 lit
 * draws and 460 shadow draws a cascade at medium, most of the tier's draw
 * budget. The primitives of a node share its transform, its picker slot and
 * its visibility, and the lit pass takes colour per vertex, so they merge
 * into one mesh per node (56) with nothing lost: positions, normals and
 * indices concatenated, each primitive's baseColor fanned out over its own
 * vertices. The geometry is the authored GLB's, not a stand-in.
 */

export interface NodePart {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
  readonly baseColor: readonly [number, number, number, number];
}

export interface NodeGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  /** RGBA per vertex: each part's baseColor over its own vertices. */
  colors: Float32Array;
}

export const mergeNodeGeometry = (parts: readonly NodePart[]): NodeGeometry => {
  let vertexFloats = 0;
  let indexCount = 0;
  for (const p of parts) {
    vertexFloats += p.positions.length;
    indexCount += p.indices.length;
  }
  const vertices = vertexFloats / 3;
  const positions = new Float32Array(vertexFloats);
  const normals = new Float32Array(vertexFloats);
  const colors = new Float32Array(vertices * 4);
  const indices = vertices > 0xffff ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let vOffset = 0;
  let iOffset = 0;
  for (const p of parts) {
    const n = p.positions.length / 3;
    positions.set(p.positions, vOffset * 3);
    normals.set(p.normals.subarray(0, p.positions.length), vOffset * 3);
    const [r, g, b, a] = p.baseColor;
    for (let v = 0; v < n; v += 1) {
      const o = (vOffset + v) * 4;
      colors[o] = r;
      colors[o + 1] = g;
      colors[o + 2] = b;
      colors[o + 3] = a;
    }
    for (let k = 0; k < p.indices.length; k += 1) indices[iOffset + k] = (p.indices[k] ?? 0) + vOffset;
    vOffset += n;
    iOffset += p.indices.length;
  }
  return { positions, normals, indices, colors };
};
