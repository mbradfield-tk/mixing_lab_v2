"""Request -> result services of the Reaction Mixing Sensitivity Assessment.

Resolves the laboratory and plant vessels, fluid and particles against the databases
(reusing the Bourne Protocol system and the Vessel Assessment solids calculations) and runs
the stage rules of :mod:`core.msa_rules`.
"""
from __future__ import annotations

import math
from dataclasses import replace

from core import bourne_plan as plan
from core import msa_catalog as cat
from core import msa_rules as rules
from core import operating_point as op
from core import schemas as s
from core import services
from core.msa_rules import _pos, g
from core.records import VesselGeometry, fluid_props, reactor_row, sf
from core.serialize import jsonable

RULE_OF_THUMB_PHI = {"surface": 0.1, "bulk": 1.0, "impeller": 2.0}
H_T_RANGE = (0.5, 1.5)


# ---------------------------------------------------------------------------
# Options
# ---------------------------------------------------------------------------
def _items(pairs) -> list[s.OptionItem]:
    return [s.OptionItem(code=p[0], label=p[1]) for p in pairs]


def msa_options() -> s.MsaOptions:
    return s.MsaOptions(
        protocol_version=cat.PROTOCOL_VERSION,
        lists={
            "answers": _items(cat.ANSWERS), "confidence": _items(cat.CONFIDENCE),
            "operation_types": _items(cat.OPERATION_TYPES), "dev_phases": _items(cat.DEV_PHASES),
            "response_types": _items(cat.RESPONSE_TYPES), "directions": _items(cat.DIRECTIONS),
            "phase_classes": _items(cat.PHASE_CLASSES), "phase_roles": _items(cat.PHASE_ROLES),
            "addition_modes": _items(cat.ADDITION_MODES), "feed_points": _items(cat.FEED_POINTS),
            "rate_classes": _items(cat.RATE_CLASSES), "supply_modes": _items(cat.SUPPLY_MODES),
            "step_types": _items(cat.STEP_TYPES), "tr_sources": _items(cat.TR_SOURCES),
            "shear_measures": _items(cat.SHEAR_MEASURES),
            "secondary_checks": _items(cat.SECONDARY_CHECKS),
            "fit_gap": _items(cat.FIT_GAP), "value_sources": _items(cat.VALUE_SOURCES),
            "locations": _items(rules.LOCATIONS.items()),
            "mechanisms": _items(cat.MECHANISMS.items()),
            "phase_systems": _items((tag, v["system"]) for tag, v in cat.PHASE_SCREEN.items()),
        },
        strings={
            "vessel_changes": cat.VESSEL_CHANGES, "nonstandard_geometry": cat.NONSTANDARD_GEOMETRY,
            "held_constant": cat.HELD_CONSTANT, "cpp_candidates": cat.CPP_CANDIDATES,
            "response_steps": cat.RESPONSE_STEPS, "triggers": cat.TRIGGERS,
            "report_template": cat.REPORT_TEMPLATE, "cfd_requirements": cat.CFD_REQUIREMENTS,
            "reaction_orders": list(services.kinetics.ORDER_OPTIONS),
            **{f"phase_variables:{tag}": v["variables"] for tag, v in cat.PHASE_SCREEN.items()},
        },
        blocks=[s.MsaBlock(code=b.code, title=b.title, question=b.question, triggers=b.triggers,
                           shown_if=b.shown_if) for b in cat.BLOCKS],
        questions=[s.MsaQuestion(
            code=q.code, block=q.block, text=q.text, detail=q.detail,
            answers=[s.OptionItem(code=a, label=cat.ANSWER_LABEL[a]) for a in q.answers])
            for q in cat.QUESTIONS],
        stages=[s.MsaStageInfo(**st, plant_data=cat.PLANT_DATA[st["stage"]]) for st in cat.STAGES],
        tables={
            "mechanism_variables": cat.MECHANISM_VARIABLES,
            "step_types": [{"Type of step": label, "Typical response": resp,
                            "Typical measurement": meas} for _c, label, resp, meas in cat.STEP_TYPES],
            "tr_sources": [{"Information available": label, "How t_R is obtained": how,
                            "Confidence": conf or "—"} for _c, label, how, conf in cat.TR_SOURCES],
            "tags": [{"Tag": tag, "Mechanism": label, "Used to": used}
                     for tag, (label, used) in cat.TAGS.items()],
            "phase_screen": [{"System": v["system"], "Variables to vary":
                              "; ".join(v["variables"]), "A response means": v["indicates"]}
                             for v in cat.PHASE_SCREEN.values()],
            "criteria": [{"Scenario": sc, "Criterion": cr,
                          "Secondary checks": sec}
                         for sc, cr, sec in cat.CRITERIA.values()],
            "fit_gap": [{"Option": f"{code}. {name}", "Examples": ex,
                         "When to use": when, "Constraints": cons}
                        for code, name, ex, when, cons in cat.FIT_GAP],
            "da_thresholds": [
                {"Da (any mechanism)": "< 0.1", "Classification": "Not limited by that mechanism",
                 "Implication": "Kinetic control; scale-independent"},
                {"Da (any mechanism)": "0.1 – 10", "Classification": "Transitional / sensitive",
                 "Implication": "Outcome changes on scale-up; needs a Stage 4 criterion"},
                {"Da (any mechanism)": "> 10", "Classification": "Transport-controlled",
                 "Implication": "Hold the controlling time scale, or redesign (dilution, feed "
                                "point, flow mixer)"}],
        },
        response_directions={code: d for code, _l, d in cat.RESPONSE_TYPES},
        limitations=cat.LIMITATIONS)


# ---------------------------------------------------------------------------
# Vessels
# ---------------------------------------------------------------------------
def _with_fluid(sys: plan.BourneSystem, fluid: s.FluidSpec) -> plan.BourneSystem:
    return replace(sys, rho=fluid.rho_kg_m3 or sys.rho, mu=fluid.mu_Pa_s or sys.mu,
                   D_mol=fluid.D_mol_m2_s or sys.D_mol)


def vessel_system(reactor: str, fluid: s.FluidSpec, V_L: float | None, D_imp_m: float | None = None,
                  Np: float | None = None) -> tuple[plan.BourneSystem | None, VesselGeometry | None, str]:
    """(system, geometry, problem) of a database vessel at a fill volume; the system is None
    with the reason when the vessel or its geometry is not usable."""
    if not reactor:
        return None, None, "no vessel chosen"
    try:
        sys = services.bourne_system(s.BournePlanRequest(
            reactor=reactor, fluid=fluid.name, T_C=fluid.T_C, P_atm=fluid.P_atm, V_L=V_L,
            D_imp_m=D_imp_m, Np=Np))
    except (LookupError, ValueError) as exc:
        return None, None, str(exc).strip("'\"")
    geo = VesselGeometry.from_row(reactor_row(reactor))
    geo = geo.with_overrides(D_imp=sys.D_imp, Np=sys.Np)
    return _with_fluid(sys, fluid), geo, ""


def provisional_system(fluid: s.FluidSpec, V_L: float, d_over_t: float, Po: float
                       ) -> tuple[plan.BourneSystem, VesselGeometry]:
    """Standard geometry (H = T) for a plant vessel that has not been selected."""
    props = fluid_props(fluid.name, fluid.T_C, fluid.P_atm)
    T, D = rules.standard_geometry(V_L, d_over_t)
    sys = plan.BourneSystem(D_imp=D, Np=Po, rho=fluid.rho_kg_m3 or props["rho"],
                            mu=fluid.mu_Pa_s or props["mu"], D_mol=fluid.D_mol_m2_s or props["D_mol"],
                            V_L=V_L, D_tank=T, H_liquid=T)
    return sys, VesselGeometry(D_tank=T, D_imp=D, H_max=T, Np=Po, Nq=0.79)


def geometry_flags(reactor: str, sys: plan.BourneSystem, triage: s.MsaTriage) -> list[str]:
    """Reasons the plant vessel is outside the range of the correlations (Table 11-1)."""
    flags = [f"{name} (Stage 0, block K)" for name in triage.nonstandard_geometry]
    row = reactor_row(reactor) if reactor else None
    if row is not None and not row.empty:
        baffles = str(row.get("baffles", "") or "").strip().lower()
        if baffles in ("no", "none", "0", "0.0") and not any("Unbaffled" in f for f in flags):
            flags.append("unbaffled (vessel record)")
        if (sf(row.get("impeller_count")) > 1 or sys.extra_impellers) \
                and not any("Multi-impeller" in f for f in flags):
            flags.append("multiple impellers (vessel record)")
        if "glass" in str(row.get("lining_material", "") or "").lower() \
                and not any("Glass-lined" in f for f in flags):
            flags.append("glass-lined (vessel record)")
    if sys.D_tank > 0 and sys.H_liquid > 0:
        h_t = sys.H_liquid / sys.D_tank
        if not H_T_RANGE[0] <= h_t <= H_T_RANGE[1]:
            flags.append(f"H/T = {g(h_t, 2)} at the fill volume, far from 1")
    return flags


def _solids_ctx(spec: s.SolidsSpec | None, sys: plan.BourneSystem, geo: VesselGeometry) -> dict:
    if spec is None:
        return {}
    st = op.solids_static(
        op.Solids(rho_p=spec.rho_p_kg_m3, d50_um=spec.d50_um, phi=spec.sphericity,
                  x_wt=spec.loading_g_per_100g, S_zw=spec.zwietering_S, gmb_z=spec.gmb_z,
                  cd=spec.clearance_ratio),
        op.Fluid("", sys.rho, sys.mu, sys.D_mol), geo)
    return {"njs_rps": st["njs_rps"], "kla_sl": st["kLa_SL"]}


def _solve_n(f, target: float, lo: float, hi: float) -> float | None:
    """Speed (RPM) in [lo, hi] at which the increasing function ``f(rpm)`` reaches ``target``."""
    if not (hi > lo > 0) or f(lo) > target or f(hi) < target:
        return None
    for _ in range(60):
        mid = math.sqrt(lo * hi)
        lo, hi = (mid, hi) if f(mid) < target else (lo, mid)
    return math.sqrt(lo * hi)


# ---------------------------------------------------------------------------
# Assessment
# ---------------------------------------------------------------------------
def msa_run(req: s.MsaRequest) -> dict:
    """Raw stage results (rule dicts) of an assessment request."""
    t = req.triage.model_dump()
    c = req.chemistry.model_dump()
    sc = req.screen.model_dump()
    ts = req.timescales.model_dump()
    su = req.scale_up.model_dump()
    cf = req.confirmation.model_dump()
    record = req.record.model_dump()
    pl, mp = req.timescales.plant, ts

    tri = rules.triage(t, req.record.step_id)
    chem = rules.chemistry(c, t, tri)
    tr, tags, fed = chem["t_R"], tri["tag_codes"], tri["fed"]
    opts = {"u_ratio": {"surface": ts["u_ratio_surface"], "bulk": ts["u_ratio_bulk"],
                        "impeller": ts["u_ratio_impeller"]},
            "meso_A": ts["meso_A"], "L_ratio": ts["L_ratio"],
            "lab_pipe_mm": ts["lab_feed_pipe_id_mm"] or t["feed_pipe_id_mm"]}

    # --- Vessels ------------------------------------------------------------------------
    lab_sys, lab_geo, lab_problem = vessel_system(req.screen.reactor, req.fluid, req.screen.V_L,
                                                  req.screen.D_imp_m, req.screen.Np)
    provisional = pl.mode == "provisional"
    plant_sys = plant_geo = None
    plant_problem = ""
    if provisional:
        v_plant = pl.V_L or req.triage.scale_target_L
        if _pos(v_plant) and _pos(pl.d_over_t) and _pos(pl.Po) and _pos(pl.pm_W_kg):
            plant_sys, plant_geo = provisional_system(req.fluid, v_plant, pl.d_over_t, pl.Po)
        else:
            plant_problem = "Enter the target scale (Stage 0) or the provisional plant volume."
    else:
        plant_sys, plant_geo, why = vessel_system(pl.reactor, req.fluid, pl.V_L)
        if plant_sys is None:
            plant_problem = f"Plant vessel: {why}."
        elif not _pos(pl.N_rpm):
            plant_problem = "Enter the intended plant stirrer speed."

    def plant_n(sys: plan.BourneSystem, n_rpm: float | None) -> float:
        if _pos(n_rpm):
            return n_rpm / 60.0
        return plan.n_for_pm(pl.pm_W_kg, sys.V_m3, sys.Np_power, sys.D_imp)

    # --- Stage 2 ------------------------------------------------------------------------
    centre_pm, centre_note = plan.DEFAULT_CENTER_PM, "Default centre point 0.2 W/kg (≈ 1 hp per 1000 US gal)."
    if req.screen.centre == "custom_pm" and _pos(req.screen.centre_pm_W_kg):
        centre_pm, centre_note = req.screen.centre_pm_W_kg, f"Custom centre point {g(req.screen.centre_pm_W_kg)} W/kg."
    elif req.screen.centre == "custom_rpm" and _pos(req.screen.centre_rpm) and lab_sys is not None:
        centre_pm = plan.specific_power(lab_sys, req.screen.centre_rpm / 60.0)
        centre_note = f"Custom centre point {g(req.screen.centre_rpm)} RPM = {g(centre_pm)} W/kg."
    elif req.screen.centre == "plant":
        if plant_sys is not None and not plant_problem and not provisional:
            centre_pm = plan.specific_power(plant_sys, pl.N_rpm / 60.0)
            centre_note = (f"Plant P/m at the intended speed ({g(pl.N_rpm)} RPM in {pl.reactor}): "
                           f"{g(centre_pm)} W/kg.")
        else:
            centre_note = ("Plant not yet defined (Stage 3): default centre point 0.2 W/kg used.")
    scr = rules.screen(sc, lab_sys, t=t, tri=tri, chem=chem, centre_pm=centre_pm,
                       centre_note=centre_note, opts=opts)
    if lab_sys is None and req.screen.reactor:
        scr["blocked"] = f"Laboratory reactor: {lab_problem}."
        scr["gate"] = rules.gate(2, "pending", "unknown", "Gate 2 open", scr["blocked"])

    # --- Stage 3 conditions ----------------------------------------------------------------
    lab_ctx = {"vvm": ts["lab_vvm"], "kla": ts["lab_kla_1_s"], "kla_source": "measurement"}
    plant_ctx = {"vvm": pl.vvm, "kla": pl.kla_1_s, "kla_source": pl.kla_source}
    if lab_sys is not None:
        lab_ctx |= _solids_ctx(req.timescales.solids, lab_sys, lab_geo)

    def finish(cond: dict, sys: plan.BourneSystem, ctx: dict, sources: dict) -> dict:
        cond["da"] = rules.mixing_da(cond, tr, sources)
        cond["ip"] = rules.interphase(cond, sys, ctx, mp, tr, tags)
        return cond

    lab = [finish(r, lab_sys, lab_ctx, {"phi": req.screen.phi_source}) for r in scr["runs"]]
    plant_sources = {"phi": pl.phi_source if pl.phi else "correlation",
                     "u": pl.u_source if pl.u_m_s else "correlation",
                     "theta95": pl.theta95_source if pl.theta95_s else "correlation"}
    worst_in = req.scale_up.worst
    worst_defined = any(v is not None for v in (worst_in.N_rpm, worst_in.V_L, worst_in.feed_time_min,
                                                worst_in.feed_location))

    def plant_condition(label: str, n_rpm: float | None, v_l: float | None, tf_min: float | None,
                        location: str) -> tuple[dict, plan.BourneSystem, dict]:
        sys, geo = plant_sys, plant_geo
        if _pos(v_l) and abs(v_l - plant_sys.V_L) > 1e-9:
            if provisional:
                h = v_l / 1000.0 / (math.pi * plant_sys.D_tank**2 / 4.0)
                sys = replace(plant_sys, V_L=v_l, H_liquid=h)
            else:
                alt, alt_geo, _why = vessel_system(pl.reactor, req.fluid, v_l)
                if alt is not None:
                    sys, geo = alt, alt_geo
        ctx = plant_ctx | _solids_ctx(req.timescales.solids, sys, geo)
        tf_s = (tf_min or 0.0) * 60.0
        cond = rules.condition(
            sys, plant_n(sys, n_rpm), label=label, scale="plant", location=location,
            phi=pl.phi if _pos(pl.phi) and location == pl.feed_location else RULE_OF_THUMB_PHI[location],
            u_ratio=opts["u_ratio"][location], fed=fed,
            q_b=(pl.feed_volume_L or 0.0) * 1e-3 / tf_s if tf_s > 0 else 0.0, t_f_s=tf_s,
            d_pipe=(pl.feed_pipe_id_mm or 0.0) / 1000.0, meso_A=ts["meso_A"], L_ratio=ts["L_ratio"],
            u=pl.u_m_s if location == pl.feed_location else None, theta95=pl.theta95_s)
        return finish(cond, sys, ctx, plant_sources), sys, ctx

    plant: list[dict] = []
    set_sys = set_ctx = None
    blocked3 = ""
    if scr["blocked"] or not lab:
        blocked3 = "Design the screen first (Stage 2)."
    elif plant_problem:
        blocked3 = plant_problem
    elif fed and not (_pos(pl.feed_time_min) and _pos(pl.feed_volume_L)):
        blocked3 = "Enter the plant feed time and feed volume."
    if plant_sys is not None and not plant_problem:
        cond, set_sys, set_ctx = plant_condition(
            "Plant set-point" + (" (provisional)" if provisional else ""), pl.N_rpm, None,
            pl.feed_time_min, pl.feed_location)
        plant.append(cond)
        if worst_defined:
            wc, _s, _c = plant_condition(
                "Plant worst case", worst_in.N_rpm or pl.N_rpm, worst_in.V_L,
                worst_in.feed_time_min or pl.feed_time_min, worst_in.feed_location or pl.feed_location)
            plant.append(wc)
    plant_note = ""
    if plant:
        plant_note = ("Provisional plant (no vessel selected): standard geometry, H = T, D/T = "
                      f"{g(pl.d_over_t, 2)}, Po = {g(pl.Po, 2)}, ε̄ = {g(pl.pm_W_kg)} W/kg. "
                      "Repeat Stages 3–5 once the vessel is selected." if provisional else
                      f"Plant vessel {pl.reactor} at {g(plant[0]['N_rpm'])} RPM and {g(plant[0]['V_L'])} L.")
    flags = geometry_flags("" if provisional else pl.reactor, plant_sys, req.triage) \
        if plant_sys is not None else [f"{n} (Stage 0, block K)" for n in req.triage.nonstandard_geometry]
    stage3 = rules.timescales(ts, lab=lab, plant=plant if not blocked3 else [], tr=tr, tri=tri, t=t,
                              chem=chem, scr=scr, blocked=blocked3, plant_note=plant_note,
                              provisional=provisional, geometry_flags=flags)
    stage3["catalyst_test"] = rules.catalyst_test(ts["catalyst_test"], ts["c_star_mol_L"],
                                                  ts["catalyst_w_kg_m3"]) if cat.GLS in tags else None

    # --- Stage 4 ------------------------------------------------------------------------
    lab_ref = lab[0] if lab else None
    required: dict = {}
    ratio = None
    if lab_ref is not None and plant and not blocked3:
        p0 = plant[0]
        ratio = set_sys.D_imp / lab_sys.D_imp if lab_sys.D_imp > 0 else None
        required["n_max_rpm"] = set_sys.n_max
        if p0["phi"] > 0:
            required["N_micro_rpm"] = plan.n_for_pm(lab_ref["eps_loc"] / p0["phi"], set_sys.V_m3,
                                                    set_sys.Np_power, set_sys.D_imp) * 60.0
        if p0["ip"].get("N_js_rpm"):
            required["N_js_rpm"] = p0["ip"]["N_js_rpm"]
        if fed and p0["theta95"] > 0:
            required["tf_macro_min"] = rules.TF_THETA_MIN * p0["theta95"] / 60.0
        if fed and _pos(pl.feed_volume_L):
            crits = [rules.critical_feed_time(p, pl.feed_volume_L * 1e-3, ts["meso_A"], ts["L_ratio"])
                     for p in plant]
            required["tf_meso_min"] = [None if x is None else x / 60.0 for x in crits]
            lab_crit = rules.critical_feed_time(lab_ref, (req.screen.feed_volume_mL or 0.0) * 1e-6,
                                                ts["meso_A"], ts["L_ratio"])
            required["tf_meso_lab_min"] = None if lab_crit is None else lab_crit / 60.0
    stage4 = rules.scale_up(su, ts=stage3, tri=tri, chem=chem, scr=scr, c=c, lab_ref=lab_ref,
                            plant=plant if not blocked3 else [], required=required, scale_ratio=ratio,
                            worst_defined=worst_defined)

    # --- Stage 5 ------------------------------------------------------------------------
    target = plant[-1] if plant and not blocked3 else None
    design: list[dict] = []
    actual = None
    if target is not None and stage3["classification"] == "sensitive":
        design = _scale_down_design(target, stage3["controlling"], lab_sys, lab_ctx, scr, req, opts, ts,
                                    tags)
        if _pos(req.confirmation.N_rpm):
            loc = req.confirmation.feed_location or req.screen.baseline_location
            tf_s = (req.confirmation.feed_time_min or 0.0) * 60.0
            actual = finish(rules.condition(
                lab_sys, req.confirmation.N_rpm / 60.0, label="Confirmation run", location=loc,
                phi=rules.phi_of(sc, loc), u_ratio=opts["u_ratio"][loc], fed=fed,
                q_b=(req.screen.feed_volume_mL or 0.0) * 1e-6 / tf_s if tf_s > 0 else 0.0, t_f_s=tf_s,
                d_pipe=(opts["lab_pipe_mm"] or 0.0) / 1000.0, meso_A=ts["meso_A"], L_ratio=ts["L_ratio"]),
                lab_sys, lab_ctx, {"phi": req.screen.phi_source})
    stage5 = rules.confirmation(cf, ts=stage3, su=stage4, chem=chem, scr=scr, record=record,
                                target=target, design=design, actual=actual)

    gates = [tri["gate"], chem["gate"], scr["gate"], stage3["gate"], stage4["gate"], stage5["gate"]]
    return {"stage0": tri, "stage1": chem, "stage2": scr, "stage3": stage3, "stage4": stage4,
            "stage5": stage5, "summary": rules.summary(gates, tri, stage3, stage4),
            "lab_sys": lab_sys, "plant_sys": set_sys, "actual": actual, "target": target}


def _scale_down_design(target: dict, controlling: list[str], lab_sys: plan.BourneSystem, lab_ctx: dict,
                       scr: dict, req: s.MsaRequest, opts: dict, ts: dict, tags: list[str]) -> list[dict]:
    """Lab settings that reproduce the plant limiting ratio of each controlling mechanism
    (Section 12.1): the ratio is matched, not the plant speed or P/V."""
    sc = req.screen.model_dump()
    window = scr["window"]
    lo, hi = window["lo"], window["hi"] or 1e9
    base_loc = req.screen.baseline_location
    centre_n = scr["runs"][0]["N_rpm"]
    rows: list[dict] = []
    n_ref, loc_ref = centre_n, base_loc

    def in_window(n: float | None) -> str:
        if n is None:
            return "not reachable"
        if n < lo * 0.999:
            return f"below the allowed minimum ({g(lo)} RPM)"
        if n > hi * 1.001:
            return f"above the allowed maximum ({g(hi)} RPM)"
        return "within the allowed speed window"

    def lab_cond(n_rpm: float, loc: str, tf_min: float = 0.0) -> dict:
        tf_s = tf_min * 60.0
        cond = rules.condition(
            lab_sys, n_rpm / 60.0, label="", location=loc, phi=rules.phi_of(sc, loc),
            u_ratio=opts["u_ratio"][loc], fed=target["fed"],
            q_b=(req.screen.feed_volume_mL or 0.0) * 1e-6 / tf_s if tf_s > 0 else 0.0, t_f_s=tf_s,
            meso_A=ts["meso_A"], L_ratio=ts["L_ratio"])
        cond["ip"] = rules.interphase(cond, lab_sys, lab_ctx, ts, {"t_R": None}, tags)
        return cond

    if "micromixing" in controlling:
        found = False
        for loc in dict.fromkeys([base_loc, rules.OPPOSITE[base_loc], "bulk"]):
            pm = target["eps_loc"] / rules.phi_of(sc, loc) * (lab_sys.nu / (target["nu"] or lab_sys.nu))
            n = plan.n_for_pm(pm, lab_sys.V_m3, lab_sys.Np_power, lab_sys.D_imp) * 60.0
            where = in_window(n)
            ok = where.startswith("within")
            rows.append({"Mechanism": "Micromixing", "Matched quantity": f"t_E = {g(target['t_E'], 2)} s (same Da_E)",
                         "Lab setting": f"{g(pm)} W/kg ≈ {g(n)} RPM, feed at {rules.LOCATIONS[loc].lower()}",
                         "Feasible": where})
            if ok and not found:
                n_ref, loc_ref, found = n, loc, True
    ref = lab_cond(n_ref, loc_ref)
    at = f"{g(n_ref)} RPM, feed at {rules.LOCATIONS[loc_ref].lower()}"
    if "mesomixing" in controlling and _pos(target.get("t_S")) and _pos(req.screen.feed_volume_mL):
        q = math.pi * ref["u"] * ref["eps_loc"] * (target["t_S"] / ts["meso_A"]) ** 3
        tf = req.screen.feed_volume_mL * 1e-6 / q / 60.0 if q > 0 else None
        rows.append({"Mechanism": "Mesomixing", "Matched quantity": f"t_S = {g(target['t_S'], 2)} s (same Da_S)",
                     "Lab setting": f"feed time ≈ {g(tf)} min at {at}", "Feasible": _tf_ok(tf, req)})
    if "macromixing" in controlling and _pos(target.get("tf_over_theta")):
        tf = target["tf_over_theta"] * ref["theta95"] / 60.0
        rows.append({"Mechanism": "Macromixing", "Matched quantity": f"t_f/θ95 = {g(target['tf_over_theta'], 2)}",
                     "Lab setting": f"feed time ≈ {g(tf)} min at {at} (θ95 = {g(ref['theta95'], 2)} s)",
                     "Feasible": _tf_ok(tf, req)})
    if {"solid_liquid", "gas_liquid_solid"} & set(controlling) \
            and _pos(target["ip"].get("N_over_N_js")) and _pos(lab_ctx.get("njs_rps")):
        njs = lab_ctx["njs_rps"] * 60.0 + (ts["njsg_slope"] * (lab_ctx.get("vvm") or 0.0) * 60.0
                                           if target["ip"].get("N_js_label") == "N_jsg" else 0.0)
        n = target["ip"]["N_over_N_js"] * njs
        rows.append({"Mechanism": "Solids suspension",
                     "Matched quantity": f"N/{target['ip']['N_js_label']} = {g(target['ip']['N_over_N_js'], 2)}",
                     "Lab setting": f"{g(n)} RPM ({target['ip']['N_js_label']} = {g(njs)} RPM at lab scale)",
                     "Feasible": in_window(n)})
    if {"gas_liquid", "gas_liquid_solid"} & set(controlling) and _pos(target["ip"].get("kla")):
        want = target["ip"]["kla"]
        n = _solve_n(lambda rpm: lab_cond(rpm, base_loc)["ip"].get("kla") or 0.0, want,
                     max(lo, 1.0), hi if hi < 1e9 else 3000.0) if not _pos(lab_ctx.get("kla")) else None
        rows.append({"Mechanism": "Gas–liquid", "Matched quantity": f"k_La = {g(want)} 1/s (same k_La·c*/r_max)",
                     "Lab setting": f"{g(n)} RPM" if n else "set the lab gas rate / speed to reach this k_La "
                                    "(measure it at lab scale)", "Feasible": in_window(n) if n else "—"})
    if "liquid_liquid" in controlling:
        n = plan.n_for_pm(target["pm"], lab_sys.V_m3, lab_sys.Np_power, lab_sys.D_imp) * 60.0
        rows.append({"Mechanism": "Liquid–liquid", "Matched quantity": f"ε̄ = {g(target['pm'])} W/kg",
                     "Lab setting": f"{g(n)} RPM", "Feasible": in_window(n)})
    return rows


def _tf_ok(tf: float | None, req: s.MsaRequest) -> str:
    safe = req.triage.safe_feed_time_min
    if tf is None:
        return "—"
    if safe.min is not None and tf < safe.min:
        return f"below the safe minimum feed time ({g(safe.min)} min)"
    if safe.max is not None and tf > safe.max:
        return f"above the safe maximum feed time ({g(safe.max)} min)"
    return "within the safe feed-time range"


# ---------------------------------------------------------------------------
# Response
# ---------------------------------------------------------------------------
def _r(x, sig: int = 4):
    """Rounded number for a display table (None when missing / not finite)."""
    if x is None or not isinstance(x, (int, float)) or not math.isfinite(x):
        return None
    return float(f"{x:.{sig}g}")


def run_table(scr: dict, unit: str) -> list[dict]:
    resp = f"Response ({unit})" if unit else "Response"
    return [{
        "Run": r["label"], "Target P/m (W/kg)": _r(r["pm_target"]), "Achieved P/m (W/kg)": _r(r["pm"]),
        "N (RPM)": _r(r["N_rpm"]), "Re": _r(r["Re"], 3), "Feed time (min)": _r(r["feed_time_min"]),
        "Feed rate (mL/min)": _r(r["feed_rate_mL_min"]), "Feed location": rules.LOCATIONS[r["location"]],
        "ε_loc/ε̄": _r(r["phi"]), "ε_loc (W/kg)": _r(r["eps_loc"]), resp: _r(r["response"]),
        "Δ vs baseline": _r(r["delta"]),
        "Significant": "" if r["significant"] is None else ("Yes" if r["significant"] else "No"),
        "Diagnostic purpose": r["purpose"], "Notes": "; ".join(r["notes"]),
    } for r in scr["runs"]]


def time_table(conds: list[dict], tags: list[str]) -> list[dict]:
    rows = []
    for c in conds:
        ip = c["ip"]
        row = {
            "Condition": c["label"], "N (RPM)": _r(c["N_rpm"]), "ε̄ (W/kg)": _r(c["pm"]), "Re": _r(c["Re"], 3),
            "Feed location": rules.LOCATIONS[c["location"]] if c["fed"] else "—",
            "ε_loc/ε̄": _r(c["phi"]) if c["fed"] else None, "t_E (s)": _r(c["t_E"], 3),
            "u (m/s)": _r(c["u"], 3) if c["fed"] else None,
            "Λ_c (mm)": _r(c["Lambda_c"] * 1000.0, 3) if c["Lambda_c"] else None,
            "t_S (s)": _r(c["t_S"], 3), "t_D (s)": _r(c["t_D"], 3), "θ95 (s)": _r(c["theta95"], 3),
            "t_f (min)": _r(c["t_f"] / 60.0) if c["t_f"] else None, "t_f/θ95": _r(c["tf_over_theta"], 3),
            "Feed velocity (m/s)": _r(c["v_feed"], 3),
        }
        if ip.get("N_js_rpm"):
            row[f"{ip['N_js_label']} (RPM)"] = _r(ip["N_js_rpm"])
            row[f"N/{ip['N_js_label']}"] = _r(ip["N_over_N_js"], 3)
        if ip.get("N_jd_rpm"):
            row.update({"N_jd (RPM)": _r(ip["N_jd_rpm"]), "N/N_jd": _r(ip["N_over_N_jd"], 3),
                        "d32 (µm)": _r(ip["d32"] * 1e6, 3)})
        if ip.get("kla") is not None:
            row.update({"k_La (1/s)": _r(ip["kla"], 3), "k_La basis": ip["kla_basis"]})
        if ip.get("Ha") is not None:
            row["Ha"] = _r(ip["Ha"], 3)
        rows.append(row)
    keys = list(dict.fromkeys(k for row in rows for k in row))
    return [{k: row.get(k) for k in keys} for row in rows]


def da_table(conds: list[dict]) -> list[dict]:
    keys = [k for k in rules.MECH_LABEL if any(k in (c["da"] | c["ip"]["da"]) for c in conds)]
    rows = []
    for c in conds:
        da = c["da"] | c["ip"]["da"]
        row = {"Condition": c["label"]}
        for k in keys:
            name = "θ95/t_f" if k == "macro" and c["fed"] else rules.DA_SYMBOL[k]
            row["θ95/t_f (Da_M)" if k == "macro" else name] = rules.da_text(da.get(k))
        sources = sorted({e["source"] for e in da.values()})
        row["Source"] = ", ".join(cat.label_of(cat.VALUE_SOURCES, src) for src in sources)
        if "response" in c:
            row["Response"] = _r(c["response"])
        rows.append(row)
    return rows


def _gate(gt: dict) -> s.MsaGate:
    return s.MsaGate.model_validate(gt)


def msa_result(raw: dict, req: s.MsaRequest) -> s.MsaResult:
    """API result (typed gates and findings, display tables) of :func:`msa_run`."""
    tri, chem, scr, st3, st4, st5 = (raw[f"stage{n}"] for n in range(6))
    tags = tri["tag_codes"]
    tr = chem["t_R"]
    window = scr.get("window")
    window_text = ""
    if window:
        limits = " and ".join(dict.fromkeys(r for r in (window["lo_reason"], window["hi_reason"]) if r))
        window_text = f"Speed window {g(window['lo'])}–{g(window['hi'])} RPM (set by {limits})."
    crit = scr.get("tf_crit")
    ct = st3.get("catalyst_test")
    req_sp = st4.get("required") or {}
    if isinstance(req_sp.get("tf_meso_min"), list):
        req_sp = req_sp | {"tf_meso_min": req_sp["tf_meso_min"][0] if req_sp["tf_meso_min"] else None}
    setpoints = [{"Set-point": label, "Value": _r(req_sp.get(key)), "Units": unit} for key, label, unit in (
        ("N_micro_rpm", "Speed matching the lab local ε at the feed point", "RPM"),
        ("N_js_rpm", "Just-suspended speed at plant", "RPM"),
        ("tf_macro_min", "Minimum feed time for t_f/θ95 ≥ 10", "min"),
        ("tf_meso_min", "Critical feed time at plant", "min"),
        ("n_max_rpm", "Maximum speed of the plant vessel", "RPM")) if _pos(req_sp.get(key))]
    notes = []
    back = [c for c in st3["conditions"] if c.get("back_mixing")]
    if back:
        where = [f"{sum(c['scale'] == 'lab' for c in back)} lab run(s)"] if any(
            c["scale"] == "lab" for c in back) else []
        where += [c["label"].lower() for c in back if c["scale"] == "plant"]
        notes.append("Feed velocity is below the local liquid velocity in " + " and the ".join(where)
                     + ": vessel contents can back-mix into the feed pipe. Use a smaller-bore "
                       "pipe.")
    ha = next((c["ip"]["Ha"] for c in st3["conditions"] if c["ip"].get("Ha") is not None), None)
    if ha is not None:
        notes.append(f"Hatta number Ha = {g(ha, 2)}: {rules.hatta_regime(ha)}.")
    if st3["conditions"]:
        notes.append("Interphase Da use " + st3["conditions"][0]["ip"]["t_R_basis"] + "."
                     if any(n in tags for n in cat.INTERPHASE_TAGS) else
                     "Local ε and u at the feed point are estimates; replace them with CFD or "
                     "measured values where available.")
        if tri["fed"]:
            notes.append("Fed macromixing uses θ95/t_f (θ95/t_R once the reaction is slower "
                         "than the feed); 0.1 means t_f = 10·θ95.")
    return s.MsaResult.model_validate(jsonable({
        "stage0": {k: tri[k] for k in ("outcome", "rule", "missing", "shown_blocks", "hidden_blocks",
                                       "tags", "notes", "gaps", "stage1_requests",
                                       "stage2_suggestions", "fed", "low_risk")}
        | {"gate": tri["gate"], "underlying": tri["underlying"]},
        "stage1": {
            "n": chem["baseline"]["n"], "mean": chem["baseline"]["mean"], "s": chem["baseline"]["s"],
            "three_s": chem["three_s"], "spec_part": chem["spec_part"],
            "recommended_change": chem["recommended_change"],
            "meaningful_change": chem["meaningful_change"], "detectable": chem["detectable"],
            "direction": chem["direction"],
            "t_R": {"source": tr["source"], "source_label": tr["source_label"], "t_R_s": tr["t_R"],
                    "t_low_s": tr["t_low"], "bound": tr["bound"], "confidence": tr["confidence"],
                    "basis": tr["basis"], "text": chem["t_R_text"]},
            "hypothesis": chem["hypothesis"], "definition": chem["definition"],
            "dosing_note": chem["dosing_note"],
            "typical_response": chem["typical_response"],
            "typical_measurement": chem["typical_measurement"], "scouting": chem["scouting"],
            "gate": chem["gate"]},
        "stage2": {
            "blocked": scr["blocked"], "centre_pm_W_kg": scr["centre_pm"], "centre_note": scr["centre_note"],
            "window": window_text,
            "runs": [{"id": r["id"], "label": r["label"], "purpose": r["purpose"], "N_rpm": r["N_rpm"],
                      "pm_target_W_kg": r["pm_target"], "pm_W_kg": r["pm"], "Re": r["Re"],
                      "feed_time_min": r["feed_time_min"], "feed_rate_mL_min": r["feed_rate_mL_min"],
                      "location": rules.LOCATIONS[r["location"]], "phi": r["phi"],
                      "eps_loc_W_kg": r["eps_loc"], "t_E_s": r["t_E"], "notes": r["notes"],
                      "response": r["response"], "delta": r["delta"], "significant": r["significant"]}
                     for r in scr["runs"]],
            "run_table": run_table(scr, req.triage.unit.strip()),
            "variables": [{k: v[k] for k in ("variable", "status", "kind", "detail")} for v in scr["variables"]],
            "candidates": [cat.MECHANISMS[m] for m in scr["candidates"]],
            "interpretation": scr["interpretation"], "tf_crit": crit["text"] if crit else "",
            "pm_span": scr["pm_span"], "warnings": scr["warnings"],
            "phase_suggestions": scr["phase_suggestions"], "response_observed": scr["response_observed"],
            "gate": scr["gate"]},
        "stage3": {
            "blocked": st3["blocked"], "plant_note": st3["plant_note"], "provisional": st3["provisional"],
            "time_table": time_table(st3["conditions"], tags), "da_table": da_table(st3["conditions"]),
            "plant": st3["plant"], "trends": st3["trends"],
            "prerequisites": [{"Condition": p["condition"], "Check": p["check"], "Value": _r(p["value"], 3),
                               "Limit": p["limit"], "Met": "Yes" if p["ok"] else "No"}
                              for p in st3["prerequisites"]],
            "notes": notes, "controlling": st3["controlling"],
            "controlling_labels": [cat.MECHANISMS[m] for m in st3["controlling"]],
            "classification": st3["classification"], "headline": st3["headline"], "detail": st3["detail"],
            "cfd": st3["cfd"],
            "catalyst_test": None if ct is None else {
                "n": ct["n"], "slope": ct["slope"], "intercept": ct["intercept"], "r2": ct["r2"],
                "kla_1_s": ct["kla"], "gl_share": ct["gl_share"], "text": ct["text"]},
            "gate": st3["gate"]},
        "stage4": {
            "blocked": st4["blocked"], "criteria": st4["criteria"], "evaluation": st4["evaluation"],
            "all_met": st4["all_met"], "setpoints": setpoints, "matrix": st4["matrix"],
            "scale_ratio": st4["scale_ratio"], "gate": st4["gate"]},
        "stage5": {
            "required": st5["required"], "design": st5["design"], "limiting": st5["limiting"],
            "matched": [{"Mechanism": m["mechanism"] + (" (limiting)" if m["limiting"] else ""),
                         "Limiting quantity": m["quantity"],
                         "Plant worst case": _r(m["plant"], 3), "Confirmation run": _r(m["lab"], 3),
                         "Result": m["note"] or "—"} for m in st5["matched"]],
            "acceptance_text": st5["acceptance_text"], "accepted": st5["accepted"], "gate": st5["gate"]},
        "summary": {k: raw["summary"][k] for k in ("stages", "verdict", "actions", "scale_up_path",
                                                    "current_stage", "complete")},
    }))


def msa_assess(req: s.MsaRequest) -> s.MsaResult:
    return msa_result(msa_run(req), req)
