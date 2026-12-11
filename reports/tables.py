"""Vessel Assessment result tables (shown on the page and embedded in the PDF)."""
from __future__ import annotations

import pandas as pd

from core import sensitivity_rules as rules
from utils.calculations import (
    heat_balance_assessment, particle_suspension_criterion, settling_class, suspension_state,
)

TABLE_COLUMNS = ["Parameter", "Value", "Units"]
MT_COLUMNS = ["Transfer path", "kLa (1/s)", "Demand 1/t_rxn (1/s)", "Capacity / demand",
              "Screening"]

# (hydro-dict key, display name, unit)
HYDRO_ROWS = [
    ("Re", "Reynolds number", "–"),
    ("Power (W)", "Power", "W"),
    ("Impellers in power", "Impellers in power draw", "–"),
    ("P/V (W/L)", "Power per volume", "W/L"),
    ("EDR ε̄ (W/kg)", "Energy dissipation rate ε̄", "W/kg"),
    ("Tip speed (m/s)", "Tip speed", "m/s"),
    ("Blend time 95% (s)", "Blend time (95%)", "s"),
    ("Micromix time t_E (s)", "Micromixing time t_E", "s"),
    ("Kolmogorov η (µm)", "Kolmogorov length η", "µm"),
    ("Circulation time (s)", "Circulation time", "s"),
    ("Avg shear rate (1/s)", "Average shear rate", "1/s"),
    ("Max shear rate (1/s)", "Maximum shear rate", "1/s"),
    ("Torque (N·m)", "Torque", "N·m"),
    ("Froude number", "Froude number", "–"),
    ("kLa_surface (1/s)", "Free-surface kLa (Lamont–Scott)", "1/s"),
]


def drawdown_table(hydro: dict, n_rpm: float) -> pd.DataFrame:
    """Headspace gas drawdown rows (Dynochem section 7)."""
    if "kLa_drawdown (1/s)" not in hydro:
        return pd.DataFrame(columns=TABLE_COLUMNS)
    rows = []
    if "N_min drawdown (RPM)" in hydro:
        rows += [
            {"Parameter": "Upper impeller submergence H_sub", "Value": f"{hydro['H_sub (m)']:.4g}", "Units": "m"},
            {"Parameter": "Upper impeller diameter D", "Value": f"{hydro['D_upper (m)']:.4g}", "Units": "m"},
            {"Parameter": "N_min drawdown", "Value": f"{hydro['N_min drawdown (RPM)']:.1f}", "Units": "RPM"},
            {"Parameter": "Operating speed N", "Value": f"{n_rpm:.1f}", "Units": "RPM"},
            {"Parameter": "N / N_min", "Value": f"{hydro['N/N_min drawdown']:.2f}", "Units": "–"},
        ]
    rows += [
        {"Parameter": "Drawdown state", "Value": hydro["Drawdown state"], "Units": "–"},
        {"Parameter": "Drawdown kLa (Dynochem, power only) A·ε^b", "Value": f"{hydro['kLa_drawdown_P (1/s)']:.3g}", "Units": "1/s"},
    ]
    if "N_min drawdown (RPM)" in hydro:
        rows.append({"Parameter": "Drawdown kLa (Dynochem, power + submergence) C·ε^d·(H/D)^e",
                     "Value": f"{hydro['kLa_drawdown (1/s)']:.3g}", "Units": "1/s"})
    if "Drawdown rate (mol/s)" in hydro:
        t_mt = hydro["Drawdown time t_mt (s)"]
        rows += [
            {"Parameter": "Drawdown mass-transfer rate kLa_c·V_L·C*", "Value": f"{hydro['Drawdown rate (mol/s)']:.3g}", "Units": "mol/s"},
            {"Parameter": "Gas required N_mol = V_L·C*", "Value": f"{hydro['Gas required N_mol (mol)']:.3g}", "Units": "mol"},
            {"Parameter": "Time for mass transfer t_mt",
             "Value": f"{t_mt / 60.0:.3g}" if t_mt != float("inf") else "∞", "Units": "min"},
            {"Parameter": "Minimum gas supply Q_g,min",
             "Value": f"{hydro['Q_g,min (m³/s)'] * 60000.0:.3g}", "Units": "L/min"},
        ]
    return pd.DataFrame(rows, columns=TABLE_COLUMNS)


def assessment_tables(hydro: dict, n_rpm: float, t_rxn: float, *, solids_on: bool,
                      gas_on: bool, fed_on: bool,
                      njs_split: tuple[float, float] | None = None) -> dict:
    """{hydro, damkohler, solids, heat, mass_transfer} DataFrames plus the
    Markdown ``assessment`` line, from an ``evaluate_point`` result.
    ``njs_split`` = (Zwietering, GMB) N_js in RPM."""
    kla_sl = hydro.get("kLa_SL (1/s)", 0.0)
    if solids_on:
        n_js_rpm = hydro.get("N_js (RPM)", 0.0)
        n_zw, n_gmb = njs_split or (0.0, 0.0)
        governs = "GMB" if n_gmb > n_zw else "Zwietering"
        v_t = hydro.get("v_t (m/s)", 0.0)
        solids = pd.DataFrame([
            {"Parameter": "N_js (Zwietering)", "Value": f"{n_zw:.1f}", "Units": "RPM"},
            {"Parameter": "N_js (GMB)", "Value": f"{n_gmb:.1f}", "Units": "RPM"},
            {"Parameter": f"N_js (design, {governs})", "Value": f"{n_js_rpm:.1f}", "Units": "RPM"},
            {"Parameter": "Operating speed N", "Value": f"{n_rpm:.1f}", "Units": "RPM"},
            {"Parameter": "N / N_js", "Value": f"{(n_rpm / n_js_rpm) if n_js_rpm > 0 else 0:.2f}", "Units": "–"},
            {"Parameter": "N/N_js criterion",
             "Value": particle_suspension_criterion(n_rpm / 60.0, n_js_rpm / 60.0), "Units": "–"},
            {"Parameter": "Settling velocity v_t", "Value": f"{v_t * 1000:.3g}", "Units": "mm/s"},
            {"Parameter": "Settling class", "Value": settling_class(v_t)[1], "Units": "–"},
            {"Parameter": "Suspension state",
             "Value": suspension_state(n_rpm / 60.0, n_js_rpm / 60.0, v_t), "Units": "–"},
            {"Parameter": "Solid-liquid k_SL", "Value": f"{hydro.get('k_SL (m/s)', 0.0):.3g}", "Units": "m/s"},
            {"Parameter": "Solid-liquid kLa_SL", "Value": f"{kla_sl:.3g}", "Units": "1/s"},
        ])
    else:
        solids = pd.DataFrame(columns=TABLE_COLUMNS)

    reaction_on = "Da_macro" in hydro
    paths = []
    if gas_on and reaction_on:
        if "kLa_drawdown (1/s)" in hydro:
            paths.append(("Gas-liquid (free surface, Lamont–Scott)", hydro["kLa_surface (1/s)"]))
            if hydro["kLa_drawdown (1/s)"] > 0:
                paths.append(("Gas-liquid (headspace drawdown, Dynochem)",
                              hydro["kLa_drawdown (1/s)"]))
        else:
            paths.append(("Gas-liquid (sparged, van 't Riet)", hydro["kLa (1/s)"]))
    if solids_on and reaction_on:
        paths.append(("Solid-liquid", kla_sl))
    mass_transfer = pd.DataFrame(rules.mass_transfer_screen(paths, t_rxn), columns=MT_COLUMNS)
    gas = drawdown_table(hydro, n_rpm) if gas_on else pd.DataFrame(columns=TABLE_COLUMNS)

    hydro_df = pd.DataFrame(
        [{"Parameter": name, "Value": f"{hydro[key]:,.4g}", "Units": unit}
         for key, name, unit in HYDRO_ROWS])

    regime = rules.regime_label
    da_meso = hydro.get("Da_meso", 0.0)
    gl_type = f"Gas–liquid mass transfer — {hydro.get('Da_GL basis', 'free surface (Lamont–Scott)')}"
    dam_rows = []
    if reaction_on:
        dam_rows.append({"Type": "Macromixing (bulk blending)", "Damköhler": "Da_macro", "Value": f"{hydro['Da_macro']:.3g}", "Regime": regime(hydro["Da_macro"])})
        if fed_on:
            dam_rows.append({"Type": "Mesomixing (feed dispersion)", "Damköhler": "Da_meso", "Value": f"{da_meso:.3g}", "Regime": regime(da_meso)})
        dam_rows.append({"Type": "Micromixing (engulfment)", "Damköhler": "Da_micro", "Value": f"{hydro['Da_micro']:.3g}", "Regime": regime(hydro["Da_micro"])})
        dam_rows.append({"Type": gl_type, "Damköhler": "Da_GL", "Value": f"{hydro['Da_GL']:.3g}", "Regime": regime(hydro["Da_GL"])})
        if solids_on:
            dam_rows.append({"Type": "Solid–liquid mass transfer", "Damköhler": "Da_SL", "Value": f"{hydro['Da_SL']:.3g}", "Regime": regime(hydro["Da_SL"])})

    if "Q_gen (W)" in hydro:
        q_gen = hydro["Q_gen (W)"]
        rows = [{"Parameter": "Heat generation Q_gen", "Value": f"{q_gen:,.1f}", "Units": "W"}]
        q_load = q_gen
        if "Q_feed (W)" in hydro:
            q_load = hydro["Q_load (W)"]
            rows += [
                {"Parameter": "Feed sensible heat Q_feed", "Value": f"{hydro['Q_feed (W)']:,.1f}",
                 "Units": "W"},
                {"Parameter": "Net heat load Q_gen + Q_feed", "Value": f"{q_load:,.1f}", "Units": "W"},
            ]
        if "Coolant (HTF)" in hydro:
            rows += [
                {"Parameter": "Coolant (HTF)",
                 "Value": hydro["Coolant (HTF)"] + (f" ⚠️ {hydro['HTF note']}" if hydro.get("HTF note") else ""),
                 "Units": "–"},
                {"Parameter": "Jacket-side h_o", "Value": f"{hydro['h_o jacket (W/m²·K)']:,.0f}",
                 "Units": "W/m²·K"}]
        if "Jacket data missing" in hydro:
            # No U without the wall (and lining) data: nothing is assumed in its place.
            rows.append({"Parameter": "Balance",
                         "Value": f"⚠️ Not assessed - U needs the {hydro['Jacket data missing']}",
                         "Units": "–"})
        else:
            q_cool = hydro["Q_cool (W)"]
            balance = (heat_balance_assessment(q_load, q_cool)
                       if q_load > 0 or "Q_feed (W)" not in hydro
                       else "Net cooling by the feed - no heat to remove")
            rows += [
                {"Parameter": "Overall U", "Value": f"{hydro['U (W/m²·K)']:,.1f}", "Units": "W/m²·K"},
                {"Parameter": "Jacket area A", "Value": f"{hydro['A_ht (m²)']:,.4g}", "Units": "m²"},
                {"Parameter": "Overall UA", "Value": f"{hydro['UA (W/K)']:,.4g}", "Units": "W/K"},
                {"Parameter": "Specific sUA (UA / working volume)",
                 "Value": f"{hydro['sUA (W/K·m³)']:,.4g}", "Units": "W/K·m³"},
                {"Parameter": "Cooling capacity Q_cool", "Value": f"{q_cool:,.1f}", "Units": "W"},
                {"Parameter": "Balance", "Value": balance, "Units": "–"},
            ]
        heat = pd.DataFrame(rows)
    else:
        heat = pd.DataFrame(columns=TABLE_COLUMNS)

    return {"hydro": hydro_df,
            "damkohler": pd.DataFrame(dam_rows, columns=["Type", "Damköhler", "Value", "Regime"]),
            "solids": solids, "heat": heat, "mass_transfer": mass_transfer, "gas": gas,
            "assessment": (f"**Assessment:** {hydro['Assessment']}" if reaction_on else
                           "**Assessment:** No reaction selected - Damköhler screening does "
                           "not apply (hydrodynamic assessment).")}
