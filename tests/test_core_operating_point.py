"""Unit tests for core.operating_point — pins the VA/VC unification decisions."""

import os
import sys
from dataclasses import replace

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from core import operating_point as op
from core.options import FeedLocation
from core.records import VesselGeometry
from utils.calculations import gmb_njs, zwietering_njs

GEO = VesselGeometry(D_tank=0.3, D_imp=0.1, H_max=0.4, Np=1.27, Nq=0.79)
WATER = op.Fluid("Water", 997.0, 0.00089, 2.3e-9)
RXN = op.Reaction("1", 0.01, 1.0, 100.0, dH=-100.0)
SOLIDS = op.Solids(rho_p=1500.0, d50_um=100.0, phi=1.0, x_wt=5.0)
WALLED = replace(GEO, shell_material="stainless steel", wall_thickness_mm=5.0)


def _inp(**kw) -> op.PointInputs:
    base = dict(reactor="test-vessel", geometry=GEO, fluid=WATER, reaction=RXN)
    base.update(kw)
    return op.PointInputs(**base)


def test_default_geometry_power_number_is_1_27():
    assert VesselGeometry.from_row(pd.Series(dtype=object)).Np == 1.27


def test_njs_is_max_of_zwietering_and_gmb():
    s = op.solids_static(SOLIDS, WATER, GEO)
    nu = WATER.mu / WATER.rho
    drho = SOLIDS.rho_p - WATER.rho
    zw = zwietering_njs(SOLIDS.S_zw, nu, 1e-4, drho, WATER.rho, SOLIDS.x_wt, GEO.D_imp)
    gmb = gmb_njs(SOLIDS.gmb_z, GEO.Np, GEO.D_imp, 1e-4, drho, WATER.rho,
                  s["phi_s"] * 100.0, SOLIDS.cd)
    assert s["njs_rps"] == pytest.approx(max(zw, gmb))


def test_solids_fraction_is_on_a_slurry_basis():
    assert op.solids_volume_fraction(5.0, 1000.0, 2000.0) == pytest.approx(0.025 / 1.025)


def test_k_sl_uses_settling_velocity_so_is_speed_independent():
    inp = _inp(solids=SOLIDS)
    slow, fast = op.evaluate_point(inp, 1.0, 10.0), op.evaluate_point(inp, 8.0, 10.0)
    assert slow["k_SL (m/s)"] == pytest.approx(fast["k_SL (m/s)"])
    assert slow["N/N_js"] < fast["N/N_js"]


def test_signed_driving_force_gives_no_cooling_from_a_warmer_coolant():
    cooled = op.evaluate_point(_inp(geometry=WALLED, heat=op.Heat(25.0, 15.0)), 3.0, 10.0)
    warm = op.evaluate_point(_inp(geometry=WALLED, heat=op.Heat(25.0, 35.0)), 3.0, 10.0)
    assert cooled["Q_cool (W)"] > 0
    assert warm["Q_cool (W)"] == 0.0
    assert warm["Q_gen/Q_cool (%)"] == np.inf


def test_u_is_not_calculated_without_wall_or_lining_data():
    bare = op.evaluate_point(_inp(heat=op.Heat(25.0, 15.0)), 3.0, 10.0)
    assert bare["Jacket data missing"] == "wall material, wall thickness"
    assert bare["Q_gen (W)"] > 0 and "U (W/m²·K)" not in bare and "Q_cool (W)" not in bare
    lined = replace(WALLED, lined=True)
    assert op.evaluate_point(_inp(geometry=lined, heat=op.Heat(25.0, 15.0)), 3.0, 10.0)[
        "Jacket data missing"] == "lining material, lining thickness"
    glass = replace(lined, lining_material="glass", lining_thickness_mm=1.5)
    u_lined = op.evaluate_point(_inp(geometry=glass, heat=op.Heat(25.0, 15.0)), 3.0, 10.0)["U (W/m²·K)"]
    u_bare = op.evaluate_point(_inp(geometry=WALLED, heat=op.Heat(25.0, 15.0)), 3.0, 10.0)["U (W/m²·K)"]
    assert 0 < u_lined < u_bare


def test_power_sums_the_impellers_below_the_liquid_surface():
    # Second impeller (Np 1.27, D 0.1 m) with its blade centre 0.2 m above the vessel bottom.
    two = replace(GEO, more_impellers=((1.27, 0.1, 0.2),))
    single = op.hydro(_inp(), 3.0, 20.0)
    covered = op.hydro(_inp(geometry=two), 3.0, 20.0)       # level ~0.28 m: both submerged
    uncovered = op.hydro(_inp(geometry=two), 3.0, 10.0)     # level ~0.14 m: impeller 2 is dry
    assert covered["Power (W)"] == pytest.approx(2 * single["Power (W)"])
    assert covered["Impellers in power"] == 2 and uncovered["Impellers in power"] == 1
    assert uncovered["Power (W)"] == pytest.approx(op.hydro(_inp(), 3.0, 10.0)["Power (W)"])
    assert covered["Tip speed (m/s)"] == single["Tip speed (m/s)"] and covered["Re"] == single["Re"]


def test_surface_kla_feeds_da_gl_without_a_gas_phase():
    pt = op.evaluate_point(_inp(), 3.0, 10.0)
    assert pt["kLa_surface (1/s)"] > 0
    assert pt["Da_GL"] > 0


def test_near_impeller_feed_falls_back_to_mean_dissipation():
    assert op.feed_dissipation({"EDR ε̄ (W/kg)": 2.0}, FeedLocation.NEAR_IMPELLER) == 2.0
    assert op.feed_dissipation({"EDR ε̄ (W/kg)": 2.0, "ε_max (W/kg)": 9.0},
                               FeedLocation.NEAR_IMPELLER) == 9.0
    assert op.feed_dissipation({"EDR ε̄ (W/kg)": 2.0}, FeedLocation.SURFACE) == pytest.approx(0.4)


def test_optional_blocks_only_appear_when_requested():
    bare = op.evaluate_point(_inp(), 3.0, 10.0)
    assert "Da_meso" not in bare and "Q_gen (W)" not in bare and "N_js (RPM)" not in bare
    full = op.evaluate_point(
        _inp(solids=SOLIDS, feed=op.Feed(FeedLocation.BULK, 0.003), heat=op.Heat(25.0, 15.0)),
        3.0, 10.0)
    assert {"Da_meso", "Q_gen (W)", "N_js (RPM)", "Da_SL"} <= set(full)


# One impeller whose centre is 0.05 m above the vessel bottom; 15 L fill.
DD_GEO = GEO.with_overrides(impellers=((0, 0.1, 0.05),))
HEADSPACE = op.Gas(present=True, C_star_mol_L=0.003, T_K=298.15, P_Pa=101325.0)
V_DD = 15.0
H_SUB = DD_GEO.liquid_height(V_DD) - 0.05
N_MIN = (0.15 * 9.81 * H_SUB / 0.1**2) ** 0.5


def test_drawdown_uses_upper_impeller_submergence_and_dynochem_constants():
    out = op.evaluate_point(_inp(geometry=DD_GEO, gas=HEADSPACE), 1.5 * N_MIN, V_DD)
    eps = out["EDR ε̄ (W/kg)"]
    assert out["H_sub (m)"] == pytest.approx(H_SUB)
    assert out["N_min drawdown (RPM)"] == pytest.approx(N_MIN * 60.0)
    assert out["kLa_drawdown_P (1/s)"] == pytest.approx(0.07 * eps**0.53)
    kla = 0.07 * eps**0.56 * (H_SUB / 0.1) ** 0.08
    assert out["kLa_drawdown (1/s)"] == pytest.approx(kla)
    rate = kla * V_DD / 1000.0 * 3.0
    assert out["Drawdown rate (mol/s)"] == pytest.approx(rate)
    assert out["Drawdown time t_mt (s)"] == pytest.approx(1.0 / kla)
    assert out["Q_g,min (m³/s)"] == pytest.approx(rate * 8.314462618 * 298.15 / 101325.0)
    assert out["Da_GL"] == pytest.approx((1.0 / kla) / RXN.t_rxn)


def test_no_drawdown_below_n_min_or_when_sparged():
    below = op.evaluate_point(_inp(geometry=DD_GEO, gas=HEADSPACE), 0.9 * N_MIN, V_DD)
    assert below["kLa_drawdown (1/s)"] == 0.0 and below["kLa_drawdown_P (1/s)"] == 0.0
    sparged = op.evaluate_point(
        _inp(geometry=DD_GEO, gas=op.Gas(v_s=0.005, present=True)), 1.5 * N_MIN, V_DD)
    assert "kLa_drawdown (1/s)" not in sparged


def test_drawdown_picks_highest_submerged_impeller():
    h = DD_GEO.liquid_height(V_DD)
    geo = GEO.with_overrides(impellers=((0, 0.1, 0.05), (1, 0.08, h - 0.04), (2, 0.06, h + 0.1)))
    out = op.drawdown(_inp(geometry=geo, gas=HEADSPACE), {"EDR ε̄ (W/kg)": 1.0}, 10.0, V_DD)
    assert out["D_upper (m)"] == 0.08
    assert out["H_sub (m)"] == pytest.approx(0.04)


def test_impeller_positions_use_blade_centre_or_underside():
    row = pd.Series({"impeller_count": 2, "D_imp_m": 0.1, "imp1_clearance_m": 0.03,
                     "imp1_height_m": 0.02, "D_imp2_m": 0.08, "imp2_clearance_m": 0.2})
    assert VesselGeometry.from_row(row).impellers == ((0, 0.1, 0.04), (1, 0.08, 0.2))


def test_da_gl_basis_names_the_kla_that_sets_it():
    above = op.evaluate_point(_inp(geometry=DD_GEO, gas=HEADSPACE), 1.5 * N_MIN, V_DD)
    below = op.evaluate_point(_inp(geometry=DD_GEO, gas=HEADSPACE), 0.9 * N_MIN, V_DD)
    assert above["Da_GL basis"] == "headspace drawdown (Dynochem)"
    assert below["Da_GL basis"] == "free surface (Lamont–Scott)"
    assert op.gl_basis(0.02, 0.01, 0.0) == "sparged (van 't Riet)"
    assert op.gl_basis(0.02, 0.01, 0.0, literature=False) == "sparged"
