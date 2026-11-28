/**
 * #846 FR5 — a minimal uncompressed GLB for tests: a textured wall quad whose
 * material points at `wall_brick.ktx2` (through KHR_texture_basisu), and a
 * flat-colour roof quad.
 */
export const texturedWallGlb = (opts: { embedded?: Uint8Array } = {}): Uint8Array => {
  const quad = (y0: number) => [0, y0, 0, 1, y0, 0, 1, y0 + 1, 0, 0, y0 + 1, 0];
  const positions = new Float32Array([...quad(0), ...quad(1)]);
  const normals = new Float32Array(Array.from({ length: 8 }, () => [0, 0, 1]).flat());
  const uvs = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const chunks: Uint8Array[] = [];
  const views: { byteOffset: number; byteLength: number }[] = [];
  let offset = 0;
  const add = (bytes: Uint8Array) => {
    views.push({ byteOffset: offset, byteLength: bytes.byteLength });
    const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    offset += padded.byteLength;
    return views.length - 1;
  };
  const u8 = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const pos = add(u8(positions));
  const nrm = add(u8(normals));
  const uv = add(u8(uvs));
  const idx = add(u8(indices));
  const img = opts.embedded ? add(opts.embedded) : undefined;
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_texture_basisu'],
    buffers: [{ byteLength: offset }],
    bufferViews: views.map((v) => ({ buffer: 0, ...v })),
    accessors: [
      { bufferView: pos, componentType: 5126, count: 4, type: 'VEC3', byteOffset: 0 },
      { bufferView: nrm, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: uv, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: idx, componentType: 5123, count: 6, type: 'SCALAR' },
      { bufferView: pos, componentType: 5126, count: 4, type: 'VEC3', byteOffset: 48 },
      { bufferView: nrm, componentType: 5126, count: 4, type: 'VEC3', byteOffset: 48 },
      { bufferView: idx, componentType: 5123, count: 6, type: 'SCALAR', byteOffset: 12 },
    ],
    materials: [
      { pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } } },
      { pbrMetallicRoughness: { baseColorFactor: [0.4, 0.2, 0.1, 1] } },
    ],
    textures: [opts.embedded ? { source: 0 } : { extensions: { KHR_texture_basisu: { source: 0 } } }],
    images: [opts.embedded ? { bufferView: img, mimeType: 'image/png' } : { uri: 'wall_brick.ktx2', mimeType: 'image/ktx2' }],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 },
          { attributes: { POSITION: 4, NORMAL: 5 }, indices: 6, material: 1 },
        ],
      },
    ],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = new Uint8Array(Math.ceil(jsonBytes.byteLength / 4) * 4).fill(0x20);
  jsonPadded.set(jsonBytes);
  const bin = new Uint8Array(offset);
  let o = 0;
  for (const c of chunks) {
    bin.set(c, o);
    o += c.byteLength;
  }
  const total = 12 + 8 + jsonPadded.byteLength + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonPadded, 20);
  const b = 20 + jsonPadded.byteLength;
  dv.setUint32(b, bin.byteLength, true);
  dv.setUint32(b + 4, 0x004e4942, true);
  out.set(bin, b + 8);
  return out;
};
