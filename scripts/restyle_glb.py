"""Give every reactor model in images/reactors the same materials, so they all look alike in the viewer.

    python scripts/restyle_glb.py            # rewrite the files that differ
    python scripts/restyle_glb.py --check    # only list them (exit 1 if any)
    python scripts/restyle_glb.py a.glb ...  # specific files

The models carry no lights: the app's ``<model-viewer>`` lights them all the same way, so how a
model shades is decided by its materials alone. Each part gets one of three materials by role
(:data:`MATERIALS`), the role coming from the part name (:func:`part_role`). Geometry is left
untouched, except that meshes exported without normals get smooth ones so they shade like the rest.
Run it again after adding or re-exporting a model.
"""
from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODEL_DIR = ROOT / "images" / "reactors"

# One metal finish for every solid part, so the agitator and the other internals catch the light alike.
METAL = {"metallic": 0.5, "roughness": 0.5}
# role -> sRGB colour, opacity and finish.
STYLE = {
    "tank": {"colour": "#B4BCC6", "alpha": 0.32, "metallic": 0.0, "roughness": 0.3},
    "internals": {"colour": "#737A83", "alpha": 1.0, **METAL},
    "impeller": {"colour": "#E1242A", "alpha": 1.0, **METAL},
}

_TANK = re.compile(r"tank|vessel", re.I)
_IMPELLER = re.compile(r"(?<![a-z])imp|stirrer|agitator", re.I)
# Parts whose CAD name says nothing about what they are: file stem -> part name -> role.
ROLE_OVERRIDES = {
    "RX-014_3d": {"Cut001": "impeller"},
    "RX-018_3d": {"Cut002": "impeller"},
    "RX-019_3d": {"Cut002": "impeller"},
    "RX-027_3d": {"100 mL EasyMax": "tank", "Open CASCADE STEP translator 7.8 1": "impeller"},
    "RX-036_3d": {"Cut001": "impeller"},
}

CREASE_DEG = 30.0  # edges sharper than this stay sharp when normals are generated
_ARRAY_BUFFER, _ELEMENT_ARRAY_BUFFER = 34962, 34963
_FLOAT, _USHORT, _UINT = 5126, 5123, 5125


def _linear(hex_colour: str) -> list[float]:
    """sRGB hex -> the linear RGB that glTF's baseColorFactor expects."""
    channels = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [round(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4, 4) for c in channels]


def material(role: str) -> dict:
    style = STYLE[role]
    out = {
        "name": role,
        "pbrMetallicRoughness": {
            "baseColorFactor": [*_linear(style["colour"]), style["alpha"]],
            "metallicFactor": style["metallic"],
            "roughnessFactor": style["roughness"],
        },
        "doubleSided": True,
    }
    if style["alpha"] < 1:
        out["alphaMode"] = "BLEND"
    return out


MATERIALS = {role: material(role) for role in STYLE}


def part_role(name: str, stem: str = "") -> str:
    """``tank``, ``impeller`` or ``internals`` (baffles, probes, coils, pipes, ...) for a part name."""
    override = ROLE_OVERRIDES.get(stem, {}).get(name)
    if override:
        return override
    if _TANK.search(name):
        return "tank"
    if _IMPELLER.search(name):
        return "impeller"
    return "internals"


def read_glb(path: Path) -> tuple[dict, bytes]:
    data = Path(path).read_bytes()
    magic, version, _ = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError(f"{path}: not a glTF 2 binary")
    json_len, json_type = struct.unpack_from("<I4s", data, 12)
    if json_type != b"JSON":
        raise ValueError(f"{path}: first chunk is not JSON")
    gltf = json.loads(data[20:20 + json_len])
    blob = b""
    if len(data) > 20 + json_len:
        bin_len, _ = struct.unpack_from("<I4s", data, 20 + json_len)
        blob = data[28 + json_len:28 + json_len + bin_len]
    return gltf, blob


def glb_bytes(gltf: dict, blob: bytes) -> bytes:
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob = blob + b"\0" * (-len(blob) % 4)
    chunks = struct.pack("<I4s", len(text), b"JSON") + text
    if blob:
        chunks += struct.pack("<I4s", len(blob), b"BIN\0") + blob
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def creased_normals(positions, triangles, crease_deg: float = CREASE_DEG):
    """Smooth vertex normals for a mesh, keeping edges sharper than ``crease_deg`` sharp.

    Returns ``(positions, normals, triangles)``: a vertex is duplicated wherever the faces around
    it meet at a sharp angle, so each copy can carry the normal of its own side.
    """
    import numpy as np

    triangles = np.asarray(triangles, dtype=np.int64).reshape(-1, 3)
    corners = np.asarray(positions, dtype=np.float64)[triangles]
    face_normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    length = np.linalg.norm(face_normal, axis=1, keepdims=True)
    face_unit = np.divide(face_normal, length, out=np.zeros_like(face_normal), where=length > 0)
    # Each face counts by its angle at the vertex, so the result does not depend on how quads were split.
    to_next, to_previous = np.roll(corners, -1, axis=1) - corners, np.roll(corners, 1, axis=1) - corners
    scale = np.linalg.norm(to_next, axis=2) * np.linalg.norm(to_previous, axis=2)
    cosine = np.divide(np.einsum("fki,fki->fk", to_next, to_previous), scale, out=np.ones_like(scale), where=scale > 0)
    corner_angle = np.arccos(np.clip(cosine, -1.0, 1.0)).ravel()

    # Corners sorted by vertex, then every (corner, corner) pair that shares a vertex.
    order = np.argsort(triangles.ravel(), kind="stable")
    vertex = triangles.ravel()[order]
    face = np.repeat(np.arange(len(triangles)), 3)[order]
    weighted = face_unit[face] * corner_angle[order][:, None]
    starts = np.flatnonzero(np.r_[True, vertex[1:] != vertex[:-1]])
    sizes = np.diff(np.r_[starts, len(vertex)])
    group_start, group_size = np.repeat(starts, sizes), np.repeat(sizes, sizes)
    left = np.repeat(np.arange(len(vertex)), group_size)
    block_start = np.cumsum(group_size) - group_size
    right = np.repeat(group_start, group_size) + np.arange(len(left)) - np.repeat(block_start, group_size)

    def summed(mask):
        rows, weights = left[mask], weighted[right[mask]]
        return np.stack([np.bincount(rows, weights[:, k], len(vertex)) for k in range(3)], axis=1)

    smooth = np.einsum("ij,ij->i", face_unit[face[left]], face_unit[face[right]]) >= np.cos(np.radians(crease_deg))
    normal = summed(smooth)
    flat = ~normal.any(axis=1)  # corners of zero-area faces: fall back to the plain vertex normal
    if flat.any():
        normal[flat] = summed(np.ones(len(left), dtype=bool))[flat]
    length = np.linalg.norm(normal, axis=1, keepdims=True)
    normal = np.where(length > 0, normal / np.where(length > 0, length, 1), [0.0, 1.0, 0.0])

    # Corners of one vertex that ended up with the same normal become one vertex again.
    key = np.column_stack([vertex, np.round(normal * 2000).astype(np.int64)])
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    new_triangles = np.empty(len(vertex), dtype=np.int64)
    new_triangles[order] = inverse.ravel()
    return (np.asarray(positions, dtype=np.float32)[vertex[first]], normal[first].astype(np.float32),
            new_triangles.reshape(-1, 3))


def add_missing_normals(gltf: dict, blob: bytes) -> bytes:
    """Generate normals for triangle primitives that only have positions; returns the new buffer."""
    todo = [prim for mesh in gltf.get("meshes", []) for prim in mesh["primitives"]
            if set(prim["attributes"]) == {"POSITION"} and prim.get("mode", 4) == 4]
    if not todo:
        return blob
    import numpy as np

    accessors, views = gltf["accessors"], gltf["bufferViews"]
    accessor_uses, view_uses = {}, {}
    for mesh in gltf["meshes"]:
        for prim in mesh["primitives"]:
            for index in [*prim["attributes"].values(), *([prim["indices"]] if "indices" in prim else [])]:
                accessor_uses[index] = accessor_uses.get(index, 0) + 1
    for accessor in accessors:
        view_uses[accessor.get("bufferView")] = view_uses.get(accessor.get("bufferView"), 0) + 1

    def owned(index) -> bool:
        """True when the accessor and its buffer view serve this primitive only, so both can be replaced."""
        accessor = accessors[index]
        return (accessor_uses[index] == 1 and view_uses[accessor.get("bufferView")] == 1
                and "sparse" not in accessor and "bufferView" in accessor
                and "byteStride" not in views[accessor["bufferView"]])

    def array(index, dtype, width):
        accessor = accessors[index]
        view = views[accessor["bufferView"]]
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.frombuffer(blob, dtype=dtype, count=accessor["count"] * width, offset=start).reshape(-1, width)

    replaced = {}  # buffer view index -> new bytes

    def store(index, values, kind, target, bounds=False):
        """Put ``values`` in accessor ``index`` (None: a new one) and its buffer view; returns the index."""
        if index is None:
            views.append({"buffer": 0, "target": target})
            accessors.append({"bufferView": len(views) - 1})
            index = len(accessors) - 1
        accessor = accessors[index]
        for stale in ("byteOffset", "min", "max"):
            accessor.pop(stale, None)
        accessor.update(componentType={"float32": _FLOAT, "uint16": _USHORT, "uint32": _UINT}[values.dtype.name],
                        count=values.size if kind == "SCALAR" else len(values), type=kind)
        if bounds:
            accessor["min"], accessor["max"] = values.min(axis=0).tolist(), values.max(axis=0).tolist()
        replaced[accessor["bufferView"]] = values.tobytes()
        return index

    index_types = {_USHORT: "<u2", _UINT: "<u4", 5121: "u1"}
    for prim in todo:
        position_index, triangle_index = prim["attributes"]["POSITION"], prim.get("indices")
        if accessors[position_index]["componentType"] != _FLOAT or not owned(position_index) or (
                triangle_index is not None and not owned(triangle_index)):
            continue  # shared or unusual layout: leave this primitive as it is
        positions = array(position_index, "<f4", 3)
        if triangle_index is None:
            triangles = np.arange(len(positions))
        else:
            triangles = array(triangle_index, index_types[accessors[triangle_index]["componentType"]], 1)
        positions, normals, triangles = creased_normals(positions, triangles)
        store(position_index, positions, "VEC3", _ARRAY_BUFFER, bounds=True)
        prim["attributes"]["NORMAL"] = store(None, normals, "VEC3", _ARRAY_BUFFER)
        triangles = triangles.astype("uint16" if len(positions) <= 0xFFFF else "uint32")
        prim["indices"] = store(triangle_index, triangles, "SCALAR", _ELEMENT_ARRAY_BUFFER)
    if not replaced:
        return blob

    out = bytearray()
    for index, view in enumerate(views):  # repack every view, old or new, back to back
        chunk = replaced.get(index)
        if chunk is None:
            start = view.get("byteOffset", 0)
            chunk = blob[start:start + view["byteLength"]]
        out += b"\0" * (-len(out) % 4)
        view["byteOffset"], view["byteLength"] = len(out), len(chunk)
        out += chunk
    out += b"\0" * (-len(out) % 4)
    gltf["buffers"][0]["byteLength"] = len(out)
    return bytes(out)


def restyle(gltf: dict, blob: bytes, stem: str = "") -> tuple[dict, bytes, dict[str, str]]:
    """Apply the shared materials (and missing normals); returns ``(gltf, blob, {part: role})``."""
    gltf = json.loads(json.dumps(gltf))
    roles, mesh_role = {}, {}
    for node in gltf.get("nodes", []):
        if "mesh" in node:
            name = node.get("name") or gltf["meshes"][node["mesh"]].get("name") or ""
            roles[name] = mesh_role.setdefault(node["mesh"], part_role(name, stem))
    for index, mesh in enumerate(gltf.get("meshes", [])):  # meshes no node uses still need a valid material
        mesh_role.setdefault(index, part_role(mesh.get("name") or "", stem))
    used = [role for role in STYLE if role in mesh_role.values()]
    gltf["materials"] = [MATERIALS[role] for role in used]
    for index, mesh in enumerate(gltf.get("meshes", [])):
        for prim in mesh["primitives"]:
            prim["material"] = used.index(mesh_role[index])
    return gltf, add_missing_normals(gltf, blob), roles


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("files", nargs="*", type=Path, help="GLB files (default: every one in images/reactors)")
    parser.add_argument("--check", action="store_true", help="report files that would change; write nothing")
    args = parser.parse_args(argv)
    changed = 0
    for path in args.files or sorted(MODEL_DIR.glob("*.glb")):
        gltf, blob = read_glb(path)
        new_gltf, new_blob, roles = restyle(gltf, blob, path.stem)
        if "tank" not in roles.values():
            print(f"note: {path.name}: no part recognised as the tank ({', '.join(roles)})")
        if new_gltf == gltf and new_blob == blob:
            continue
        changed += 1
        if not args.check:
            path.write_bytes(glb_bytes(new_gltf, new_blob))
        print(f"{'needs restyling' if args.check else 'restyled'}: {path.name}")
    print(f"{changed} file(s) {'need restyling' if args.check else 'restyled'}")
    return 1 if args.check and changed else 0


if __name__ == "__main__":
    sys.exit(main())
