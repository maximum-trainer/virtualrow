"""#1040 FR1 — post-bake per-vertex ambient occlusion into a glTF 2.0 .glb.

Reads each path on argv, computes a scalar AO attribute per vertex of
every primitive (hemisphere ray sampling against the model's full
triangle soup), and rewrites the file with a ``_AO`` custom attribute
next to each primitive's POSITION/NORMAL and the kit-schema marker
``asset.extras.kitSchemaVersion = 2``.

Decoupled from ``build_scenery.py`` so it post-processes GLBs regardless
of which writer emitted them — both the CadQuery ``Assembly.export``
path and the hand-written ``export_textured_tree`` path. Run before
``scripts/compress-scenery.mjs`` because meshopt-compressed buffer views
cannot be rewritten by this script.

Usage:
    python scripts/bake_ao.py <path.glb> [<path.glb> ...]
    SCENERY_AO_SAMPLES=32 python scripts/bake_ao.py <path.glb>

The engine side consumes ``_AO`` in ``src/lib/scenery/glbLoader.ts`` and
mixes it into ``shade`` via the ``aoStrength`` uniform in
``src/lib/renderer/passes/sceneryMesh.wgsl``. A GLB without ``_AO``
renders identically to the pre-#1040 kit.
"""
from __future__ import annotations

import json
import math
import os
import struct
import sys

import numpy as np

try:
    import trimesh  # type: ignore
except ImportError:
    print("bake_ao: trimesh is required (pip install trimesh)", file=sys.stderr)
    sys.exit(2)


SAMPLES = int(os.environ.get("SCENERY_AO_SAMPLES", "16"))
# Offset along the vertex normal before firing rays; dodges self-hits.
RAY_EPSILON = 1e-4
# Rays beyond this distance (in model units — millimetres for the kit)
# do not count as occluders. Keeps a distant far wall from shading a
# nearby overhang; roughly half a metre is enough for authored kit.
RAY_MAX_DISTANCE = 500.0

# glTF binary constants.
_GL_UNSIGNED_BYTE = 5121
_GL_UNSIGNED_SHORT = 5123
_GL_UNSIGNED_INT = 5125
_GL_FLOAT = 5126
_GL_ARRAY_BUFFER = 34962
_JSON_CHUNK = 0x4E4F534A  # "JSON"
_BIN_CHUNK = 0x004E4942  # "BIN\0"


def _read_glb(path: str) -> tuple[dict, bytearray]:
    with open(path, "rb") as f:
        data = f.read()
    magic, version, _length = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67 or version != 2:
        raise RuntimeError(f"not a glTF 2.0 GLB: {path}")
    off = 12
    json_len, json_type = struct.unpack_from("<II", data, off)
    off += 8
    if json_type != _JSON_CHUNK:
        raise RuntimeError(f"expected JSON chunk, got {json_type:#x}")
    gltf = json.loads(data[off : off + json_len].decode("utf-8"))
    off += json_len
    bin_len, bin_type = struct.unpack_from("<II", data, off)
    off += 8
    if bin_type != _BIN_CHUNK:
        raise RuntimeError(f"expected BIN chunk, got {bin_type:#x}")
    bin_data = bytearray(data[off : off + bin_len])
    return gltf, bin_data


def _write_glb(path: str, gltf: dict, bin_data: bytearray) -> None:
    gltf["buffers"][0]["byteLength"] = len(bin_data)
    json_str = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_str) % 4 != 0:
        json_str += b" "
    while len(bin_data) % 4 != 0:
        bin_data.append(0)
    total = 12 + 8 + len(json_str) + 8 + len(bin_data)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(json_str), _JSON_CHUNK))
        f.write(json_str)
        f.write(struct.pack("<II", len(bin_data), _BIN_CHUNK))
        f.write(bytes(bin_data))


def _refuses_meshopt(gltf: dict) -> bool:
    return "EXT_meshopt_compression" in (gltf.get("extensionsRequired") or [])


def _read_vec3(gltf: dict, bin_data: bytearray, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    if acc.get("componentType") != _GL_FLOAT or acc.get("type") != "VEC3":
        raise RuntimeError(f"accessor {acc_idx} is not a float VEC3")
    bv = gltf["bufferViews"][acc["bufferView"]]
    stride = bv.get("byteStride", 12)
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    count = acc["count"]
    out = np.zeros((count, 3), dtype=np.float32)
    for i in range(count):
        base = offset + i * stride
        out[i] = struct.unpack_from("<fff", bin_data, base)
    return out


def _read_indices(gltf: dict, bin_data: bytearray, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    ct = acc["componentType"]
    size = {_GL_UNSIGNED_BYTE: 1, _GL_UNSIGNED_SHORT: 2, _GL_UNSIGNED_INT: 4}[ct]
    fmt = {_GL_UNSIGNED_BYTE: "<B", _GL_UNSIGNED_SHORT: "<H", _GL_UNSIGNED_INT: "<I"}[ct]
    out = np.zeros(acc["count"], dtype=np.uint32)
    for i in range(acc["count"]):
        (val,) = struct.unpack_from(fmt, bin_data, offset + i * size)
        out[i] = val
    return out


def _bake_vertex_ao(
    positions: np.ndarray,
    normals: np.ndarray,
    triangles: np.ndarray,
    samples: int = SAMPLES,
    seed: int = 1040,
) -> np.ndarray:
    """Per-vertex AO via cosine-weighted hemisphere ray sampling.

    Returns a float32 array of length ``positions.shape[0]`` in [0, 1],
    1.0 meaning fully open. Uses ``trimesh.ray.ray_pyembree`` when
    present (embree-accelerated C++ intersector) and falls back to the
    pure-Python ``ray_triangle`` otherwise.
    """
    mesh = trimesh.Trimesh(
        vertices=positions.astype(np.float64),
        faces=triangles.astype(np.int64),
        process=False,
    )
    try:
        from trimesh.ray.ray_pyembree import RayMeshIntersector  # type: ignore
    except ImportError:
        from trimesh.ray.ray_triangle import RayMeshIntersector  # type: ignore
    intersector = RayMeshIntersector(mesh)
    rng = np.random.default_rng(seed)
    n_verts = positions.shape[0]

    # Precompute per-vertex tangent frames.
    origins = np.zeros((n_verts * samples, 3), dtype=np.float64)
    directions = np.zeros((n_verts * samples, 3), dtype=np.float64)
    for i in range(n_verts):
        n = normals[i].astype(np.float64)
        nl = np.linalg.norm(n)
        if nl < 1e-6:
            # Degenerate normal: leave the vertex fully open.
            origins[i * samples : (i + 1) * samples] = positions[i]
            directions[i * samples : (i + 1) * samples] = np.array([0.0, 1.0, 0.0])
            continue
        n = n / nl
        # Any axis not parallel to n, Gram–Schmidt into the tangent plane.
        up = np.array([0.0, 1.0, 0.0]) if abs(n[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
        t = up - n * np.dot(n, up)
        t_len = np.linalg.norm(t)
        t = t / t_len if t_len > 1e-6 else np.array([1.0, 0.0, 0.0])
        b = np.cross(n, t)
        origin = positions[i] + n * RAY_EPSILON
        for s in range(samples):
            u = rng.random()
            v = rng.random()
            r = math.sqrt(u)
            phi = 2.0 * math.pi * v
            x = r * math.cos(phi)
            y = r * math.sin(phi)
            z = math.sqrt(max(0.0, 1.0 - u))
            directions[i * samples + s] = x * t + y * b + z * n
            origins[i * samples + s] = origin

    locations, index_ray, _index_tri = intersector.intersects_location(
        ray_origins=origins,
        ray_directions=directions,
        multiple_hits=False,
    )
    hit_mask = np.zeros(n_verts * samples, dtype=bool)
    if len(index_ray) > 0:
        # A hit beyond RAY_MAX_DISTANCE does not count.
        distances = np.linalg.norm(locations - origins[index_ray], axis=1)
        keep = distances <= RAY_MAX_DISTANCE
        hit_mask[index_ray[keep]] = True
    hits = hit_mask.reshape(n_verts, samples).sum(axis=1)
    return (1.0 - hits.astype(np.float32) / samples).astype(np.float32)


def bake(path: str, samples: int = SAMPLES) -> bool:
    """Bake AO into ``path`` in place. Returns False if already baked."""
    gltf, bin_data = _read_glb(path)
    extras = gltf.setdefault("asset", {}).setdefault("extras", {})
    if extras.get("kitSchemaVersion", 1) >= 2:
        return False
    if _refuses_meshopt(gltf):
        raise RuntimeError(
            f"{path}: EXT_meshopt_compression is required — bake AO before compressing"
        )

    # Union every primitive's triangles so a wall on one primitive can
    # occlude an eave on another. Primitive order is preserved so each
    # primitive's AO slice lines up with its POSITION accessor.
    positions_list: list[np.ndarray] = []
    triangles_list: list[np.ndarray] = []
    primitive_spans: list[tuple[dict, int, int]] = []
    base_offset = 0
    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            pos_idx = prim["attributes"].get("POSITION")
            idx_idx = prim.get("indices")
            if pos_idx is None or idx_idx is None:
                continue
            positions = _read_vec3(gltf, bin_data, pos_idx)
            indices = _read_indices(gltf, bin_data, idx_idx)
            if indices.size % 3 != 0:
                raise RuntimeError(f"{path}: non-triangle index count {indices.size}")
            triangles = indices.reshape(-1, 3)
            positions_list.append(positions)
            triangles_list.append(triangles + base_offset)
            primitive_spans.append((prim, base_offset, positions.shape[0]))
            base_offset += positions.shape[0]

    if not positions_list:
        extras["kitSchemaVersion"] = 2
        _write_glb(path, gltf, bin_data)
        return True

    unified_positions = np.concatenate(positions_list, axis=0)
    unified_triangles = np.concatenate(triangles_list, axis=0)
    unified_mesh = trimesh.Trimesh(
        vertices=unified_positions.astype(np.float64),
        faces=unified_triangles.astype(np.int64),
        process=False,
    )
    unified_normals = np.asarray(unified_mesh.vertex_normals, dtype=np.float32)
    ao_full = _bake_vertex_ao(
        unified_positions, unified_normals, unified_triangles, samples=samples
    )

    for prim, start, count in primitive_spans:
        slice_ao = ao_full[start : start + count]
        quantized = np.clip(np.round(slice_ao * 255.0), 0, 255).astype(np.uint8)
        # 4-byte align before writing the attribute's bufferView.
        while len(bin_data) % 4 != 0:
            bin_data.append(0)
        bv_offset = len(bin_data)
        bin_data.extend(quantized.tobytes())
        bv_idx = len(gltf["bufferViews"])
        gltf["bufferViews"].append(
            {
                "buffer": 0,
                "byteOffset": bv_offset,
                "byteLength": int(len(quantized)),
                "target": _GL_ARRAY_BUFFER,
            }
        )
        acc_idx = len(gltf["accessors"])
        gltf["accessors"].append(
            {
                "bufferView": bv_idx,
                "componentType": _GL_UNSIGNED_BYTE,
                "count": int(count),
                "type": "SCALAR",
                "normalized": True,
            }
        )
        prim["attributes"]["_AO"] = acc_idx

    extras["kitSchemaVersion"] = 2
    _write_glb(path, gltf, bin_data)
    return True


def _main(argv: list[str]) -> int:
    if not argv:
        print(__doc__ or "", file=sys.stderr)
        return 2
    for arg in argv:
        try:
            if bake(arg):
                print(f"bake_ao: wrote _AO to {arg}")
            else:
                print(f"bake_ao: skipped (already baked) {arg}")
        except Exception as exc:  # noqa: BLE001
            print(f"bake_ao: {arg}: {exc}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
