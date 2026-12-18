"""Reactor 3D models share one set of materials (scripts/restyle_glb.py)."""
import importlib.util
from pathlib import Path

import numpy as np
import pytest

_spec = importlib.util.spec_from_file_location(
    "restyle_glb", Path(__file__).resolve().parent.parent / "scripts" / "restyle_glb.py")
restyle_glb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(restyle_glb)

CUBE = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], dtype="<f4")
CUBE_TRIANGLES = np.array([
    [0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1],
    [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]], dtype="<u2")


def test_every_reactor_model_is_styled():
    stale = []
    for path in sorted(restyle_glb.MODEL_DIR.glob("*.glb")):
        gltf, blob = restyle_glb.read_glb(path)
        new_gltf, new_blob, _ = restyle_glb.restyle(gltf, blob, path.stem)
        if (new_gltf, new_blob) != (gltf, blob):
            stale.append(path.name)
    assert not stale, "run `python scripts/restyle_glb.py` to restyle these models"


@pytest.mark.parametrize("name, stem, role", [
    ("R-101-tank.AP214", "", "tank"),
    ("vessel", "", "tank"),
    ("Takeda_Buchi_Imp012", "", "impeller"),
    ("CG-2088-A-01_Stirrer001", "", "impeller"),
    ("Crimped_Baffle", "", "internals"),  # "imp" inside a word is not an impeller
    ("Cut001", "", "internals"),
    ("Cut001", "RX-014_3d", "impeller"),  # generic CAD name resolved per file
])
def test_part_role(name, stem, role):
    assert restyle_glb.part_role(name, stem) == role


def test_creased_normals_keep_sharp_edges_and_smooth_shallow_ones():
    positions, normals, triangles = restyle_glb.creased_normals(CUBE, CUBE_TRIANGLES)
    assert len(positions) == 24  # every corner split three ways
    corners = positions[triangles].astype(float)
    face_normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])  # unit length here
    assert np.allclose(normals[triangles], face_normals[:, None, :])

    sides = 24  # a tube whose faces meet at 15 degrees stays welded, with radial normals
    angle = np.arange(sides) * 2 * np.pi / sides
    ring = np.column_stack([np.cos(angle), np.sin(angle)])
    tube = np.vstack([np.column_stack([ring, np.zeros(sides)]), np.column_stack([ring, np.ones(sides)])])
    i, j = np.arange(sides), (np.arange(sides) + 1) % sides
    quads = np.vstack([np.column_stack([i, j, j + sides]), np.column_stack([i, j + sides, i + sides])])
    positions, normals, _ = restyle_glb.creased_normals(tube, quads)
    assert len(positions) == 2 * sides
    assert np.allclose(normals, np.column_stack([positions[:, :2], np.zeros(len(positions))]), atol=1e-6)


def test_restyle_adds_normals_and_survives_a_round_trip(tmp_path):
    blob = CUBE.tobytes() + CUBE_TRIANGLES.tobytes()
    gltf = {
        "asset": {"version": "2.0"},
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 96},
                        {"buffer": 0, "byteOffset": 96, "byteLength": 72}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3"},
                      {"bufferView": 1, "componentType": 5123, "count": 36, "type": "SCALAR"}],
        "materials": [{"name": "old"}],
        "meshes": [{"name": "Imp", "primitives": [{"attributes": {"POSITION": 0}, "indices": 1, "material": 0}]}],
        "nodes": [{"name": "Imp", "mesh": 0}],
        "scenes": [{"nodes": [0]}],
    }
    styled, new_blob, roles = restyle_glb.restyle(gltf, blob, "cube")
    assert roles == {"Imp": "impeller"} and styled["materials"] == [restyle_glb.MATERIALS["impeller"]]

    path = tmp_path / "cube.glb"
    path.write_bytes(restyle_glb.glb_bytes(styled, new_blob))
    read, read_blob = restyle_glb.read_glb(path)
    assert (read, read_blob) == (styled, new_blob)
    assert restyle_glb.restyle(read, read_blob, "cube")[:2] == (read, read_blob)  # a second run changes nothing

    prim = read["meshes"][0]["primitives"][0]

    def values(index, dtype, width):
        accessor = read["accessors"][index]
        view = read["bufferViews"][accessor["bufferView"]]
        assert view["byteOffset"] % 4 == 0
        return np.frombuffer(read_blob, dtype, accessor["count"] * width, view["byteOffset"]).reshape(-1, width)

    positions = values(prim["attributes"]["POSITION"], "<f4", 3)
    normals = values(prim["attributes"]["NORMAL"], "<f4", 3)
    triangles = values(prim["indices"], "<u2", 1).reshape(-1, 3)
    assert positions.shape == normals.shape == (24, 3)
    assert np.array_equal(positions[triangles], CUBE[CUBE_TRIANGLES])  # same triangles as before
    position_accessor = read["accessors"][prim["attributes"]["POSITION"]]
    assert (position_accessor["min"], position_accessor["max"]) == ([0, 0, 0], [1, 1, 1])
