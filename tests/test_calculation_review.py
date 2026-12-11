"""Regression tests for the corrections made in the 2026 calculation review
(see docs/EQUATIONS_REGISTRY.md)."""

import math
import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from core import units
from utils.calculations import heat_transfer as uht
from utils.calculations.geometry import dish_geometry
from utils.calculations.reactor_hydro import compute_reactor_hydro, hydro_basics


def _klopper_profile_volume(D: float = 1.0, n: int = 20000) -> tuple[float, float]:
    """(depth, volume) of a Klöpper head (crown R = D, knuckle r = 0.1 D) by integration."""
    R, r, a = D, 0.1 * D, D / 2
    # Knuckle/crown tangent point.
    sin_t = (a - r) / (R - r)
    cos_t = math.sqrt(1 - sin_t**2)
    z_t = R * (1 - cos_t)                               # crown depth from apex to tangent
    xc = a - r                                          # knuckle centre radius
    zc = R - (R - r) * cos_t                            # knuckle centre height (from apex)
    depth = zc
    z = np.linspace(0.0, depth, n)
    rad = np.where(z <= z_t, np.sqrt(np.clip(R**2 - (R - z) ** 2, 0, None)),
                   xc + np.sqrt(np.clip(r**2 - (zc - z) ** 2, 0, None)))
    return depth, float(np.trapezoid(np.pi * rad**2, z))


def test_torispherical_head_volume_matches_profile_integration():
    depth, vol = _klopper_profile_volume()
    v_dish, h_dish = dish_geometry(1.0, "DIN Torispherical")   # Klöpper (DIN 28011)
    assert h_dish == pytest.approx(depth, rel=0.01)
    assert v_dish == pytest.approx(vol, rel=0.01)


@pytest.mark.parametrize("dish, depth", [("2:1 Elliptical", None), ("Hemispherical", None),
                                         ("45 deg conical", None), ("Torispherical", 0.2),
                                         ("DIN Torispherical", None)])
def test_liquid_height_inverts_the_actual_head_profile(dish, depth):
    from utils.calculations.geometry import bottom_head, liquid_height_from_volume

    head = bottom_head(1.0, dish, depth or 0.0)
    for fraction in (0.1, 0.5, 0.9):
        h = liquid_height_from_volume(head.volume() * fraction * 1000.0, 1.0, 3.0, dish, depth)
        assert 0 < h < head.depth
        assert head.volume(h) == pytest.approx(head.volume() * fraction, rel=1e-6)
    # A dished bottom fills faster than "height proportional to volume" near the apex ...
    half = liquid_height_from_volume(head.volume() * 0.5 * 1000.0, 1.0, 3.0, dish, depth)
    assert half > 0.5 * head.depth
    # ... and above the head the level rises linearly with the cylinder cross-section.
    above = liquid_height_from_volume((head.volume() + 0.1) * 1000.0, 1.0, 3.0, dish, depth)
    assert above == pytest.approx(head.depth + 0.1 / (math.pi / 4))


def test_ellipsoidal_head_volume_is_exact():
    from utils.calculations.geometry import bottom_head

    head = bottom_head(1.0, "2:1 Elliptical")
    assert head.depth == pytest.approx(0.25) and head.volume() == pytest.approx(math.pi / 24)
    assert head.volume(0.125) == pytest.approx(math.pi * 0.25 * 0.125**2 * (0.75 - 0.125) / (3 * 0.0625))


def test_us_gallons_per_hour_factor():
    assert units._FLOW_RATE["US gal/h"] == pytest.approx(3.785411784e-3 / 3600.0, rel=1e-4)
    assert units._FLOW_RATE["US gal/min (GPM)"] == pytest.approx(3.785411784e-3 / 60.0, rel=1e-4)


def test_heat_generation_is_signed_and_zero_order_counts():
    r = uht.reaction_rate_mol_per_s("1", 0.01, 1.0, 2.0)
    assert uht.heat_generation_rate(-100.0, r) == pytest.approx(2000.0)    # exothermic
    assert uht.heat_generation_rate(50.0, r) == pytest.approx(-1000.0)     # endothermic
    assert uht.reaction_rate_mol_per_s("0", 0.002, 1.0, 3.0) == pytest.approx(0.006)


def test_hausen_laminar_constant():
    htm = {"rho_kg_m3": 1000.0, "mu_Pa_s": 0.05, "Cp_J_kgK": 2000.0, "k_W_mK": 0.1}
    v, d = 0.5, 0.05
    re, pr = 1000.0 * v * d / 0.05, 2000.0 * 0.05 / 0.1
    gz = d / uht.JACKET_PATH_L_M * re * pr
    nu = 3.66 + 0.0668 * gz / (1 + 0.04 * gz ** (2 / 3))
    assert re < 2300
    assert uht.jacket_side_htc(htm, v, d) == pytest.approx(nu * 0.1 / d)


def test_hydro_uses_actual_fill_volume_when_given():
    kw = dict(N=5.0, D_imp=0.05, D_tank=0.1, H=0.08, rho=1000.0, mu=1e-3, Np=1.0)
    cyl = hydro_basics(**kw)["V"]
    assert cyl == pytest.approx(math.pi / 4 * 0.1**2 * 0.08)
    h = compute_reactor_hydro(**kw, V_m3=0.5e-3)
    assert h["Volume (L)"] == pytest.approx(0.5)
    assert h["P/V (W/m³)"] == pytest.approx(h["Power (W)"] / 0.5e-3)


# --- review fixes: energy conservation, time-to-target, geometry and lookups -----------
def _profile_request(key: str, **changes):
    import json
    from pathlib import Path

    from core import schemas as s

    base = json.loads((Path(__file__).parent / "golden" / "requests.json").read_text())[key]
    model = s.ReactionProfileRequest if key == "ht_rxn" else s.HeatCoolRequest
    return model.model_validate({**base, **changes})


@pytest.mark.parametrize("order, k", [("1", 100.0), ("2", 1.4e11), ("0", 50.0), ("0", 1e-4)])
def test_reaction_profile_never_releases_more_than_the_reaction_heat(order, k):
    from core import services as sv

    reaction = {"order": order, "k": k, "C0_mol_L": 1.0, "dH_kJ_mol": -100.0}
    r = sv.reaction_profile(_profile_request("ht_rxn", reaction=reaction))
    assert r.T_peak_C <= r.T_adiabatic_C + 1e-6
    assert r.final_conversion >= 0.99


def test_heat_cool_time_is_unset_when_the_target_is_never_reached():
    from core import services as sv

    assert sv.heat_cool(_profile_request("ht_cool")).time_constant_jacket_s is not None
    held = sv.heat_cool(_profile_request("ht_cool", q_rxn_W=5e4))  # reaction heat beats the jacket
    assert held.time_constant_jacket_s is None and held.time_variable_jacket_s is None
    slow = sv.heat_cool(_profile_request("ht_cool", m_dot_jacket_kg_s=2e-5))  # starved jacket
    assert slow.time_variable_jacket_s > 2 * slow.time_analytical_s


def test_hemispherical_head_area_is_a_spherical_cap():
    full = uht.estimate_jacket_area(0.2, 0.1, "Hemispherical")
    assert full == pytest.approx(2 * math.pi * 0.1**2)
    assert uht.estimate_jacket_area(0.2, 0.05, "Hemispherical") == pytest.approx(full / 2)


def test_solvent_thermal_lookup_needs_an_exact_name_or_alias():
    assert uht._lookup_solvent_thermal("THF") != uht._lookup_solvent_thermal("2-MeTHF")
    assert uht._lookup_solvent_thermal("MeOH") == uht._lookup_solvent_thermal("Methanol")
    assert uht._lookup_solvent_thermal("") is None


def test_blend_ignores_zero_amounts_and_resolves_aliases():
    import pandas as pd

    from core import fluids

    custom = pd.DataFrame(columns=["fluid_name"])
    assert fluids.blend({"Water": 1.0, "Toluene": 0.0}, True, 25.0, custom)["status"] == "single_phase"
    assert fluids.blend({"MeOH": 1.0, "Water": 1.0}, True, 25.0, custom)["blend"]["rho_kg_m3"] > 0
