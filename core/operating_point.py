"""Single operating-point evaluation shared by the vessel pages.

``evaluate_point`` returns the hydrodynamic dictionary plus Damköhler numbers and,
when the matching options are supplied, solid suspension / mass transfer,
mesomixing (fed-batch) and jacket heat-balance values. All result keys match the
labels the pages display, so callers can index the dict directly.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np

from core.options import CorrSource, FeedLocation
from core.records import VesselGeometry, reactor_row, sf, solvent_props
from utils.calculations import (
    FR_CRIT_VORTEXING,
    JacketDataMissing,
    compute_damkohler_numbers,
    compute_reactor_hydro,
    drawdown_gas_demand,
    estimate_U_detailed,
    estimate_jacket_area,
    gmb_njs,
    heat_generation_rate,
    heat_removal_capacity,
    kla_drawdown_power,
    kla_drawdown_submergence,
    mesomixing_time,
    n_min_drawdown,
    particle_reynolds,
    reaction_rate_mol_per_s,
    settling_velocity,
    solid_liquid_kla,
    solid_liquid_mass_transfer,
    upper_impeller_submergence,
    zwietering_njs,
)
from utils.rom_registry import compute_reactor_hydro_with_mode
from utils.solvent_properties import resolve_solvent_name

# Display label -> correlation-registry mode key.
CORR_SOURCES = {m.label: m.value for m in CorrSource}
CORR_LABELS = {v: k for k, v in CORR_SOURCES.items()}


@dataclass(frozen=True)
class Fluid:
    name: str
    rho: float
    mu: float
    D_mol: float


@dataclass(frozen=True)
class Reaction:
    order: str
    k: float
    C0: float
    t_rxn: float
    dH: float = 0.0  # kJ/mol
    present: bool = True  # False: no reaction - hydrodynamic / filling assessment only


@dataclass(frozen=True)
class Gas:
    v_s: float = 0.0
    coalescing: bool = True
    present: bool = False         # with v_s = 0 (headspace) adds the Dynochem section 7 drawdown
    C_star_mol_L: float = 0.0     # dissolved-gas saturation C*; 0 = no gas-demand values
    T_K: float = 298.15
    P_Pa: float = 101325.0
    Fr_crit: float = FR_CRIT_VORTEXING


@dataclass(frozen=True)
class Solids:
    rho_p: float
    d50_um: float
    phi: float = 1.0
    x_wt: float = 5.0
    S_zw: float = 5.5
    gmb_z: float = 3.0
    cd: float = 0.33


@dataclass(frozen=True)
class Feed:
    location: FeedLocation
    d_pipe_m: float
    sensible_W: float = 0.0  # feed sensible heat into the batch; > 0 when the feed is warmer


@dataclass(frozen=True)
class Heat:
    T_process: float
    T_coolant: float
    htm: str = ""            # coolant / heat-transfer medium; "" = typical jacket h_o
    h_jacket: float = 0.0    # jacket-side h_o from the HTF (W/m²·K); 0 = typical value
    htm_note: str = ""       # e.g. coolant temperature outside the HTF's range


@dataclass(frozen=True)
class PointInputs:
    reactor: str
    geometry: VesselGeometry
    fluid: Fluid
    reaction: Reaction
    corr_mode: CorrSource = CorrSource.LITERATURE
    gas: Gas = field(default_factory=Gas)
    solids: Solids | None = None
    feed: Feed | None = None
    heat: Heat | None = None


def solids_volume_fraction(x_wt: float, rho: float, rho_p: float) -> float:
    """Solids volume fraction of the slurry (V_p / (V_p + V_L)).

    ``x_wt`` follows the Zwietering convention: g solid per 100 g liquid.
    """
    if rho_p <= 0:
        return 0.0
    r = max(x_wt, 0.0) / 100.0 * rho / rho_p
    return r / (1.0 + r)


@lru_cache(maxsize=256)
def solids_static(solids: Solids, fluid: Fluid, geometry: VesselGeometry) -> dict:
    """Speed-independent particle quantities (N_js, settling, k_SL, kLa_SL)."""
    d_p = solids.d50_um * 1e-6
    rho, mu = fluid.rho, fluid.mu
    nu = mu / rho if rho > 0 else 0.0
    drho = abs(solids.rho_p - rho)
    v_t = settling_velocity(d_p, solids.rho_p, rho, mu, solids.phi)
    phi_s = solids_volume_fraction(solids.x_wt, rho, solids.rho_p)
    njs_zw = zwietering_njs(solids.S_zw, nu, d_p, drho, rho, solids.x_wt, geometry.D_imp)
    # GMB defines X_v as a volume percentage (particles / slurry, %).
    njs_gmb = gmb_njs(solids.gmb_z, geometry.Np, geometry.D_imp, d_p, drho, rho,
                      phi_s * 100.0, solids.cd)
    k_sl = solid_liquid_mass_transfer(d_p, v_t, rho, mu, fluid.D_mol)
    return {
        "njs_rps": max(njs_zw, njs_gmb), "njs_zw_rps": njs_zw, "njs_gmb_rps": njs_gmb,
        "v_t": v_t, "Re_p": particle_reynolds(d_p, v_t, rho, mu), "phi_s": phi_s,
        "k_SL": k_sl, "kLa_SL": solid_liquid_kla(k_sl, d_p, phi_s),
    }


def njs_split(inp: PointInputs) -> tuple[float, float] | None:
    """(Zwietering, GMB) just-suspended speeds in RPM; None without solids."""
    if inp.solids is None or inp.solids.d50_um <= 0:
        return None
    s = solids_static(inp.solids, inp.fluid, inp.geometry)
    return s["njs_zw_rps"] * 60.0, s["njs_gmb_rps"] * 60.0


def hydro(inp: PointInputs, N_rps: float, V_L: float) -> dict:
    """Hydrodynamic dictionary at (N, V) for the selected correlation source."""
    g = inp.geometry
    h_liq = g.liquid_height(V_L)
    h, _sources = compute_reactor_hydro_with_mode(
        inp.corr_mode, inp.reactor, N=N_rps, D_imp=g.D_imp, D_tank=g.D_tank,
        H=h_liq, rho=inp.fluid.rho, mu=inp.fluid.mu, Np=g.Np, Nq=g.Nq,
        v_s=inp.gas.v_s, coalescing=inp.gas.coalescing, D_mol=inp.fluid.D_mol,
        V_m3=V_L / 1000.0, extra_impellers=g.submerged_impellers(h_liq))
    return h


def feed_dissipation(h: dict, location: FeedLocation) -> float:
    """Local energy dissipation (W/kg) at the feed point."""
    pv = h.get("EDR ε̄ (W/kg)", 0.0)
    if location == FeedLocation.NEAR_IMPELLER:
        return h.get("ε_max (W/kg)", pv)
    if location == FeedLocation.SURFACE:
        return 0.2 * pv
    return pv


def jacket_ua(inp: PointInputs, N_rps: float, V_L: float) -> tuple[float, float]:
    """(overall U in W/m²·K, wetted jacket area in m²) at (N, V). Raises
    :class:`JacketDataMissing` when the wall / lining data of the vessel is incomplete."""
    g = inp.geometry
    area = estimate_jacket_area(g.D_tank, g.liquid_height(V_L), g.bottom_dish,
                                g.bottom_dish_height)
    u_val, _warn = estimate_U_detailed(
        N_rps=N_rps, D_imp=g.D_imp, D_tank=g.D_tank, rho=inp.fluid.rho, mu=inp.fluid.mu,
        material=g.shell_material, lining_material=g.lining_material,
        wall_thickness_mm=g.wall_thickness_mm, lined=g.lined,
        lining_thickness_mm=g.lining_thickness_mm, fluid_name=inp.fluid.name,
        jacket_htc=inp.heat.h_jacket if inp.heat is not None else 0.0)
    return u_val, area


def drawdown(inp: PointInputs, h: dict, N_rps: float, V_L: float) -> dict:
    """Headspace gas drawdown by the upper submerged impeller (Dynochem section 7).

    H_sub is the liquid height above the impeller centre (underside when the blade height
    is unknown). No gas is drawn down below N_min, so the drawdown kLa is 0 there. Without
    recorded impeller clearances only the power-input kLa is available (N_min unknown).
    """
    g, gas = inp.geometry, inp.gas
    eps_kg = h.get("EDR ε̄ (W/kg)", 0.0)
    h_liq = g.liquid_height(V_L)
    upper = upper_impeller_submergence(
        [(g.impeller_diameter(slot), z) for slot, _d, z in g.impellers], h_liq)
    kla_p = kla_drawdown_power(eps_kg)
    out: dict = {"kLa_drawdown_P (1/s)": kla_p}
    if upper is not None:
        h_sub, d_up = upper
        n_min = n_min_drawdown(h_sub, d_up, gas.Fr_crit)
        drawing = N_rps >= n_min
        kla_sub = kla_drawdown_submergence(eps_kg, h_sub, d_up) if drawing else 0.0
        out.update({
            "H_sub (m)": h_sub, "D_upper (m)": d_up, "N_min drawdown (RPM)": n_min * 60.0,
            "N/N_min drawdown": N_rps / n_min if n_min > 0 else 0.0,
            "kLa_drawdown_P (1/s)": kla_p if drawing else 0.0,
            "kLa_drawdown (1/s)": kla_sub,
            "Drawdown state": ("Drawing down gas - N ≥ N_min" if drawing
                               else "No drawdown - N < N_min (surface aeration only)"),
        })
    elif g.impellers:
        out.update({"kLa_drawdown_P (1/s)": 0.0, "kLa_drawdown (1/s)": 0.0,
                    "Drawdown state": "No drawdown - no impeller below the liquid surface"})
    else:
        out.update({"kLa_drawdown (1/s)": kla_p,
                    "Drawdown state": "N_min unknown - impeller clearances not recorded "
                                      "(power-input kLa only)"})
    if gas.C_star_mol_L > 0:
        d = drawdown_gas_demand(out["kLa_drawdown (1/s)"], V_L / 1000.0, gas.C_star_mol_L,
                                gas.T_K, gas.P_Pa)
        out.update({"Drawdown rate (mol/s)": d["mt_rate"], "Gas required N_mol (mol)": d["N_mol_gas"],
                    "Drawdown time t_mt (s)": d["t_mt"], "Q_g,min (m³/s)": d["Q_g_min"]})
    return out


def gl_basis(kla_sparged: float, kla_surface: float, kla_drawdown: float,
             literature: bool = True) -> str:
    """Which kLa sets Da_GL (the largest). The correlation names are given only for
    literature mode, where a ROM/experimental fit cannot have replaced them."""
    paths = [(kla_sparged, "sparged", "van 't Riet"),
             (kla_surface, "free surface", "Lamont–Scott"),
             (kla_drawdown, "headspace drawdown", "Dynochem")]
    value, path, name = max(paths, key=lambda p: p[0])
    if value <= 0:
        return "none"
    return f"{path} ({name})" if literature or path == "headspace drawdown" else path


def evaluate_point(inp: PointInputs, N_rps: float, V_L: float) -> dict:
    """Hydro + Damköhler (+ solids, gas drawdown, mesomixing, heat balance) at one (N, V)
    point. Without a reaction (``reaction.present`` False) the Damköhler numbers are omitted."""
    h = hydro(inp, N_rps, V_L)
    out = dict(h)
    t_rxn = inp.reaction.t_rxn

    kla_dd = 0.0
    if inp.gas.present and inp.gas.v_s <= 0:
        out.update(drawdown(inp, h, N_rps, V_L))
        kla_dd = out["kLa_drawdown (1/s)"]

    kla_sl = 0.0
    if inp.solids is not None and inp.solids.d50_um > 0:
        s = solids_static(inp.solids, inp.fluid, inp.geometry)
        kla_sl = s["kLa_SL"]
        out.update({
            "N_js (RPM)": s["njs_rps"] * 60.0,
            "N/N_js": N_rps / s["njs_rps"] if s["njs_rps"] > 0 else 0.0,
            "v_t (m/s)": s["v_t"], "Re_p": s["Re_p"],
            "k_SL (m/s)": s["k_SL"], "kLa_SL (1/s)": kla_sl,
        })

    if inp.reaction.present:
        kla_sp, kla_fs = h.get("kLa (1/s)", 0.0), h.get("kLa_surface (1/s)", 0.0)
        out.update(compute_damkohler_numbers(
            h["Blend time 95% (s)"], h["Micromix time t_E (s)"], t_rxn,
            kLa=kla_sp, kLa_surface=kla_fs, kLa_SL=kla_sl, kLa_drawdown=kla_dd))
        out["Da_GL basis"] = gl_basis(kla_sp, kla_fs, kla_dd,
                                      inp.corr_mode == CorrSource.LITERATURE)

    if inp.feed is not None:
        t_meso = mesomixing_time(feed_dissipation(h, inp.feed.location), inp.feed.d_pipe_m)
        out["Mesomixing time t_meso (s)"] = t_meso
        if inp.reaction.present:
            out["Da_meso"] = t_meso / t_rxn if t_rxn > 0 and np.isfinite(t_meso) else 0.0

    q_feed = inp.feed.sensible_W if inp.feed is not None else 0.0
    if inp.heat is not None and (inp.reaction.dH != 0.0 or q_feed != 0.0):
        rx = inp.reaction
        q_gen = heat_generation_rate(rx.dH, reaction_rate_mol_per_s(rx.order, rx.k, rx.C0, V_L))
        q_load = q_gen + q_feed
        out["Q_gen (W)"] = q_gen
        if q_feed != 0.0:
            out.update({"Q_feed (W)": q_feed, "Q_load (W)": q_load})
        try:
            u_val, area = jacket_ua(inp, N_rps, V_L)
        except JacketDataMissing as exc:
            # No U, cooling capacity or heat-balance ratio without the wall / lining data.
            out["Jacket data missing"] = ", ".join(exc.missing)
        else:
            # Signed driving force: a coolant warmer than the batch provides no cooling.
            q_cool = heat_removal_capacity(u_val, area, inp.heat.T_process - inp.heat.T_coolant)
            ua = u_val * area
            out.update({
                "Q_cool (W)": q_cool, "U (W/m²·K)": u_val, "A_ht (m²)": area,
                "UA (W/K)": ua, "sUA (W/K·m³)": ua / (V_L / 1000.0) if V_L > 0 else 0.0,
                "Q_gen/Q_cool (%)": q_load / q_cool * 100.0 if q_cool > 0 else np.inf,
            })
        if inp.heat.htm:
            out.update({"Coolant (HTF)": inp.heat.htm, "h_o jacket (W/m²·K)": inp.heat.h_jacket,
                        "HTF note": inp.heat.htm_note})
    return out


def screening_damkohler(reactor: str, n_rpm: float, v_l: float, solvent: str, T_C: float,
                        t_rxn: float) -> dict | None:
    """Da_macro / Da_micro for a vessel at (N, V) with literature correlations and the
    reaction solvent (water when unknown). None when the vessel geometry is incomplete."""
    row = reactor_row(reactor)
    d_tank, d_imp = sf(row.get("D_tank_m")), sf(row.get("D_imp_m"))
    if row.empty or d_tank <= 0 or d_imp <= 0 or n_rpm <= 0 or v_l <= 0:
        return None
    props = solvent_props(solvent, T_C) or solvent_props("Water", T_C)
    rho = props["rho_kg_m3"] if props else 1000.0
    mu = props["mu_Pa_s"] if props else 1e-3
    # Same Np / Nq fallbacks as the Vessel Assessment, so both pages agree for a vessel.
    geometry = VesselGeometry.from_row(row, H_max_fallback=d_tank)
    h_liq = geometry.liquid_height(v_l)
    h = compute_reactor_hydro(N=n_rpm / 60.0, D_imp=d_imp, D_tank=d_tank,
                              H=h_liq, rho=rho, mu=mu,
                              Np=geometry.Np or None, Nq=geometry.Nq or None, V_m3=v_l / 1000.0,
                              extra_impellers=geometry.submerged_impellers(h_liq))
    t_blend, t_e = h["Blend time 95% (s)"], h["Micromix time t_E (s)"]
    return {
        "reactor": reactor, "N_rpm": n_rpm, "V_L": v_l,
        "fluid": (resolve_solvent_name(solvent) or solvent) if props and solvent else "Water",
        "t_blend": t_blend, "t_E": t_e, "Re": h["Re"], "P_V_W_L": h["P/V (W/L)"],
        "Da_macro": t_blend / t_rxn if t_rxn > 0 else 0.0,
        "Da_micro": t_e / t_rxn if t_rxn > 0 else 0.0,
    }


def screening_suspension(reactor: str, n_rpm: float, solvent: str, T_C: float,
                         solids: Solids) -> dict | None:
    """N/N_js for a vessel at N with the reaction solvent (water when unknown); N_js is the
    higher of Zwietering and GMB. None when the vessel geometry is incomplete."""
    row = reactor_row(reactor)
    if row.empty or sf(row.get("D_tank_m")) <= 0 or sf(row.get("D_imp_m")) <= 0 or n_rpm <= 0:
        return None
    props = solvent_props(solvent, T_C) or solvent_props("Water", T_C)
    fluid = Fluid("", props["rho_kg_m3"] if props else 1000.0,
                  props["mu_Pa_s"] if props else 1e-3, 1e-9)
    geometry = VesselGeometry.from_row(row, H_max_fallback=sf(row.get("D_tank_m")))
    s = solids_static(solids, fluid, geometry)
    zw, gmb = s["njs_zw_rps"] * 60.0, s["njs_gmb_rps"] * 60.0
    njs = max(zw, gmb)
    return {"reactor": reactor, "N_rpm": n_rpm, "N_js_zw_rpm": zw, "N_js_gmb_rpm": gmb,
            "N_js_rpm": njs, "governs": "GMB" if gmb > zw else "Zwietering",
            "ratio": n_rpm / njs if njs > 0 else 0.0, "v_t": s["v_t"], "d50_um": solids.d50_um}
