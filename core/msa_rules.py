"""Reaction Mixing Sensitivity Assessment (protocol v0.16): Stage 0-5 rules and gates.

Pure functions over plain values (the request sections as dicts); vessels, fluids and
particles are resolved by :mod:`core.msa_services`. Section / table numbers refer to
``docs/Mixing_Sensitivity_Protocol_v0.16.docx``.
"""
from __future__ import annotations

import math

from core import bourne_plan as plan
from core import msa_catalog as cat
from core.msa_catalog import NA, NO, UNKNOWN, YES
from utils.calculations import (
    blend_time_turbulent, characteristic_reaction_time, feed_plume_scale, kla_surface,
    kla_vant_riet, mesomixing_time_disintegration, mesomixing_time_dispersion,
    micromixing_time_engulfment, reynolds_number, solid_liquid_mass_transfer, tip_speed,
    turbulent_diffusivity,
)
from utils.calculations.liquid_liquid import (
    droplet_settling_velocity, minimum_dispersion_speed, sauter_drop_diameter, weber_number,
)

DA_LOW, DA_HIGH = 0.1, 10.0          # Table 8-2
CFD_MARGIN = 3.0                     # Section 11.2: within ~3x of a threshold
RE_TURBULENT = 6400.0                # Grenville blend-time correlation (Section 8.4)
TF_THETA_MIN = 10.0                  # t_f >= ~10 theta95 (Section 8.4)
SIGMA_FACTOR = 3.0                   # meaningful change >= 3 s (Section 6.2)
PM_SPAN_TARGET = 100.0               # 0.1x to 10x the centre P/m (Section 7.2)
PM_SPAN_FULL = 90.0                  # counted as the full ~100x span
T_RATIO_MEANINGFUL = 3.0             # a perturbation that changes a transport time ~3x
MATCH_TOLERANCE = 0.9                # confirmation run at >= 90 % of the plant ratio
QUALITATIVE_TR_S = 1.0               # "treat as fast (t_R <~ 1 s)" (Table 6-3)
LOCATIONS = {"surface": "Surface", "bulk": "Subsurface (bulk)", "impeller": "Impeller zone"}
OPPOSITE = {"surface": "impeller", "impeller": "surface", "bulk": "surface"}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _pos(x) -> bool:
    return x is not None and isinstance(x, (int, float)) and math.isfinite(x) and x > 0


def _num(x) -> bool:
    return x is not None and isinstance(x, (int, float)) and math.isfinite(x)


def g(x, sig: int = 3) -> str:
    """Number with ``sig`` significant figures ('—' when missing)."""
    if not _num(x):
        return "—"
    if x == 0:
        return "0"
    v = float(f"{x:.{sig}g}")
    if 1e-4 <= abs(v) < 1e6:
        text = f"{v:.10f}".rstrip("0").rstrip(".")
        return text
    mant, exp = f"{v:.{sig}g}".split("e")
    return f"{mant}×10^{int(exp)}"


def check(text: str, ok: bool | None, note: str = "", na: bool = False) -> dict:
    """Checklist line: pass / fail, 'pending' for ``ok`` None, 'na' when not applicable."""
    status = "na" if na else "pending" if ok is None else "pass" if ok else "fail"
    return {"text": text, "status": status, "note": note}


def gate(n: int, status: str, kind: str, headline: str, detail: str = "",
         checklist: list[dict] | None = None, actions: list[str] | None = None) -> dict:
    """Gate result. ``status``: incomplete | review | pending | fail | proceed | exit | na."""
    return {"gate": n, "status": status, "kind": kind, "headline": headline, "detail": detail,
            "checklist": checklist or [], "actions": actions or []}


def checks_done(checks: list[dict]) -> bool:
    return all(c["status"] in ("pass", "na") for c in checks)


def da_band(da: float | None) -> tuple[str, str]:
    """(kind, classification) of a Damköhler number (Table 8-2)."""
    if not _num(da):
        return "unknown", "Not calculated"
    if da < DA_LOW:
        return "ok", "Not limited by this mechanism"
    if da <= DA_HIGH:
        return "warning", "Transitional / sensitive"
    return "critical", "Transport-controlled"


def near_threshold(da: float | None) -> bool:
    """Within ~3x of the 0.1 or 10 threshold, where correlation error could change the class."""
    return _num(da) and (DA_LOW / CFD_MARGIN <= da <= DA_LOW * CFD_MARGIN
                         or DA_HIGH / CFD_MARGIN <= da <= DA_HIGH * CFD_MARGIN)


def standard_geometry(V_L: float, d_over_t: float = 1.0 / 3.0) -> tuple[float, float]:
    """(T, D) of a vessel of volume ``V_L`` with H = T (provisional plant geometry)."""
    T = (4.0 * V_L / 1000.0 / math.pi) ** (1.0 / 3.0)
    return T, d_over_t * T


def provisional_blend_time(V_L: float, pm_W_kg: float = plan.DEFAULT_CENTER_PM,
                           d_over_t: float = 1.0 / 3.0) -> float:
    """θ95 (s) from the Section 8.4 correlation for the expected vessel size (H = T): at
    constant geometry θ95 ∝ T^(2/3) / ε̄^(1/3), independent of the power number."""
    if not (_pos(V_L) and _pos(pm_W_kg) and _pos(d_over_t)):
        return 0.0
    T, _D = standard_geometry(V_L, d_over_t)
    return (5.2 * (4.0 / math.pi) ** (1.0 / 3.0) * d_over_t ** (-1.0 / 3.0)
            * T ** (2.0 / 3.0) / pm_W_kg ** (1.0 / 3.0))


# ---------------------------------------------------------------------------
# Stage 0 - Triage (Section 5)
# ---------------------------------------------------------------------------
def shown_blocks(phases: list[str]) -> set[str]:
    """Conditional blocks opened by the phase selection (block C)."""
    p = set(phases or [])
    shown = set()
    if p & {"solid_liquid", "gas_liquid_solid", UNKNOWN}:
        shown.add("H")
    if p & {"liquid_liquid", UNKNOWN}:
        shown.add("I")
    if p & {"gas_liquid", "gas_liquid_solid", UNKNOWN}:
        shown.add("J")
    return shown


def is_fed(t: dict) -> bool:
    return t.get("addition_mode") in cat.FED_MODES


def needs_pressure_range(t: dict) -> bool:
    return bool(set(t.get("phases") or []) & {"gas_liquid", "gas_liquid_solid", UNKNOWN})


def _range_set(r: dict | None) -> bool:
    return bool(r) and _num(r.get("min")) and _num(r.get("max")) and r["max"] >= r["min"]


def triage(t: dict, step_id: str = "") -> dict:
    """Stage 0: shown blocks, mechanism tags (Table 5-2) and the Gate 0 result (Table 5-3)."""
    answers = t.get("answers") or {}
    blocks_hidden = {"H", "I", "J"} - shown_blocks(t.get("phases"))
    changes = t.get("vessel_changes") or []

    def shown(q: cat.Question) -> bool:
        if q.block in blocks_hidden:
            return False
        return q.code != "change_affects_response" or bool(changes)

    def ans(code: str) -> str | None:
        q = cat.QUESTION[code]
        return (answers.get(code) or {}).get("answer") if shown(q) else NA

    def block_open(block: str) -> list[cat.Question]:
        return [q for q in cat.QUESTIONS if q.block == block and shown(q)
                and ans(q.code) in (YES, UNKNOWN)]

    def cite(q: cat.Question) -> str:
        detail = ((answers.get(q.code) or {}).get("detail") or "").strip()
        text = f"{q.block}: {q.text} = {cat.ANSWER_LABEL.get(ans(q.code), '?')}"
        return f"{text} ({detail})" if detail else text

    fed = is_fed(t)
    rate = t.get("rate_class")
    fast = rate in cat.FAST_RATES
    feed_point = t.get("feed_point")
    e_open, g_open = block_open("E"), block_open("G")
    h_open, i_open, j_open = block_open("H"), block_open("I"), block_open("J")
    rate_label = cat.label_of(cat.RATE_CLASSES, rate or "")

    # --- Rule 1: required fields ----------------------------------------------------
    missing: list[str] = []
    if not step_id.strip():
        missing.append("A: step")
    for key, label in (("operation_type", "A: operation type"),
                       ("dev_phase", "A: development phase"),
                       ("primary_response", "B: primary response"),
                       ("response_name", "B: response name"), ("method", "B: analytical method")):
        if not str(t.get(key) or "").strip():
            missing.append(label)
    for key, label in (("scale_current_L", "A: current scale"), ("scale_target_L", "A: target scale"),
                       ("meaningful_change", "B: meaningful-change threshold")):
        if not _pos(t.get(key)):
            missing.append(label)
    if not t.get("phases"):
        missing.append("C: phases present")
    if not t.get("addition_mode"):
        missing.append("D: addition mode")
    if fed and not feed_point:
        missing.append("D: feed position")
    if not rate:
        missing.append("F: rate class")
    for q in cat.QUESTIONS:
        if shown(q) and ans(q.code) is None:
            missing.append(f"{q.block}: {q.text}")
    missing.sort(key=lambda m: m[0])          # by block, keeping the order within a block

    # --- Mechanism tags (Tables 5-1, 5-2) --------------------------------------------
    tags: dict[str, list[str]] = {}

    def tag(name: str, trigger: str) -> None:
        tags.setdefault(name, [])
        if trigger not in tags[name]:
            tags[name].append(trigger)

    for q in e_open:
        tag(cat.MICRO, cite(q) + (f"; F: rate class = {rate_label}" if fast else ""))
        if fed:
            tag(cat.MESO, cite(q) + "; D: reagent is fed")
    for q in g_open:
        tag(cat.MICRO, cite(q))
        if fed:
            tag(cat.MESO, cite(q) + "; D: reagent is fed")
    if fed and fast and feed_point in ("surface", UNKNOWN):
        tag(cat.MICRO, f"D: feed position = {cat.label_of(cat.FEED_POINTS, feed_point)} for a "
                       f"fast step (F: {rate_label})")
    if fed and fast:
        tag(cat.MESO, f"D: reagent is fed into a fast step (F: {rate_label})")
    if t.get("addition_mode") == "dump":
        tag(cat.MACRO, "D: rapid / dump addition")
    theta_likely = provisional_blend_time(t.get("scale_target_L") or 0.0)
    tf_min = t.get("feed_time_min")
    if fed and _pos(tf_min) and theta_likely > 0 and tf_min * 60.0 < TF_THETA_MIN * theta_likely:
        tag(cat.MACRO, f"D: feed time {g(tf_min)} min is short relative to the likely blend time "
                       f"at the target scale (θ95 ≈ {g(theta_likely, 2)} s; t_f < 10·θ95)")
    if t.get("addition_mode") == "batch" and (e_open or g_open) and rate != "hours":
        tag(cat.MACRO, "D: all-in (batch) mixing of reagents with competing chemistry or local "
                       "concentration effects")
    dead = [n for n in (t.get("nonstandard_geometry") or []) if n in cat.DEAD_ZONE_GEOMETRY]
    if dead and (e_open or g_open or fast):
        tag(cat.MACRO, f"K: dead zones / compartments possible ({', '.join(dead)})")
    gls_selected = "gas_liquid_solid" in (t.get("phases") or [])
    if gls_selected or (h_open and j_open):
        for q in h_open + j_open:
            tag(cat.GLS, cite(q))
        if gls_selected:
            tag(cat.GLS, "C: gas–liquid–solid selected")
    else:
        for q in h_open:
            tag(cat.SL, cite(q))
        for q in j_open:
            tag(cat.GL, cite(q))
    for q in i_open:
        tag(cat.LL, cite(q))
    if t.get("nonstandard_geometry"):
        tag(cat.GEOMETRY, "K: non-standard target geometry ("
                          + ", ".join(t["nonstandard_geometry"]) + ")")
    if t.get("fixed_feed_nozzle"):
        tag(cat.GEOMETRY, "K: fixed plant feed nozzle")

    # --- Notes, information gaps ----------------------------------------------------
    notes: list[str] = []
    if fed and feed_point in ("surface", UNKNOWN):
        notes.append("Surface or unknown feed position is an open risk: local ε at the surface "
                     "can be ~10× lower than at the impeller.")
    if "J" not in blocks_hidden and t.get("supply_mode") == "headspace":
        notes.append("Headspace-only gas supply: surface area per volume falls with scale. "
                     "Review at scale-up.")
    if fed and _pos(t.get("feed_pipe_id_mm")) and _pos(tf_min) and tf_min >= 120 \
            and t["feed_pipe_id_mm"] >= 10:
        notes.append("Slow feed through a wide pipe: check for back-mixing into the feed pipe "
                     "(Stage 3).")
    if fast:
        notes.append("Rates of fast reactions measured in a stirred flask may reflect mixing, "
                     "not chemistry.")

    gaps: list[dict] = []
    for q in cat.QUESTIONS:
        if shown(q) and ans(q.code) == UNKNOWN:
            gaps.append({"code": q.code, "block": q.block, "kind": "unknown",
                         "text": f"Unknown: {q.text}"})
    if rate == UNKNOWN:
        gaps.append({"code": "rate_class", "block": "F", "kind": "unknown",
                     "text": "Unknown: reaction rate"})
    if fed and feed_point == UNKNOWN:
        gaps.append({"code": "feed_point", "block": "D", "kind": "unknown",
                     "text": "Unknown: feed position"})
    if fed and not _pos(tf_min):
        gaps.append({"code": "feed_time_min", "block": "D", "kind": "unknown",
                     "text": "Not recorded: addition time"})
    if UNKNOWN in (t.get("phases") or []):
        gaps.append({"code": "phases", "block": "C", "kind": "unknown",
                     "text": "Unknown: phases present"})

    # --- Rule 2: safety / SME review -------------------------------------------------
    ranges_missing = [label for key, label, needed in (
        ("safe_N_rpm", "stirrer speed N", True),
        ("safe_feed_time_min", "feed time", fed),
        ("safe_T_C", "temperature", True),
        ("safe_P_bar", "pressure", needs_pressure_range(t))) if needed and not _range_set(t.get(key))]
    safety_open = [q for q in cat.QUESTIONS if q.block == "M" and ans(q.code) in (YES, UNKNOWN)]
    signed_off = bool(t.get("safety_signed_off")) and bool(str(t.get("safety_reviewer") or "").strip())
    safety_reasons = []
    if ranges_missing:
        safety_reasons.append("safe ranges not recorded for " + ", ".join(ranges_missing))
        gaps.append({"code": "safe_ranges", "block": "M", "kind": "safety",
                     "text": "Safe ranges not recorded: " + ", ".join(ranges_missing)})
    if safety_open and not signed_off:
        safety_reasons += [cite(q) for q in safety_open]
    for q in safety_open:
        if not any(gp["code"] == q.code for gp in gaps):
            gaps.append({"code": q.code, "block": "M", "kind": "safety",
                         "text": f"Safety constraint: {q.text}"})

    # --- Rule 3: potentially mixing-sensitive -----------------------------------------
    triggers = [cite(q) for q in e_open]
    if fast and any(ans(q.code) != NO for q in cat.QUESTIONS if q.block in ("E", "G") and shown(q)):
        triggers.append(f"F: rate class = {rate_label}")
    triggers += [cite(q) for q in g_open + h_open + i_open + j_open]
    triggers += [cite(q) for q in cat.QUESTIONS if q.block == "L" and ans(q.code) == YES]
    if ans("change_affects_response") in (YES, UNKNOWN) and tags:
        triggers.append(cite(cat.QUESTION["change_affects_response"]))

    # --- Rule 4: low triage risk -----------------------------------------------------
    unsupported: list[str] = []
    for q in cat.QUESTIONS:
        if q.block not in cat.CLOSURE_BLOCKS or not shown(q):
            continue
        a = answers.get(q.code) or {}
        if a.get("answer") not in (NO, NA):
            unsupported.append(f"{q.block}: {q.text} is not No / N/A")
        elif a.get("answer") == NO:
            if a.get("confidence") not in ("medium", "high"):
                unsupported.append(f"{q.block}: {q.text} - “No” needs Medium or High confidence")
            if not (str(a.get("rationale") or "").strip() or str(a.get("evidence") or "").strip()):
                unsupported.append(f"{q.block}: {q.text} - “No” needs a rationale or evidence "
                                   "reference")
                gaps.append({"code": q.code, "block": q.block, "kind": "evidence",
                             "text": f"“No” without rationale or evidence: {q.text}"})
    if ans("change_affects_response") in (YES, UNKNOWN):
        unsupported.append("K: an equipment or scale change could affect the response")

    tag_labels = ", ".join(cat.TAGS[name][0] for name in tags) or "none"
    if missing:
        outcome, rule = "incomplete", 1
    elif triggers:
        outcome, rule = "potentially_sensitive", 3
    elif unsupported:
        outcome, rule = "potentially_sensitive", 0
    else:
        outcome, rule = "low_risk", 4

    chemist_ok = bool(t.get("chemist_approved"))
    reviewer_ok = bool(t.get("reviewer_approved"))
    if outcome == "incomplete":
        result = gate(0, "incomplete", "unknown", "Incomplete",
                      "Complete the missing fields.",
                      actions=[f"Complete - {m}" for m in missing])
    elif outcome == "potentially_sensitive":
        why = ("; ".join(triggers) if triggers else
               "A low-risk exit is not supported: "
               + "; ".join(unsupported))
        result = gate(0, "proceed", "warning", "Potentially mixing-sensitive → Stage 1",
                      f"{why}. Suspected mechanisms: {tag_labels}.",
                      actions=["Continue to Stage 1 with the tags and recommendations below."]
                      + ([] if chemist_ok else ["Approve the Stage 0 record."]))
    else:
        approved = chemist_ok and reviewer_ok
        result = gate(
            0, "exit" if approved else "pending", "ok" if approved else "caution",
            "Low triage risk → standard scale-up",
            "Every closure question is No or N/A, with Medium or High confidence and a "
            "rationale or evidence. No plausible mixing-dependent pathway was found.",
            actions=([] if approved else ["A low-risk exit needs approval and a second-person "
                                          "review."])
            + ["Re-assess if the process, equipment, scale or primary response changes."])
    underlying = None
    if outcome != "incomplete" and safety_reasons:
        underlying = result
        rule_evaluated = rule
        result = gate(0, "review", "warning", "Safety review required",
                      "Needs process-safety review: " + "; ".join(safety_reasons)
                      + f". Otherwise the result would be “{underlying['headline']}”.",
                      actions=(["Record the safe ranges for " + ", ".join(ranges_missing) + "."]
                               if ranges_missing else [])
                      + (["Name the safety reviewer and sign off the review."]
                         if safety_open and not signed_off else []))
        rule = 2
    else:
        rule_evaluated = rule

    requests = _stage1_requests(tags, fast, e_open + g_open, gaps, answers)
    suggestions = _stage2_suggestions(tags, [q for q in cat.QUESTIONS if q.block == "L"
                                             and ans(q.code) == YES], answers)
    return {
        "outcome": outcome, "rule": rule, "rule_evaluated": rule_evaluated, "gate": result,
        "underlying": underlying, "missing": missing,
        "shown_blocks": sorted(b.code for b in cat.BLOCKS if b.code not in blocks_hidden),
        "hidden_blocks": sorted(blocks_hidden),
        "tags": [{"tag": name, "label": cat.TAGS[name][0], "triggers": trig,
                  "used_for": cat.TAGS[name][1]} for name, trig in tags.items()],
        "tag_codes": list(tags), "notes": notes, "gaps": gaps, "fed": fed, "fast": fast,
        "stage1_requests": requests, "stage2_suggestions": suggestions,
        "low_risk_exit": outcome == "low_risk" and result["status"] == "exit",
        "low_risk": outcome == "low_risk",
        "safety_review": bool(safety_reasons) and outcome != "incomplete",
    }


def _stage1_requests(tags: dict, fast: bool, open_qs: list, gaps: list[dict], answers: dict) -> list[str]:
    out = []
    if fast and (cat.MICRO in tags or cat.MESO in tags):
        out.append("Kinetics: get t_R or bounds (rate constant, half-life, profile or "
                   "calorimetry).")
    for q in open_qs:
        detail = ((answers.get(q.code) or {}).get("detail") or "").strip()
        out.append(f"Confirm the pathway behind “{q.text}”"
                   + (f" ({detail})" if detail else "") + ".")
    if cat.SL in tags:
        out.append("Solid–liquid: N_js and particle data (size, density, loading).")
    if cat.LL in tags:
        out.append("Liquid–liquid: phase ratio, continuity and solubility / partition data.")
    if cat.GL in tags:
        out.append("Gas–liquid: pressure, gas supply mode and uptake data.")
    if cat.GLS in tags:
        out.append("Gas–liquid–solid: N_jsg, k_La measured in the slurry and catalyst data.")
    out += [f"Close the gap: {gp['text']}" for gp in gaps if gp["kind"] == "unknown"]
    return out


def _stage2_suggestions(tags: dict, prior: list, answers: dict) -> list[str]:
    out = []
    for q in prior:
        detail = ((answers.get(q.code) or {}).get("detail") or "").strip()
        out.append("Priority: the variable already seen to change the response"
                   + (f": {detail}." if detail else "."))
    if cat.MICRO in tags:
        out.append("Stirring-speed runs (0.1× and 10× the centre P/m) and a feed-position run.")
    if cat.MESO in tags:
        out.append("Feed-time runs (1/3× and 3× the centre feed time).")
    if cat.MACRO in tags:
        out.append("Compare feed time with blend time θ95; run feed-time and feed-position "
                   "tests.")
    for name in cat.INTERPHASE_TAGS:
        if name in tags:
            out.append(f"{cat.PHASE_SCREEN[name]['system']}: "
                       + "; ".join(cat.PHASE_SCREEN[name]["variables"]) + ".")
    return out


# ---------------------------------------------------------------------------
# Stage 1 - Chemistry characterisation (Section 6)
# ---------------------------------------------------------------------------
def baseline_stats(runs: list[float] | None) -> dict:
    """n, mean and run-to-run standard deviation s (n - 1) of the independent baseline runs."""
    values = [float(v) for v in (runs or []) if _num(v)]
    n = len(values)
    if n == 0:
        return {"n": 0, "mean": None, "s": None}
    mean = sum(values) / n
    s = math.sqrt(sum((v - mean) ** 2 for v in values) / (n - 1)) if n >= 2 else None
    return {"n": n, "mean": mean, "s": s}


def reaction_time(c: dict) -> dict:
    """t_R, its bounds and confidence from the information available (Table 6-3).

    ``bound`` is 'exact' or 'upper' (t_R is only known to be below the value, so every Da
    calculated from it is a lower bound); ``t_low`` is the lower bound when one is given.
    """
    source = c.get("tr_source") or "none"
    label = cat.label_of(cat.TR_SOURCES, source)
    out = {"source": source, "source_label": label, "t_R": None, "t_low": None,
           "bound": None, "confidence": "", "basis": ""}
    low = c.get("t_r_low_s") if _pos(c.get("t_r_low_s")) else None
    if source == "rate_constant":
        t, _t90, basis = characteristic_reaction_time(
            c.get("order") or "2", c.get("k") or 0.0, c.get("c_a0_mol_L") or 0.0)
        if t > 0:
            out.update(t_R=t, bound="exact", confidence="High", basis=f"t_R = {basis.split(';')[0]}")
    elif source == "half_life" and _pos(c.get("half_life_s")):
        out.update(t_R=c["half_life_s"] / math.log(2.0), bound="exact", confidence="Medium",
                   basis="t_R = t½ / ln 2")
    elif source == "direct" and _pos(c.get("t_r_s")):
        out.update(t_R=c["t_r_s"], bound="exact", confidence="Medium",
                   basis="t_R from the conversion–time profile")
    elif source == "calorimetry" and _pos(c.get("t_r_s")):
        out.update(t_R=c["t_r_s"], bound="upper", confidence="Low–medium",
                   basis="heat flow follows dosing: upper bound")
    elif source == "qualitative":
        out.update(t_R=c["t_r_s"] if _pos(c.get("t_r_s")) else QUALITATIVE_TR_S, bound="upper",
                   confidence="Low", basis="qualitative only: treated as fast (t_R ≲ 1 s)")
    if out["t_R"] is not None and low is not None and low < out["t_R"]:
        out["t_low"] = low
    return out


def t_r_text(tr: dict) -> str:
    if tr["t_R"] is None:
        return "not known"
    if tr["bound"] == "upper":
        low = f" (lower bound {g(tr['t_low'])} s)" if tr["t_low"] else " (lower bound unknown)"
        return f"< {g(tr['t_R'])} s{low}"
    return f"{g(tr['t_R'])} s" + (f" (down to {g(tr['t_low'])} s)" if tr["t_low"] else "")


def direction_of(t: dict, c: dict) -> str:
    """How poor mixing moves the response: 'increase', 'decrease' or 'either'."""
    if c.get("direction") in ("increase", "decrease", "either"):
        return c["direction"]
    return next((d for code, _l, d in cat.RESPONSE_TYPES if code == t.get("primary_response")),
                "either")


def chemistry(c: dict, t: dict, tri: dict) -> dict:
    """Stage 1: response definition, baseline variability, t_R and the Gate 1 checklist."""
    stats = baseline_stats(c.get("baseline_runs"))
    s = stats["s"]
    three_s = SIGMA_FACTOR * s if s is not None else None
    mc = t.get("meaningful_change") if _pos(t.get("meaningful_change")) else None
    spec, frac = c.get("spec_limit"), c.get("spec_fraction_pct")
    spec_part = spec * frac / 100.0 if _pos(spec) and _pos(frac) else None
    recommended = max([v for v in (three_s, spec_part) if v is not None], default=None)
    detectable = None if mc is None or three_s is None else mc >= three_s * (1 - 1e-9)
    loq = c.get("loq") if _pos(c.get("loq")) else None
    loq_ok = None if loq is None or mc is None else loq <= mc
    tr = reaction_time(c)
    unit = (t.get("unit") or "").strip()
    name = (t.get("response_name") or "").strip()

    defined = [(name, "response name"), ((t.get("method") or "").strip(), "method"),
               (unit, "units"), ((c.get("sampling_point") or "").strip(), "sampling point"),
               ((c.get("quench") or "").strip(), "quench")]
    not_defined = [label for value, label in defined if not value]
    held = list(c.get("held_constant") or []) + (
        [c["held_constant_other"].strip()] if (c.get("held_constant_other") or "").strip() else [])
    ranges_ok = (_range_set(t.get("safe_N_rpm")) and _range_set(t.get("safe_T_C"))
                 and (not tri["fed"] or _range_set(t.get("safe_feed_time_min"))))

    detect_note = ""
    if detectable is False:
        detect_note = (f"Meaningful change {g(mc)} {unit} is below 3s = {g(three_s)} {unit}: the "
                       "method cannot separate it from noise.")
    elif loq_ok is False:
        detect_note = f"LOQ {g(loq)} {unit} is above the meaningful change {g(mc)} {unit}."
    checklist = [
        check("Response defined: name, method, units, sampling point, quench.",
              not not_defined, "Missing: " + ", ".join(not_defined) if not_defined else ""),
        check("Baseline variability s known from ≥ 2 independent runs (3 preferred).", stats["n"] >= 2,
              f"n = {stats['n']}"),
        check("Meaningful change set before screening and detectable (≥ 3s).",
              None if detectable is None else bool(detectable and loq_ok is not False), detect_note),
        check("t_R known or bounded.", tr["t_R"] is not None,
              f"t_R {t_r_text(tr)}; confidence {tr['confidence'].lower()}" if tr["t_R"] is not None
              else "Get rate data, or run a scouting screen in parallel."),
        check("Conditions held constant and safe ranges recorded and agreed.",
              bool(held) and ranges_ok and bool(c.get("safe_ranges_agreed")),
              "" if held and ranges_ok and c.get("safe_ranges_agreed") else
              "Record the conditions held constant and the safe ranges (Stage 0, block M), and "
              "confirm they are agreed."),
    ]
    passed = checks_done(checklist)
    scouting = bool(c.get("scouting_screen"))
    only_kinetics = (not passed and scouting and tr["t_R"] is None
                     and all(ch["status"] in ("pass", "na") for i, ch in enumerate(checklist) if i != 3))
    actions = []
    if not passed:
        if checklist[0]["status"] != "pass" or checklist[1]["status"] != "pass" \
                or checklist[2]["status"] != "pass":
            actions.append("Complete the response definition, or improve the method until the "
                           "meaningful change is detectable.")
        if tr["t_R"] is None:
            actions.append("Get rate data, or run a safe scouting screen while collecting "
                           "time-resolved data.")
    if passed:
        g1 = gate(1, "proceed", "ok", "Gate 1 passed",
                  "Response defined and detectable; t_R known or bounded.", checklist)
    elif only_kinetics:
        g1 = gate(1, "proceed", "caution", "Scouting screen in parallel",
                  "No kinetic data yet: screen in parallel while collecting rate data. Negative "
                  "results alone cannot show the step is insensitive.", checklist, actions)
    else:
        g1 = gate(1, "pending", "unknown", "Gate 1 open", "Complete the checklist.", checklist,
                  actions)

    pathway = (c.get("pathway") or "").strip() or "the named pathway"
    tag_text = ", ".join(tg["label"].lower() for tg in tri["tags"]) or "the suspected mechanism"
    hypothesis = (f"If mixing is poor, {name or 'the defined response'} will change by at least "
                  f"{g(mc)} {unit}".rstrip() + f", through {pathway} ({tag_text}).") if mc else ""
    definition = ""
    if name and stats["mean"] is not None:
        sd = f" ± {g(s, 2)}" if s is not None else ""
        definition = (
            f"{name}, {(t.get('method') or 'method not recorded').strip()}"
            + (f" (LOQ {g(loq)} {unit})" if loq else "")
            + (f", sampled {c['sampling_point'].strip()}" if (c.get("sampling_point") or "").strip() else "")
            + (f", quench: {c['quench'].strip()}" if (c.get("quench") or "").strip() else "")
            + f". Baseline {g(stats['mean'])}{sd} {unit} (n = {stats['n']} independent runs)."
            + (f" Meaningful change ≥ {g(mc)} {unit}." if mc else ""))
    step = next((s_ for s_ in cat.STEP_TYPES if s_[0] == c.get("step_type")), None)
    dosing = ""
    tf_min = t.get("feed_time_min")
    if tri["fed"] and tr["t_R"] is not None and _pos(tf_min):
        if tr["t_R"] * 10.0 <= tf_min * 60.0:
            dosing = (f"Dosing-controlled: t_R {t_r_text(tr)} is short against the feed time "
                      f"({g(tf_min)} min).")
        else:
            dosing = (f"Not dosing-controlled: t_R {t_r_text(tr)} is not short against the feed "
                      f"time ({g(tf_min)} min), so reagent accumulates.")
    return {
        "dosing_note": dosing,
        "baseline": stats, "three_s": three_s, "spec_part": spec_part, "recommended_change": recommended,
        "meaningful_change": mc, "detectable": detectable, "loq_ok": loq_ok, "t_R": tr,
        "t_R_text": t_r_text(tr), "direction": direction_of(t, c), "held_constant": held,
        "hypothesis": hypothesis, "definition": definition, "scouting": scouting and tr["t_R"] is None,
        "typical_response": step[2] if step else "", "typical_measurement": step[3] if step else "",
        "gate": g1,
    }


# ---------------------------------------------------------------------------
# Operating conditions (shared by Stages 2-5)
# ---------------------------------------------------------------------------
def condition(sys: plan.BourneSystem, n_rps: float, *, label: str, location: str, phi: float,
              u_ratio: float, fed: bool = True, q_b: float = 0.0, t_f_s: float = 0.0,
              d_pipe: float = 0.0, meso_A: float = 1.2, L_ratio: float = 0.1,
              u: float | None = None, theta95: float | None = None, scale: str = "lab") -> dict:
    """Mixing time scales at one operating condition of a vessel (Section 8).

    ``phi`` = ε_loc/ε̄ at the feed point, ``u_ratio`` = local velocity / tip speed there;
    ``u`` and ``theta95`` override the estimates (CFD or measurement).
    """
    pm = plan.specific_power(sys, n_rps)
    tip = tip_speed(n_rps, sys.D_imp)
    theta = theta95 if _pos(theta95) else blend_time_turbulent(sys.Np, n_rps, sys.D_imp,
                                                             sys.D_tank, sys.H_liquid)
    eps_loc = phi * pm
    u_loc = u if _pos(u) else u_ratio * tip
    out = {
        "label": label, "scale": scale, "N_rpm": n_rps * 60.0, "V_L": sys.V_L, "pm": pm,
        "nu": sys.nu, "D_imp": sys.D_imp,
        "P_V_W_m3": pm * sys.rho, "Re": reynolds_number(n_rps, sys.D_imp, sys.rho, sys.mu),
        "tip_speed": tip, "theta95": theta, "location": location, "phi": phi, "eps_loc": eps_loc,
        "t_E": micromixing_time_engulfment(eps_loc, sys.nu) if fed else
               micromixing_time_engulfment(pm, sys.nu),
        "u": u_loc, "fed": fed, "t_f": t_f_s if fed else None, "q_b": q_b if fed else None,
        "Lambda_c": None, "t_S": None, "D_t": None, "t_D": None, "v_feed": None,
        "back_mixing": None, "tf_over_theta": None,
    }
    if fed and _pos(t_f_s) and theta > 0 and math.isfinite(theta):
        out["tf_over_theta"] = t_f_s / theta
    if fed and _pos(q_b) and u_loc > 0 and eps_loc > 0:
        d_t = turbulent_diffusivity(eps_loc, L_ratio * sys.D_imp)
        out.update(Lambda_c=feed_plume_scale(q_b, u_loc),
                   t_S=mesomixing_time_disintegration(q_b, u_loc, eps_loc, meso_A),
                   D_t=d_t, t_D=mesomixing_time_dispersion(q_b, u_loc, d_t))
        if _pos(d_pipe):
            out["v_feed"] = q_b / (math.pi * d_pipe**2 / 4.0)
            out["back_mixing"] = out["v_feed"] < u_loc
    return out


def critical_feed_time(cond: dict, feed_volume_m3: float, meso_A: float = 1.2,
                       L_ratio: float = 0.1) -> float | None:
    """Feed time (s) above which mesomixing is no slower than micromixing at the feed point of
    a condition: the feed rate at which t_S and t_D have fallen to t_E (Section 8.3)."""
    t_e, u, eps = cond["t_E"], cond["u"], cond["eps_loc"]
    if not (_pos(feed_volume_m3) and _pos(t_e) and _pos(u) and _pos(eps)):
        return None
    q_s = math.pi * u * eps * (t_e / meso_A) ** 3
    q_d = t_e * u * turbulent_diffusivity(eps, L_ratio * cond["D_imp"])
    q = min(q for q in (q_s, q_d) if q > 0) if q_s > 0 or q_d > 0 else 0.0
    return feed_volume_m3 / q if q > 0 else None


def n_for_window(sys: plan.BourneSystem, pm: float, lo: float, hi: float) -> tuple[float, str]:
    """(speed in RPM for a P/m, clamp side '' | 'low' | 'high') within the window [lo, hi] RPM."""
    n = plan.n_for_pm(pm, sys.V_m3, sys.Np_power, sys.D_imp) * 60.0
    if hi > 0 and n > hi:
        return hi, "high"
    if lo > 0 and n < lo:
        return lo, "low"
    return n, ""


# ---------------------------------------------------------------------------
# Stage 2 - Screening experiments (Section 7)
# ---------------------------------------------------------------------------
def speed_window(sys: plan.BourneSystem, sc: dict, safe_n: dict | None) -> dict:
    """Allowed speed window (RPM) of the screen: vessel range, recorded safe range and the
    physical limits (N_js, N_jd, flooding below; surface aeration / vortexing above)."""
    lows = [(sys.n_min, "the vessel minimum")]
    highs = [(sys.n_max, "the vessel maximum")]
    if _range_set(safe_n):
        lows.append((safe_n["min"], "the safe range"))
        highs.append((safe_n["max"], "the safe range"))
    if _pos(sc.get("n_low_limit_rpm")):
        lows.append((sc["n_low_limit_rpm"],
                     (sc.get("low_limit_reason") or "").strip() or "the physical limit"))
    if _pos(sc.get("n_high_limit_rpm")):
        highs.append((sc["n_high_limit_rpm"],
                      (sc.get("high_limit_reason") or "").strip() or "the physical limit"))
    lo, lo_why = max(lows, key=lambda p: p[0])
    highs = [h for h in highs if h[0] > 0]
    hi, hi_why = min(highs, key=lambda p: p[0]) if highs else (0.0, "")
    return {"lo": lo, "hi": hi, "lo_reason": lo_why, "hi_reason": hi_why}


def phi_of(sc: dict, location: str) -> float:
    return float(sc.get(f"phi_{location}") or {"surface": 0.1, "bulk": 1.0, "impeller": 2.0}[location])


def screen(sc: dict, sys: plan.BourneSystem | None, *, t: dict, tri: dict, chem: dict,
           centre_pm: float, centre_note: str, opts: dict) -> dict:
    """Stage 2: run table (Table 7-2) inside the safe ranges, per-variable classification,
    candidate mechanism and the Gate 2 checklist."""
    fed = tri["fed"]
    mc = chem["meaningful_change"]
    base = chem["baseline"]
    safe_n, safe_tf = t.get("safe_N_rpm"), t.get("safe_feed_time_min")
    blocked = ""
    if sys is None:
        blocked = "Choose the laboratory reactor and its working volume."
    elif not _range_set(safe_n):
        blocked = ("Record the safe range for stirrer speed (Stage 0, block M).")
    elif fed and not _range_set(safe_tf):
        blocked = ("Record the safe range for feed time (Stage 0, block M).")
    elif fed and not (_pos(sc.get("feed_time_min")) and _pos(sc.get("feed_volume_mL"))):
        blocked = "Enter the centre-point feed time and the feed volume."
    window = speed_window(sys, sc, safe_n) if sys is not None else None
    if not blocked and window["hi"] > 0 and window["lo"] > window["hi"]:
        blocked = (f"No allowed speed window: the lower limit ({g(window['lo'])} RPM, "
                   f"{window['lo_reason']}) is above the upper limit ({g(window['hi'])} RPM, "
                   f"{window['hi_reason']}).")
    phase_tags = [tg for tg in tri["tag_codes"] if tg in cat.INTERPHASE_TAGS]
    suggestions = [{"tag": tg, **cat.PHASE_SCREEN[tg]} for tg in phase_tags]
    if blocked:
        return {"blocked": blocked, "runs": [], "variables": [], "candidates": [],
                "interpretation": "", "warnings": [], "pm_span": None, "centre_pm": centre_pm,
                "centre_note": centre_note, "window": window, "phase_suggestions": suggestions,
                "tf_crit": None, "response_observed": None, "conclusive": False,
                "gate": gate(2, "pending", "unknown", "Gate 2 open", blocked)}

    lo, hi = window["lo"], window["hi"]
    warnings: list[str] = []
    base_loc = sc.get("baseline_location") or "impeller"
    other_loc = sc.get("other_location") or OPPOSITE[base_loc]
    tf0 = (sc.get("feed_time_min") or 0.0) if fed else 0.0
    vol_ml = (sc.get("feed_volume_mL") or 0.0) if fed else 0.0
    d_pipe = (opts.get("lab_pipe_mm") or 0.0) / 1000.0

    def feed_time(target: float) -> tuple[float, str]:
        if target < safe_tf["min"]:
            return safe_tf["min"], "feed time held at the safe minimum"
        if target > safe_tf["max"]:
            return safe_tf["max"], "feed time held at the safe maximum"
        return target, ""

    def run(rid: str, label: str, purpose: str, factor: float, tf_factor: float, loc: str,
            tf_abs: float | None = None) -> dict:
        target = centre_pm * factor
        n_rpm, clamp = n_for_window(sys, target, lo, hi)
        notes = []
        if clamp:
            notes.append("speed limited by " + window["lo_reason" if clamp == "low" else "hi_reason"])
        tf_min, tf_note = (0.0, "")
        if fed:
            tf_min, tf_note = feed_time(tf_abs if tf_abs is not None else tf0 * tf_factor)
            if tf_note:
                notes.append(tf_note)
        cond = condition(
            sys, n_rpm / 60.0, label=label, location=loc, phi=phi_of(sc, loc),
            u_ratio=opts["u_ratio"][loc], fed=fed,
            q_b=vol_ml * 1e-6 / (tf_min * 60.0) if tf_min > 0 else 0.0, t_f_s=tf_min * 60.0,
            d_pipe=d_pipe, meso_A=opts["meso_A"], L_ratio=opts["L_ratio"])
        if cond["Re"] < RE_TURBULENT:
            notes.append(f"Re = {g(cond['Re'], 2)}: not fully turbulent")
        response = (sc.get("responses") or {}).get(rid)
        return {"id": rid, "label": label, "purpose": purpose, "pm_target": target,
                "clamped": clamp, "feed_time_min": tf_min if fed else None,
                "feed_rate_mL_min": vol_ml / tf_min if fed and tf_min > 0 else None,
                "notes": notes, "response": response if _num(response) else None, **cond}

    runs = [run("1", "1 · Baseline (×2–3)", "Reference and variability s", 1.0, 1.0, base_loc),
            run("2", "2 · Low agitation (0.1 ε̄₀)", "Sensitivity to ε",
                0.1, 1.0, base_loc),
            run("3", "3 · High agitation (10 ε̄₀)", "Confirms the trend with ε", 10.0, 1.0, base_loc)]
    ext = sc.get("extension_feed_time_min")
    if fed:
        runs += [run("4", "4 · Short feed (t_f0/3)", "Feed-rate effect (mesomixing)", 1.0,
                     1.0 / 3.0, base_loc),
                 run("5", "5 · Long feed (3 t_f0)", "Locates the critical feed time", 1.0, 3.0,
                     base_loc)]
        if _pos(ext):
            runs.append(run("5b", "5b · Extended feed", "Locates the plateau (t_f,crit)", 1.0, 1.0,
                            base_loc, tf_abs=ext))
        runs.append(run("6", f"6 · Feed at {LOCATIONS[other_loc].lower()}",
                        "Effect of local ε at the feed point", 1.0, 1.0,
                        other_loc))
    by_id = {r["id"]: r for r in runs}
    if by_id["1"]["clamped"]:
        warnings.append("The centre point is outside the allowed speed window and was moved to "
                        "the limit. Consider another fill volume, vessel or centre point.")
    if by_id["1"]["response"] is None and base["mean"] is not None:
        by_id["1"]["response"] = base["mean"]
        by_id["1"]["notes"].append("response = Stage 1 baseline mean")
    ref = by_id["1"]["response"]
    for r in runs:
        r["delta"] = (r["response"] - ref) if r["response"] is not None and ref is not None \
            and r["id"] != "1" else None
        r["significant"] = (abs(r["delta"]) >= mc) if r["delta"] is not None and mc else None

    pms = [by_id[i]["pm"] for i in ("2", "3")]
    span = plan.pm_range_ratio(pms)
    if span < PM_SPAN_FULL:
        limits = sorted({by_id[i]["notes"][0] for i in ("2", "3") if by_id[i]["clamped"]})
        warnings.append(f"P/m span achieved: {g(span, 2)}× instead of {PM_SPAN_TARGET:.0f}×"
                        + (f" ({'; '.join(limits)})" if limits else "")
                        + ". A narrow span weakens a “no response” result.")
    low_re = [r["label"] for r in runs if r["Re"] < RE_TURBULENT]
    if low_re:
        warnings.append("Not fully turbulent (Re < 6 400) in: " + ", ".join(low_re)
                        + ". The Stage 3 correlations do not apply there.")
    if fed and by_id["4"]["feed_time_min"] == by_id["1"]["feed_time_min"]:
        warnings.append("The short-feed run cannot go below the safe minimum feed time, so it "
                        "repeats the baseline.")

    # --- Classification per variable --------------------------------------------------
    def classify(name: str, ids: list[str], adequate: bool = True, why: str = "") -> dict:
        rs = [by_id[i] for i in ids if i in by_id]
        deltas = [r["delta"] for r in rs]
        if not mc or ref is None:
            return {"variable": name, "status": "pending", "kind": "unknown", "runs": ids,
                    "detail": "Needs the baseline response and the meaningful change (Stage 1)."}
        if any(r["significant"] for r in rs):
            big = max((r for r in rs if r["delta"] is not None), key=lambda r: abs(r["delta"]))
            return {"variable": name, "status": "response", "kind": "critical", "runs": ids,
                    "detail": f"Largest change {big['delta']:+.3g} at run {big['id']} "
                              f"(meaningful change {g(mc)})."}
        if any(d is None for d in deltas):
            return {"variable": name, "status": "pending", "kind": "unknown", "runs": ids,
                    "detail": "Response not yet recorded for run(s) "
                              + ", ".join(r["id"] for r in rs if r["delta"] is None) + "."}
        if not adequate:
            return {"variable": name, "status": "inconclusive", "kind": "warning", "runs": ids,
                    "detail": why}
        big = max(abs(d) for d in deltas)
        return {"variable": name, "status": "no_response", "kind": "ok", "runs": ids,
                "detail": f"All changes below the meaningful change (largest {g(big)} vs {g(mc)})."}

    te_ratio = (by_id["2"]["t_E"] / by_id["3"]["t_E"]) if by_id["3"]["t_E"] > 0 else 0.0
    variables = [classify(
        "Agitation (P/m)", ["2", "3"], te_ratio >= T_RATIO_MEANINGFUL,
        f"No response, but P/m spanned only {g(span, 2)}× (t_E changed {g(te_ratio, 2)}×). Widen "
        "the screen.")]
    tf_crit = None
    if fed:
        tf_ids = ["4", "5"] + (["5b"] if "5b" in by_id else [])
        distinct = by_id["4"]["feed_time_min"] < by_id["5"]["feed_time_min"]
        variables.append(classify("Feed time", tf_ids, distinct,
                                  "The safe feed-time range does not allow distinct feed times."))
        variables.append(classify(
            "Feed location", ["6"], by_id["6"]["phi"] != by_id["1"]["phi"],
            "Both feed locations have the same ε_loc/ε̄."))
        tf_crit = _critical_feed_time(by_id, mc)
    # Phase-specific additions (Table 7-4): each variable against the baseline.
    extra_vars: dict[tuple[str, str], list[dict]] = {}
    for x in sc.get("extra_runs") or []:
        if (x.get("variable") or "").strip():
            extra_vars.setdefault((x.get("system") or "", x["variable"].strip()), []).append(x)
    for (system, variable), rows in extra_vars.items():
        deltas = [(x["response"] - ref) if _num(x.get("response")) and ref is not None else None
                  for x in rows]
        label = f"{cat.PHASE_SCREEN.get(system, {}).get('system', 'Additional')}: {variable}"
        if not mc or ref is None or any(d is None for d in deltas):
            status, kind, detail = "pending", "unknown", "Response not yet recorded for every level."
        elif any(abs(d) >= mc for d in deltas):
            status, kind = "response", "critical"
            detail = f"Largest change {max(deltas, key=abs):+.3g} (meaningful change {g(mc)})."
        else:
            status, kind = "no_response", "ok"
            detail = f"All changes below the meaningful change ({g(mc)})."
        variables.append({"variable": label, "status": status, "kind": kind, "detail": detail,
                          "runs": [], "system": system, "levels": len(rows)})

    status_of = {v["variable"]: v["status"] for v in variables}
    agit, feed_t, feed_l = (status_of.get(k) for k in ("Agitation (P/m)", "Feed time", "Feed location"))
    candidates: list[str] = []
    if agit == "response" or feed_l == "response":
        candidates.append("micromixing")
    if feed_t == "response":
        candidates.append("mesomixing")
    for v in variables:
        mech = cat.TAG_MECHANISM.get(v.get("system", ""))
        if mech and v["status"] == "response" and mech not in candidates:
            candidates.append(mech)
    core = [v for v in variables if "system" not in v]
    observed = any(v["status"] == "response" for v in variables)
    if observed:
        parts = []
        if "micromixing" in candidates and "mesomixing" in candidates:
            parts.append("The response follows agitation or feed location (micromixing) and "
                         "feed time (mesomixing).")
        elif "micromixing" in candidates:
            parts.append("The response follows agitation or feed location"
                         + (" but not feed time" if feed_t == "no_response" else "")
                         + ": micromixing control.")
        elif "mesomixing" in candidates:
            parts.append("The response follows feed time: mesomixing control (or macromixing if "
                         "the feed time is close to θ95; see Stage 3).")
        parts += [f"{v['variable']} changes the response: interphase transfer may control."
                  for v in variables if v.get("system") and v["status"] == "response"]
        interpretation = " ".join(parts)
    elif all(v["status"] == "no_response" for v in core):
        interpretation = ("No significant change in any run: likely insensitive at lab scale. "
                          "Confirm with the plant Da values (Stage 3).")
    else:
        interpretation = ""

    # --- Gate 2 (Section 7.5) --------------------------------------------------------
    recorded = [r for r in runs if r["response"] is not None]
    plateau_open = bool(fed and tf_crit and tf_crit["needs_extension"])
    tagged = {v.get("system") for v in variables if v.get("system") and v["status"] != "pending"}
    missing_phase = [cat.PHASE_SCREEN[tg]["system"] for tg in phase_tags if tg not in tagged]
    cat_levels = sum(v["levels"] for v in variables
                     if v.get("system") == cat.GLS and cat.CATALYST_LOADING.lower() in v["variable"].lower())
    if cat.GLS in phase_tags and cat.GLS in tagged and cat_levels < 2:
        missing_phase.append("Gas–liquid–solid: catalyst loading at three levels (baseline + 2)")
    checklist = [
        check("Baseline replicated (≥ 2 runs, 3 preferred); variability s known.", base["n"] >= 2, f"n = {base['n']}"),
        check("Agitation spanned 0.1–10× the centre P/m, or to the physical limits.",
              None if any(by_id[i]["response"] is None for i in ("2", "3")) else True,
              f"Achieved span {g(span, 2)}× ({g(pms[0])}–{g(pms[1])} W/kg)"),
        check("Feed-time and feed-location runs complete; feed-time plateau located.",
              None if not fed else (
                  None if any(by_id[i]["response"] is None for i in ("4", "5", "6")) else not plateau_open),
              "Still changing at the longest feed time: add a longer run." if plateau_open else "", na=not fed),
        check("Phase-specific runs complete for every Stage 0 tag.",
              not missing_phase, "Missing: " + "; ".join(missing_phase) if missing_phase else "",
              na=not phase_tags),
        check("Every variable classified; none inconclusive.",
              None if any(v["status"] == "pending" for v in variables) else
              all(v["status"] != "inconclusive" for v in variables),
              "; ".join(v["variable"] for v in variables if v["status"] == "inconclusive")),
        check("Response recorded for every run.", len(recorded) == len(runs),
              f"{len(recorded)} of {len(runs)} runs have a response"),
    ]
    conclusive = checks_done(checklist)
    if conclusive:
        g2 = gate(2, "proceed", "critical" if observed else "ok",
                  "Conclusive - response observed" if observed else "Conclusive - no response",
                  interpretation, checklist)
    else:
        failing = [c["text"] for c in checklist if c["status"] == "fail"]
        g2 = gate(2, "fail" if failing else "pending", "warning" if failing else "unknown",
                  "Inconclusive" if failing else "Gate 2 open",
                  "Widen the screen or improve the analytics." if failing else
                  "Run the experiments and record the responses.", checklist,
                  ["Widen the screen (other vessel, fill volume or centre point) or improve the "
                   "analytics."] if failing else [])
    return {
        "blocked": "", "runs": runs, "variables": variables, "candidates": candidates,
        "interpretation": interpretation, "warnings": warnings, "pm_span": span,
        "centre_pm": centre_pm, "centre_note": centre_note, "window": window,
        "phase_suggestions": suggestions, "tf_crit": tf_crit,
        "response_observed": observed if any(v["status"] != "pending" for v in variables) else None,
        "conclusive": conclusive, "gate": g2,
    }


def _critical_feed_time(by_id: dict, mc: float | None) -> dict | None:
    """Bracket of the critical feed time t_f,crit (min) from the feed-time runs: the response
    is feed-rate independent at and above the plateau (Section 7.2, interpretation c)."""
    r1, r4, r5 = by_id["1"], by_id["4"], by_id["5"]
    if not mc or r4["delta"] is None or r5["delta"] is None:
        return None
    longest = by_id.get("5b", r5)
    if "5b" in by_id and by_id["5b"]["response"] is not None and r5["response"] is not None:
        still = abs(by_id["5b"]["response"] - r5["response"]) >= mc
        if r5["significant"] and not still:
            return {"lower": r1["feed_time_min"], "upper": r5["feed_time_min"],
                    "needs_extension": False,
                    "text": f"Plateau reached between {g(r1['feed_time_min'])} and "
                            f"{g(r5['feed_time_min'])} min."}
        if still:
            return {"lower": r5["feed_time_min"], "upper": None, "needs_extension": True,
                    "text": f"Still changing at {g(longest['feed_time_min'])} min: t_f,crit is "
                            "longer; extend the feed time further."}
    if r5["significant"]:
        return {"lower": r1["feed_time_min"], "upper": None, "needs_extension": True,
                "text": f"The response still changes between {g(r1['feed_time_min'])} and "
                        f"{g(r5['feed_time_min'])} min: add a longer run to locate the plateau."}
    if r4["significant"]:
        return {"lower": r4["feed_time_min"], "upper": r1["feed_time_min"], "needs_extension": False,
                "text": f"Plateau reached: t_f,crit lies between {g(r4['feed_time_min'])} and "
                        f"{g(r1['feed_time_min'])} min at lab scale."}
    return {"lower": None, "upper": r4["feed_time_min"], "needs_extension": False,
            "text": f"Feed-rate independent down to {g(r4['feed_time_min'])} min: t_f,crit is "
                    "shorter than the shortest feed time tested."}


# ---------------------------------------------------------------------------
# Stage 3 - Time scales and Damköhler numbers (Sections 8, 9, 11)
# ---------------------------------------------------------------------------
MECH_LABEL = {"micro": "Micromixing", "meso_S": "Mesomixing (plume disintegration)",
              "meso_D": "Mesomixing (plume dispersion)", "macro": "Macromixing",
              "sl": "Solid–liquid", "ll": "Liquid–liquid", "gl": "Gas–liquid"}
DA_SYMBOL = {"micro": "Da_E", "meso_S": "Da_S", "meso_D": "Da_D", "macro": "Da_M",
             "sl": "Da_SL", "ll": "Da_LL", "gl": "Da_GL"}


def da_entry(t_i: float | None, tr: dict, source: str = "correlation") -> dict | None:
    """Da = t_i / t_R with its upper value: ``hi`` uses the lower bound of t_R; ``open`` is
    True when t_R is only an upper bound, so Da is a lower bound with no upper value."""
    if not _num(t_i) or tr.get("t_R") is None:
        return None
    da = t_i / tr["t_R"]
    if tr.get("t_low"):
        hi, is_open = t_i / tr["t_low"], False
    elif tr.get("bound") == "upper":
        hi, is_open = None, True
    else:
        hi, is_open = da, False
    return {"t": t_i, "da": da, "hi": hi, "open": is_open, "source": source}


def da_text(e: dict | None) -> str:
    if e is None:
        return "—"
    if e["open"]:
        return f"≥ {g(e['da'], 2)}"
    if e["hi"] is not None and e["hi"] > e["da"] * 1.001:
        return f"{g(e['da'], 2)}–{g(e['hi'], 2)}"
    return g(e["da"], 2)


def da_upper(e: dict | None) -> float | None:
    """Largest credible Da of an entry (None when unbounded or not calculated)."""
    return None if e is None or e["open"] else e["hi"]


def interphase_time(mp: dict, tr: dict, gls: bool) -> tuple[dict, str]:
    """Reaction time for the interphase Damköhler numbers: c*/r_max (or 1/(η k_r w) for a
    solid catalyst) when given, else t_R from Stage 1."""
    if gls and _pos(mp.get("eta_kr_m3_kg_s")) and _pos(mp.get("catalyst_w_kg_m3")):
        t = 1.0 / (mp["eta_kr_m3_kg_s"] * mp["catalyst_w_kg_m3"])
        return {"t_R": t, "t_low": None, "bound": "exact"}, "t_R = 1/(η·k_r·w)"
    if _pos(mp.get("c_star_mol_L")) and _pos(mp.get("r_max_mol_L_s")):
        return ({"t_R": mp["c_star_mol_L"] / mp["r_max_mol_L_s"], "t_low": None, "bound": "exact"},
                "t_R = c*/r_max")
    return tr, "t_R from Stage 1"


def hatta(k2: float | None, c_b: float | None, d_a: float | None, k_l: float | None) -> float | None:
    """Ha = (k₂·c_B·D_A)^½ / k_L (second-order reaction in the film)."""
    if not (_pos(k2) and _pos(c_b) and _pos(d_a) and _pos(k_l)):
        return None
    return math.sqrt(k2 * c_b * d_a) / k_l


def hatta_regime(ha: float | None) -> str:
    if ha is None:
        return ""
    if ha < 0.3:
        return "reaction in the bulk (Ha < 0.3)"
    if ha <= 3.0:
        return "intermediate regime (0.3 < Ha < 3): both a and k_L matter"
    return "fast reaction in the film (Ha > 3): rate depends on interfacial area, not k_L"


def interphase(cond: dict, sys: plan.BourneSystem, ctx: dict, mp: dict, tr: dict,
               tags: list[str]) -> dict:
    """Hydrodynamic prerequisites and interphase Da of one condition (Section 9).

    ``ctx`` holds the scale-specific values: njs_rps, kla_sl, vvm, kla (measured override),
    kla_source."""
    out: dict = {"da": {}, "notes": []}

    def put(key: str, entry: dict | None) -> None:
        if entry is not None:
            out["da"][key] = entry

    n_rps = cond["N_rpm"] / 60.0
    gls = cat.GLS in tags
    solids = gls or cat.SL in tags
    gas = gls or cat.GL in tags
    tr_ip, basis = interphase_time(mp, tr, gls)
    out["t_R_basis"] = basis
    vvm = ctx.get("vvm") or 0.0
    if solids and _pos(ctx.get("njs_rps")):
        njs = ctx["njs_rps"]
        if gas and vvm > 0:
            njs += (mp.get("njsg_slope") or 0.0) * vvm
            out["N_js_label"] = "N_jsg"
        else:
            out["N_js_label"] = "N_js"
        out.update(N_js_rpm=njs * 60.0, N_over_N_js=n_rps / njs if njs > 0 else None)
        if _pos(ctx.get("kla_sl")):
            out["kla_sl"] = ctx["kla_sl"]
            put("sl", da_entry(1.0 / ctx["kla_sl"], tr_ip))
    if gas:
        if _pos(ctx.get("kla")):
            kla, kla_basis, source = ctx["kla"], "entered value", ctx.get("kla_source") or "measurement"
        elif vvm > 0 and sys.D_tank > 0:
            v_s = vvm / 60.0 * sys.V_m3 / (math.pi * sys.D_tank**2 / 4.0)
            kla = kla_vant_riet(cond["P_V_W_m3"], v_s, bool(mp.get("coalescing", True)))
            kla_basis, source = f"sparged, van 't Riet (v_s = {g(v_s, 2)} m/s)", "correlation"
            out["v_s"] = v_s
        else:
            kla = kla_surface(cond["pm"], sys.nu, _d_a(mp, sys), sys.D_tank, sys.V_m3)
            kla_basis, source = "headspace, free surface (Lamont–Scott)", "correlation"
        out.update(kla=kla, kla_basis=kla_basis)
        if kla > 0:
            put("gl", da_entry(1.0 / kla, tr_ip, source))
        k_l = 0.4 * math.sqrt(_d_a(mp, sys)) * (cond["pm"] / sys.nu) ** 0.25 if cond["pm"] > 0 else None
        out["Ha"] = hatta(mp.get("k2_L_mol_s"), mp.get("c_B_mol_L"), _d_a(mp, sys), k_l)
    if cat.LL in tags and _pos(mp.get("sigma_N_m")) and _pos(mp.get("phi_d")):
        phi_d, sigma = mp["phi_d"], mp["sigma_N_m"]
        njd = minimum_dispersion_speed(sys.D_imp, sigma, sys.rho, phi_d)
        d32 = sauter_drop_diameter(weber_number(sys.rho, n_rps, sys.D_imp, sigma), sys.D_imp, phi_d)
        out.update(N_jd_rpm=njd * 60.0, N_over_N_jd=n_rps / njd if njd > 0 else None, d32=d32)
        if d32 > 0:
            v_slip = droplet_settling_velocity(d32, sys.rho, mp.get("rho_d_kg_m3") or sys.rho, sys.mu)
            k_l = solid_liquid_mass_transfer(d32, v_slip, sys.rho, sys.mu, _d_a(mp, sys))
            a = 6.0 * phi_d / d32
            out.update(a_LL=a, k_L_LL=k_l)
            if k_l * a > 0:
                put("ll", da_entry(1.0 / (k_l * a), tr_ip))
            out["Ha"] = hatta(mp.get("k2_L_mol_s"), mp.get("c_B_mol_L"), _d_a(mp, sys), k_l)
    return out


def _d_a(mp: dict, sys: plan.BourneSystem) -> float:
    return mp["D_A_m2_s"] if _pos(mp.get("D_A_m2_s")) else sys.D_mol


def mixing_da(cond: dict, tr: dict, sources: dict | None = None) -> dict:
    """Micro-, meso- and macromixing Da of a condition (Table 8-1). Semi-batch macromixing
    uses the dosing ratio θ95 / t_f (0.1 at t_f = 10 θ95) for a dosing-controlled reaction and
    θ95 / t_R once the reaction is slower than the feed; batch uses θ95 / t_R."""
    src = sources or {}
    out: dict = {}
    if cond["fed"]:
        out["micro"] = da_entry(cond["t_E"], tr, src.get("phi", "correlation"))
        out["meso_S"] = da_entry(cond["t_S"], tr, src.get("u", "correlation"))
        out["meso_D"] = da_entry(cond["t_D"], tr, src.get("u", "correlation"))
        if _pos(cond["tf_over_theta"]):
            t_f, theta = cond["t_f"], cond["theta95"]
            t_r = tr.get("t_R") or 0.0
            shortest = tr["t_low"] if tr.get("t_low") else (0.0 if tr.get("bound") == "upper" else t_r)
            out["macro"] = {"t": theta, "da": theta / max(t_f, t_r), "hi": theta / max(t_f, shortest),
                            "open": False, "source": src.get("theta95", "correlation")}
    else:
        out["macro"] = da_entry(cond["theta95"], tr, src.get("theta95", "correlation"))
    return {k: v for k, v in out.items() if v is not None}


def catalyst_test(rows: list[dict], c_star: float | None, w_op: float | None) -> dict | None:
    """Catalyst-loading test (Section 9.4): c*/R_obs against 1/w. The intercept is the
    gas–liquid resistance 1/(k_La); the slope the combined liquid–solid and particle resistance."""
    pts = [(1.0 / r["w_kg_m3"], c_star / r["R_obs_mol_L_s"]) for r in rows or []
           if _pos(r.get("w_kg_m3")) and _pos(r.get("R_obs_mol_L_s"))] if _pos(c_star) else []
    if len(pts) < 3:
        return None
    n = len(pts)
    mx, my = sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n
    sxx = sum((p[0] - mx) ** 2 for p in pts)
    if sxx <= 0:
        return None
    slope = sum((p[0] - mx) * (p[1] - my) for p in pts) / sxx
    intercept = my - slope * mx
    syy = sum((p[1] - my) ** 2 for p in pts)
    r2 = 1.0 - sum((p[1] - (intercept + slope * p[0])) ** 2 for p in pts) / syy if syy > 0 else 1.0
    out = {"n": n, "slope": slope, "intercept": intercept, "r2": r2,
           "kla": 1.0 / intercept if intercept > 0 else None, "gl_share": None, "text": ""}
    w = w_op if _pos(w_op) else max(1.0 / p[0] for p in pts)
    total = intercept + slope / w
    if total > 0 and intercept > 0:
        out["gl_share"] = intercept / total
    share = out["gl_share"]
    if intercept <= 0 or (share is not None and share < 0.1):
        out["text"] = ("Rate proportional to catalyst loading: kinetic or particle-internal "
                       "control (gas–liquid resistance negligible).")
    elif share is not None and share > 0.9:
        out["text"] = ("Rate nearly independent of catalyst loading: gas–liquid control "
                       f"(1/k_La carries {share:.0%} of the resistance at w = {g(w)} kg/m³).")
    else:
        out["text"] = (f"Mixed control: gas–liquid transfer carries {share:.0%} of the resistance "
                       f"at w = {g(w)} kg/m³; the rest is liquid–solid transfer and surface "
                       "reaction.")
    return out


def predict_response(points: list[tuple[float, float]], x: float) -> tuple[float | None, str]:
    """Response expected at transport time ``x`` from the screening runs (time, response):
    interpolated on log(time); beyond the tested range the nearest run is returned and flagged."""
    pts = sorted({(t, r) for t, r in points if _pos(t) and _num(r)})
    if not pts or not _pos(x):
        return None, ""
    if x <= pts[0][0]:
        return pts[0][1], "" if x >= pts[0][0] * 0.999 else "better than the best run screened"
    if x >= pts[-1][0]:
        return pts[-1][1], "" if x <= pts[-1][0] * 1.001 else "beyond the worst run screened"
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= x <= x1:
            f = (math.log(x) - math.log(x0)) / (math.log(x1) - math.log(x0)) if x1 > x0 else 0.0
            return y0 + f * (y1 - y0), ""
    return None, ""


def _range_text(entries: list[dict | None]) -> str:
    vals = [e for e in entries if e is not None]
    if not vals:
        return "not calculated"
    lo, hi = min(e["da"] for e in vals), max(e["da"] for e in vals)
    prefix = "≥ " if any(e["open"] for e in vals) else ""
    return f"{prefix}{g(lo, 2)}" if abs(hi - lo) < 1e-12 * max(hi, 1) else f"{prefix}{g(lo, 2)} to {g(hi, 2)}"


def _may_exceed(entries: list[dict | None], limit: float = DA_LOW) -> bool:
    """True when any Da could be at or above ``limit`` (bounded upper value or open-ended)."""
    return any(e is not None and (e["open"] or (e["hi"] is not None and e["hi"] >= limit)
                                  or e["da"] >= limit) for e in entries)


def timescales(ts: dict, *, lab: list[dict], plant: list[dict], tr: dict, tri: dict, t: dict,
               chem: dict, scr: dict, blocked: str, plant_note: str, provisional: bool,
               geometry_flags: list[str]) -> dict:
    """Stage 3: Da table for every screening run and the plant condition(s), comparison with
    the screening trends (Table 7-3), controlling mechanism(s), the correlation-versus-CFD
    decision (Section 11.2) and the Gate 3 checklist.

    ``lab`` / ``plant`` are conditions (see :func:`condition`) carrying ``da`` (mixing) and
    ``ip`` (interphase) entries; ``plant`` is the set-point followed by the worst case."""
    tags = tri["tag_codes"]
    fed = tri["fed"]
    gls = cat.GLS in tags
    direction = chem["direction"]
    mc = chem["meaningful_change"]
    by_id = {c["id"]: c for c in lab}
    variables = {v["variable"]: v["status"] for v in scr["variables"]}
    agit, feed_t, feed_l = (variables.get(k) for k in ("Agitation (P/m)", "Feed time", "Feed location"))
    observed = scr["response_observed"]
    everything = lab + plant

    def entries(conds: list[dict], key: str) -> list[dict | None]:
        return [(c["da"] | c["ip"]["da"]).get(key) for c in conds]

    # --- Trend comparison (Table 7-3) ---------------------------------------------------
    trends: list[dict] = []
    discrepancies: list[str] = []

    def trend(pattern: str, observed_text: str, check_text: str, interpretation: str, status: str):
        trends.append({"pattern": pattern, "observed": observed_text, "check": check_text,
                       "interpretation": interpretation, "status": status})
        if status == "discrepancy":
            discrepancies.append(f"{pattern}: {interpretation}")

    label = {"response": "response observed", "no_response": "no response",
             "inconclusive": "inconclusive", "pending": "not yet run", None: "not applicable"}
    if lab and fed and tr["t_R"] is not None:
        micro = entries(lab, "micro")
        micro_seen = "response" in (agit, feed_l)
        wrong_way = []
        if direction in ("increase", "decrease"):
            sign = 1.0 if direction == "increase" else -1.0
            for rid in ("2", "3", "6"):
                r = by_id.get(rid)
                if r and r.get("significant") and (r["t_E"] - by_id["1"]["t_E"]) * r["delta"] * sign < 0:
                    wrong_way.append(rid)
        obs = f"Agitation: {label[agit]}; feed location: {label[feed_l]}"
        chk = f"Da_E across the lab runs: {_range_text(micro)}"
        if micro_seen and wrong_way:
            trend("Micromixing", obs, chk,
                  f"The response in run(s) {', '.join(wrong_way)} moves against t_E/t_R: "
                  "re-check the response direction, t_R and the local ε at each feed point.",
                  "discrepancy")
        elif micro_seen and _may_exceed(micro):
            trend("Micromixing", obs, chk, "Selectivity follows t_E/t_R: consistent with "
                  "micromixing control.", "consistent")
        elif micro_seen:
            trend("Micromixing", obs, chk,
                  "Response observed although Da_E < 0.1 in every lab run. The experiment takes "
                  "precedence: re-check t_R, local ε and the feed location.", "discrepancy")
        elif agit == "no_response" and feed_l == "no_response" and \
                any(e is not None and e["da"] >= DA_LOW for e in micro):
            trend("Micromixing", obs, chk,
                  "No response although Da_E ≥ 0.1 at lab scale: t_R may be longer than "
                  "assumed. The experiment takes precedence at lab scale; keep the plant check.",
                  "discrepancy")
        elif agit == "no_response" and feed_l == "no_response":
            trend("Micromixing", obs, chk, "No response and Da_E not shown to reach 0.1 at lab "
                                           "scale: kinetic control in the lab.", "consistent")
        else:
            trend("Micromixing", obs, chk, "Run the agitation and feed-location runs.", "pending")

        meso = entries(lab, "meso_S") + entries(lab, "meso_D")
        back = [c["label"] for c in lab if c.get("back_mixing")]
        chk = (f"Da_S / Da_D across the lab runs: {_range_text(meso)}"
               + (f"; {scr['tf_crit']['text'].rstrip('.')}" if scr.get("tf_crit") else "")
               + (f"; back-mixing into the feed pipe possible in {len(back)} of {len(lab)} lab "
                  "runs" if back else ""))
        ratios = [c["tf_over_theta"] for c in lab if _pos(c.get("tf_over_theta"))]
        macro_lab = bool(ratios) and min(ratios) < TF_THETA_MIN
        if feed_t == "response" and macro_lab:
            trend("Mesomixing / macromixing", f"Feed time: {label[feed_t]}", chk
                  + f"; shortest t_f/θ95 = {g(min(ratios), 2)}",
                  "The feed time approaches the blend time: consistent with macromixing "
                  "control (mesomixing may contribute).", "consistent")
        elif feed_t == "response" and _may_exceed(meso):
            trend("Mesomixing", f"Feed time: {label[feed_t]}", chk,
                  "Consistent with mesomixing below the critical feed time.", "consistent")
        elif feed_t == "response":
            trend("Mesomixing", f"Feed time: {label[feed_t]}", chk,
                  "Feed-time response although Da_S and Da_D < 0.1. The experiment takes "
                  "precedence: re-check local velocity, feed-pipe diameter and t_R.", "discrepancy")
        elif feed_t == "no_response":
            trend("Mesomixing", f"Feed time: {label[feed_t]}", chk,
                  "No feed-rate effect at lab scale. Mesomixing can still appear at plant "
                  "scale, where feed rates are higher.", "consistent")
        else:
            trend("Mesomixing", f"Feed time: {label[feed_t]}", chk, "Run the feed-time runs.",
                  "pending")
        if ratios and feed_t != "response":
            trend("Macromixing", f"Feed time: {label[feed_t]}",
                  f"t_f/θ95 across the lab runs: {g(min(ratios), 2)} to {g(max(ratios), 2)}",
                  "t_f ≫ θ95 in every lab run: no macromixing effect expected at lab scale." if not macro_lab else
                  "t_f is within 10 θ95 in at least one run: macromixing may contribute.",
                  "consistent")
    elif lab and not fed and tr["t_R"] is not None:
        macro = entries(lab, "macro")
        seen = agit == "response"
        trend("Macromixing (batch)", f"Agitation: {label[agit]}",
              f"Da_M = θ95/t_R across the lab runs: {_range_text(macro)}",
              "Consistent with macromixing control." if seen and _may_exceed(macro) else
              "Response observed although Da_M < 0.1: the experiment takes precedence; re-check "
              "t_R and the blend time." if seen else
              "No response at lab scale.", "consistent" if not seen or _may_exceed(macro) else "discrepancy")
    for key, tag_names in (("sl", (cat.SL, cat.GLS)), ("ll", (cat.LL,)), ("gl", (cat.GL, cat.GLS))):
        if not any(n in tags for n in tag_names) or not lab:
            continue
        seen = any(v.get("system") in tag_names and v["status"] == "response" for v in scr["variables"])
        es = entries(lab, key)
        trend(MECH_LABEL[key], "Phase-specific runs: " + ("response observed" if seen else "no response recorded"),
              f"{DA_SYMBOL[key]} across the lab runs: {_range_text(es)}",
              "Consistent with interphase transfer control."
              if seen and _may_exceed(es) else
              "Response although the interphase Da < 0.1: check the prerequisite and the "
              "transfer correlation." if seen else
              "No lab response attributed to this transfer step.",
              "discrepancy" if seen and not _may_exceed(es) else "consistent")

    # --- Plant-scale mechanisms ----------------------------------------------------------
    mech_of = {"micro": "micromixing", "meso_S": "mesomixing", "meso_D": "mesomixing",
               "macro": "macromixing", "sl": "gas_liquid_solid" if gls else "solid_liquid",
               "ll": "liquid_liquid", "gl": "gas_liquid_solid" if gls else "gas_liquid"}
    plant_rows: list[dict] = []
    by_calc: list[str] = []
    uncertain: list[str] = []
    for key in MECH_LABEL:
        es = [e for e in entries(plant, key) if e is not None]
        if not es:
            continue
        worst = max(es, key=lambda e: e["da"])
        kind, text = da_band(worst["da"])
        upper = None if any(e["open"] for e in es) else max(e["hi"] for e in es)
        plant_rows.append({"key": key, "mechanism": MECH_LABEL[key], "symbol": DA_SYMBOL[key],
                           "da": worst["da"], "hi": upper, "open": upper is None, "kind": kind,
                           "classification": text, "source": worst["source"],
                           "near_threshold": near_threshold(worst["da"]) or near_threshold(upper),
                           "text": da_text({**worst, "hi": upper, "open": upper is None})})
        if worst["da"] >= DA_LOW:
            if mech_of[key] not in by_calc:
                by_calc.append(mech_of[key])
        elif upper is None or upper >= DA_LOW:
            uncertain.append(MECH_LABEL[key])
    prereq: list[dict] = []
    for c in everything:
        ip = c["ip"]
        if ip.get("N_over_N_js") is not None:
            ok = ip["N_over_N_js"] >= 1.0
            prereq.append({"condition": c["label"], "scale": c["scale"], "check": f"N/{ip['N_js_label']}",
                           "value": ip["N_over_N_js"], "limit": f"{ip['N_js_label']} = {g(ip['N_js_rpm'])} RPM",
                           "ok": ok})
        if ip.get("N_over_N_jd") is not None:
            prereq.append({"condition": c["label"], "scale": c["scale"], "check": "N/N_jd",
                           "value": ip["N_over_N_jd"], "limit": f"N_jd = {g(ip['N_jd_rpm'])} RPM",
                           "ok": ip["N_over_N_jd"] >= 1.0})
    for p in prereq:
        if p["scale"] == "plant" and not p["ok"]:
            m = ("gas_liquid_solid" if gls else "solid_liquid") if "N_js" in p["check"] else "liquid_liquid"
            if m not in by_calc:
                by_calc.append(m)

    by_screen = list(scr["candidates"])
    if feed_t == "response" and any(tr_["pattern"].startswith("Mesomixing / macromixing") for tr_ in trends):
        by_screen.append("macromixing")
    if cat.GLS in tags:
        by_screen = ["gas_liquid_solid" if m in ("solid_liquid", "gas_liquid") else m for m in by_screen]
    controlling = list(dict.fromkeys(by_screen + by_calc))

    # --- Classification (Sections 4, 13.3) -------------------------------------------------
    perturbed = True
    if lab and observed is False and fed:
        te = [by_id[i]["t_E"] for i in ("2", "3") if i in by_id]
        perturbed = len(te) == 2 and te[1] > 0 and te[0] / te[1] >= T_RATIO_MEANINGFUL
    if blocked:
        code, headline, detail = "pending", "Not yet classified", blocked
    elif tr["t_R"] is None and not controlling:
        code, headline = "inconclusive", "Inconclusive - no reaction time"
        detail = ("Da cannot be calculated without t_R. Negative screening results alone do not "
                  "show insensitivity: get rate data (Stage 1).")
    elif observed or by_calc:
        code, headline = "sensitive", "Mixing-sensitive"
        names = ", ".join(cat.MECHANISMS[m].lower() for m in controlling)
        why = []
        if observed:
            why.append("screen response above the meaningful change")
        if by_calc:
            why.append("plant Da ≥ 0.1 for " + ", ".join(cat.MECHANISMS[m].lower() for m in by_calc))
        detail = (f"Controlling mechanism(s): {names}. Basis: " + " and ".join(why) + "."
                  + (" The lab screen did not show it; meso- and macromixing grow on scale-up."
                     if by_calc and not observed and scr["conclusive"] else ""))
    elif not scr["conclusive"]:
        code, headline = "pending", "Not yet classified"
        detail = "Complete the screen first (Gate 2)."
    elif uncertain or not plant_rows:
        code, headline = "inconclusive", "Inconclusive, not negative"
        detail = ("No screening response, but plant Da < 0.1 is not shown once uncertainty is "
                  "included" + (f" ({', '.join(uncertain)})" if uncertain else "")
                  + ". Tighten t_R, widen the screen, or support the estimate with CFD or an "
                    "experiment.")
    elif not perturbed:
        code, headline = "inconclusive", "Inconclusive, not negative"
        detail = ("No screening response, but the runs changed the transport time by less than "
                  "~3×. Widen the screen.")
    else:
        code, headline = "insensitive", "Mixing-insensitive"
        detail = ("No screening response over a meaningful range of mixing conditions, and "
                  "every plant Da stays below 0.1 with uncertainty included. Regular scale-up "
                  "applies.")

    # --- Correlations or CFD (Table 11-1) ---------------------------------------------------
    cfd = _cfd_decision(plant_rows, plant, tri, t, controlling, geometry_flags, tags)
    near = [r["mechanism"] for r in plant_rows if r["near_threshold"]]
    support = (ts.get("support_evidence") or "").strip()
    explained = (ts.get("discrepancy_explanation") or "").strip()
    multiphase = [n for n in cat.INTERPHASE_TAGS if n in tags]
    prereq_ok = (not multiphase or bool(prereq) or cat.GL in tags) and (
        not (cat.GL in tags or gls) or bool(ts.get("gas_flooding_checked")))
    checklist = [
        check("t_R (or bounds) from Stage 1 used in every Da.", tr["t_R"] is not None,
              f"t_R {t_r_text(tr)}; confidence {tr['confidence'].lower()}" if tr["t_R"] is not None
              else "No t_R: get rate data."),
        check("Multiphase prerequisites checked (suspension, dispersion, flooding).", prereq_ok,
              "" if prereq_ok else "Enter the particle or dispersion data and confirm the "
                                   "flooding check.", na=not multiphase),
        check("Da calculated for every screening run and the plant condition.",
              bool(lab) and bool(plant_rows) and tr["t_R"] is not None,
              "" if plant_rows else blocked or "Enter the plant condition."),
        check("Screening trends agree with the Da values, or the discrepancy is explained.",
              None if not trends or any(x["status"] == "pending" for x in trends) else
              (not discrepancies or bool(explained)),
              "; ".join(discrepancies) if discrepancies and not explained else ""),
        check("Any plant Da within ~3× of a threshold is supported by CFD or an experiment.", bool(support),
              "Near a threshold: " + ", ".join(near) if near and not support else "", na=not near),
        check("Step classified as sensitive or insensitive.",
              code in ("sensitive", "insensitive"), headline),
    ]
    actions = []
    if code == "inconclusive":
        actions.append("Refine the analysis: t_R bounds, local ε and feed point, or CFD.")
    if discrepancies and not explained:
        actions.append("Explain the discrepancy between screen and calculation.")
    if near and not support:
        actions.append("Support the classification with CFD or an experiment (Da within ~3× of "
                       "a threshold).")
    if provisional and code in ("sensitive", "insensitive"):
        actions.append("Plant values are provisional: repeat Stages 3–5 once the vessel is "
                       "selected.")
    if checks_done(checklist):
        g3 = gate(3, "exit" if code == "insensitive" else "proceed",
                  "ok" if code == "insensitive" else "critical", headline, detail, checklist, actions)
    else:
        failing = any(c["status"] == "fail" for c in checklist)
        g3 = gate(3, "fail" if failing and code == "inconclusive" else "pending",
                  "warning" if code == "inconclusive" else "unknown",
                  headline if code != "pending" else "Gate 3 open", detail, checklist, actions)
    return {
        "blocked": blocked, "conditions": everything, "plant": plant_rows, "trends": trends,
        "discrepancies": discrepancies, "prerequisites": prereq, "by_screen": by_screen,
        "by_calculation": by_calc, "controlling": controlling, "uncertain": uncertain,
        "classification": code, "headline": headline, "detail": detail, "cfd": cfd,
        "cfd_recommended": any(r["cfd"] for r in cfd), "provisional": provisional,
        "plant_note": plant_note, "gate": g3,
    }


def _cfd_decision(plant_rows: list[dict], plant: list[dict], tri: dict, t: dict,
                  controlling: list[str], geometry_flags: list[str], tags: list[str]) -> list[dict]:
    """Correlations sufficient or CFD required / recommended, per situation (Table 11-1)."""
    rows: list[dict] = []

    def row(situation: str, cfd: bool, reason: str):
        rows.append({"situation": situation, "cfd": cfd, "reason": reason,
                     "decision": "CFD recommended" if cfd else "Correlations sufficient"})

    near = [f"{r['symbol']} {r['text']}" for r in plant_rows if r["near_threshold"]]
    if plant_rows:
        row("Da margin", bool(near),
            "Within ~3× of a threshold: "
            + ", ".join(near) if near else
            "Every plant Da is more than ~3× from a threshold.")
    if tri["fed"] and ("micromixing" in controlling or "mesomixing" in controlling) and plant:
        loc = plant[0]["location"]
        fixed = bool(t.get("fixed_feed_nozzle")) or loc != "impeller"
        row("Feed point", fixed,
            "Feed location fixed by a nozzle, dip pipe or surface addition: local ε and "
            "velocity there are needed." if fixed else
            "Feed in the impeller discharge, where published ε_loc/ε̄ values apply.")
    if geometry_flags:
        row("Vessel geometry", True, "Outside the range of the correlations: " + "; ".join(geometry_flags) + ".")
    elif plant:
        row("Vessel geometry", False, "Standard geometry assumed (baffled, H/T ≈ 1, single "
                                      "impeller).")
    low_re = [c["label"] for c in plant if c["Re"] < RE_TURBULENT]
    if plant:
        row("Flow regime", bool(low_re),
            "Not fully turbulent at: " + ", ".join(low_re) + ". The correlations do not apply."
            if low_re else "Fully turbulent (Re > ~6 400) at the plant condition.")
    ratios = [c["tf_over_theta"] for c in plant if _pos(c.get("tf_over_theta"))]
    if ratios:
        close = any(TF_THETA_MIN / CFD_MARGIN <= r <= TF_THETA_MIN * CFD_MARGIN for r in ratios)
        row("Macromixing", close, f"t_f/θ95 = {g(min(ratios), 2)} is close to 10." if close else
            f"t_f/θ95 = {g(min(ratios), 2)}: clear of 10.")
    if cat.SL in tags:
        row("Solid–liquid", False, "N_js and k_SL by correlation, confirmed in the lab. Use CFD "
                                   "if solids distribution or settling is critical.")
    if cat.LL in tags:
        row("Liquid–liquid", False, "d32 and N_jd by correlation and lab measurement. Use CFD "
                                    "to find low-ε regions where drops coalesce.")
    if cat.GL in tags or cat.GLS in tags:
        headspace = t.get("supply_mode") == "headspace" or any(not c["ip"].get("v_s") for c in plant)
        name = "Gas–liquid–solid" if cat.GLS in tags else "Gas–liquid"
        row(name, headspace,
            "Headspace-fed vessel: the surface sets gas uptake"
            + (", and one impeller must both entrain gas and suspend catalyst" if cat.GLS in tags else "")
            + ". Calibrate CFD k_La against measurements."
            if headspace else
            "Sparged vessel: k_La measured in the lab and scaled by correlation.")
    return rows


# ---------------------------------------------------------------------------
# Stage 4 - Scale-up criterion (Section 10)
# ---------------------------------------------------------------------------
def scale_matrix(ratio: float) -> list[dict]:
    """Change of each quantity (plant ÷ lab) under the standard rules for a diameter ratio
    ``ratio`` (Table 10-0: geometric similarity, turbulent flow, N ∝ D^-x)."""
    if not _pos(ratio):
        return []
    rows = []
    for name, x, use in cat.SCALE_RULES:
        e = {"N": -x, "P/V": 2 - 3 * x, "Re": 2 - x, "Tip speed": 1 - x, "Mean shear k_s·N": -x,
             "Kolmogorov shear": (2 - 3 * x) / 2, "Blend time θ95": x, "Micromix t_E": (3 * x - 2) / 2,
             "k_La (const v_s)": 0.4 * (2 - 3 * x), "k_La (const vvm)": 0.4 * (2 - 3 * x) + 0.5,
             "N/N_js": 0.85 - x}
        rows.append({"Rule": name, **{k: f"×{g(ratio ** v, 2)}" for k, v in e.items()},
                     "Typical application": use})
    return rows


def select_criteria(ts: dict, tri: dict, chem: dict, c: dict) -> list[dict]:
    """Rows of Table 10-1 that apply to the controlling mechanism(s)."""
    tags = tri["tag_codes"]
    plant = {r["key"]: r for r in ts["plant"]}
    out: list[tuple[str, str]] = []
    if ts["classification"] == "insensitive":
        out.append(("insensitive", "No screening response and all plant Da < 0.1."))
    ctl = ts["controlling"]
    for mech in ("micromixing", "mesomixing", "macromixing"):
        if mech in ctl:
            keys = [k for k in ("micro", "meso_S", "meso_D", "macro") if k in plant
                    and {"micro": "micromixing", "macro": "macromixing"}.get(k, "mesomixing") == mech]
            da = ", ".join(f"{plant[k]['symbol']} {plant[k]['text']}" for k in keys)
            out.append((mech, ("Screen response" if mech in ts["by_screen"] else "Calculation")
                        + (f"; plant {da}" if da else "") + "."))
    strong = [r for k, r in plant.items() if k in ("micro", "meso_S", "meso_D") and r["da"] > DA_HIGH]
    if strong:
        out.append(("strongly_controlled", "Plant " + ", ".join(
            f"{r['symbol']} {r['text']}" for r in strong) + " exceeds 10: if the criterion cannot "
            "be met in a stirred tank, change the process."))
    reactive_cryst = c.get("step_type") == "crystallisation"
    ha = next((cd["ip"].get("Ha") for cd in ts["conditions"] if cd["scale"] == "plant"
               and cd["ip"].get("Ha") is not None), None)
    if cat.SL in tags and ("solid_liquid" in ctl or cat.SL in tags):
        sl = plant.get("sl")
        if sl and sl["da"] >= DA_LOW:
            out.append(("sl_transfer", f"Plant Da_SL {sl['text']} ≥ 0.1: partly transfer-limited."))
        else:
            out.append(("sl_suspension", "Suspension is a prerequisite"
                        + (f"; plant Da_SL {sl['text']} < 0.1." if sl else ".")))
        if reactive_cryst:
            out.append(("sl_crystallisation", "Reactive crystallisation: micro- and mesomixing "
                                              "set local supersaturation at the feed point."))
    if cat.LL in tags:
        ll = plant.get("ll")
        if ha is not None and ha > 3.0:
            out.append(("ll_film", f"Ha = {g(ha, 2)} > 3: reaction in the film."))
        else:
            out.append(("ll_kla", (f"Ha = {g(ha, 2)}: " if ha is not None else "Ha not calculated: ")
                        + "bulk or intermediate regime"
                        + (f"; plant Da_LL {ll['text']}." if ll else ".")))
    if cat.GL in tags:
        gl = plant.get("gl")
        if gl and gl["da"] < DA_LOW and not gl["open"] and (gl["hi"] or 0) < DA_LOW:
            out.append(("gl_kinetic", f"Plant Da_GL {gl['text']} < 0.1: kinetic control."))
        else:
            out.append(("gl_kla", (f"Plant Da_GL {gl['text']}" if gl else "Da_GL not calculated")
                        + (": transitional (0.1–1), criterion applied conservatively."
                           if gl and gl["da"] <= 1.0 else ".")))
    if cat.GLS in tags:
        gl, sl = plant.get("gl"), plant.get("sl")
        any_ctl = False
        if gl is None or gl["da"] >= DA_LOW or gl["open"]:
            out.append(("gls_gl", (f"Plant Da_GL {gl['text']} ≳ 0.1." if gl else "Da_GL not calculated.")))
            any_ctl = True
        if sl is not None and sl["da"] >= DA_LOW:
            out.append(("gls_sl", f"Plant Da_SL {sl['text']} ≳ 0.1."))
            any_ctl = True
        if not any_ctl:
            out.append(("gls_kinetic", "Plant Da_GL and Da_SL < 0.1: kinetic control."))
    return [{"code": code, "scenario": cat.CRITERIA[code][0], "criterion": cat.CRITERIA[code][1],
             "secondary": cat.CRITERIA[code][2], "reason": reason} for code, reason in out]


def _within(response: float | None, base: float | None, mc: float | None, direction: str) -> bool | None:
    """Whether ``response`` is acceptable: no worse than baseline ± the meaningful change."""
    if response is None or base is None or not mc:
        return None
    if direction == "increase":
        return response <= base + mc
    if direction == "decrease":
        return response >= base - mc
    return abs(response - base) <= mc


def scale_up(su: dict, *, ts: dict, tri: dict, chem: dict, scr: dict, c: dict, lab_ref: dict | None,
             plant: list[dict], required: dict, scale_ratio: float | None, worst_defined: bool) -> dict:
    """Stage 4: criteria of Table 10-1 for the controlling mechanism(s), their evaluation at
    the plant set-point and worst case, the standard-rule matrix and the Gate 4 checklist.

    ``required`` holds the set-points the service solved for (keys: N_micro_rpm, N_js_rpm,
    tf_macro_min, tf_meso_min (one per plant condition), tf_meso_lab_min, n_max_rpm)."""
    if ts["classification"] not in ("sensitive", "insensitive"):
        return {"blocked": "Classify the step first (Gate 3).", "criteria": [], "evaluation": [],
                "matrix": scale_matrix(scale_ratio or 0.0), "scale_ratio": scale_ratio,
                "all_met": None, "predicted": None,
                "gate": gate(4, "pending", "unknown", "Gate 4 open", "Classify the step first (Gate 3).")}
    criteria = select_criteria(ts, tri, chem, c)
    codes = [cr["code"] for cr in criteria]
    mc, direction = chem["meaningful_change"], chem["direction"]
    base = scr["runs"][0]["response"] if scr["runs"] else None
    lab_runs = scr["runs"]
    evaluation: list[dict] = []
    predicted = None

    def add(mechanism: str, quantity: str, lab: str, values: list[str], requirement: str,
            met: list[bool | None], note: str = ""):
        status = ("pending" if any(m is None for m in met) or not met else
                  "met" if all(met) else "not_met")
        evaluation.append({"mechanism": mechanism, "quantity": quantity, "lab": lab,
                           "plant": values[0] if values else "—",
                           "worst": values[1] if len(values) > 1 else "—",
                           "requirement": requirement, "status": status, "note": note})

    if lab_ref is not None and plant:
        if "micromixing" in codes or "sl_crystallisation" in codes:
            pts = [(r["t_E"], r["response"]) for r in lab_runs if r["id"] in ("1", "2", "3", "6")
                   and r["response"] is not None]
            preds = [predict_response(pts, p["t_E"]) for p in plant]
            predicted = [{"condition": p["label"], "t_E": p["t_E"], "response": pr[0], "note": pr[1]}
                         for p, pr in zip(plant, preds)]
            met = [None if pr[0] is None else
                   (False if pr[1].startswith("beyond") and not _within(pr[0], base, mc, direction)
                    else _within(pr[0], base, mc, direction)) for pr in preds]
            note = "; ".join(f"{p['label']}: expected response ≈ {g(pr[0])}"
                             + (f" ({pr[1]})" if pr[1] else "") for p, pr in zip(plant, preds)
                             if pr[0] is not None)
            add("Micromixing", "Local ε at the feed point (W/kg) → t_E (s)",
                f"{g(lab_ref['eps_loc'])} → {g(lab_ref['t_E'], 2)}",
                [f"{g(p['eps_loc'])} → {g(p['t_E'], 2)}" for p in plant],
                "Expected response within baseline ± meaningful change", met,
                note + (f". Speed matching the lab local ε: {g(required['N_micro_rpm'])} RPM"
                        + (" (above the vessel maximum)" if _pos(required.get("n_max_rpm"))
                           and required["N_micro_rpm"] > required["n_max_rpm"] else "")
                        if _pos(required.get("N_micro_rpm")) else ""))
        if "mesomixing" in codes or "sl_crystallisation" in codes:
            tf_req = required.get("tf_meso_min") or []
            tf_lab = required.get("tf_meso_lab_min")
            observed = scr.get("tf_crit") or {}
            note = "t_f,crit grows with scale."
            if _pos(tf_lab):
                note += f" Lab-scale estimate: {g(tf_lab, 2)} min"
                seen = observed.get("upper") or observed.get("lower")
                if _pos(seen) and seen > 3.0 * tf_lab:
                    note += (f", shorter than the screened plateau (~{g(seen)} min): another "
                             "feed-rate effect (e.g. feed-pipe back-mixing) may be present. "
                             "Treat the plant value as a lower bound and confirm in Stage 5")
                note += "."
            add("Mesomixing", "Feed time t_f (min) vs t_f,crit at plant",
                (observed["text"] if observed else "t_f,crit not located in the screen"),
                [f"{g(p['t_f'] / 60.0)} (t_f,crit ≈ {g(req_)})" if p["t_f"] and _pos(req_) else "—"
                 for p, req_ in zip(plant, list(tf_req) + [None] * len(plant))],
                "t_f ≥ t_f,crit",
                [None if not _pos(req_) or not p["t_f"] else p["t_f"] / 60.0 >= req_
                 for p, req_ in zip(plant, list(tf_req) + [None] * len(plant))], note)
            if any(p["back_mixing"] is not None for p in plant):
                add("Mesomixing", "Feed velocity vs local liquid velocity (m/s)",
                    f"{g(lab_ref['v_feed'], 2)} vs {g(lab_ref['u'], 2)}" if lab_ref.get("v_feed") else "—",
                    [f"{g(p['v_feed'], 2)} vs {g(p['u'], 2)}" if p["v_feed"] else "—" for p in plant],
                    "Feed velocity ≥ local liquid velocity (no back-mixing)",
                    [None if p["back_mixing"] is None else not p["back_mixing"] for p in plant])
        if "macromixing" in codes:
            if tri["fed"]:
                add("Macromixing", "t_f / θ95", g(lab_ref["tf_over_theta"], 2),
                    [g(p["tf_over_theta"], 2) for p in plant], "t_f / θ95 ≥ 10",
                    [None if not _pos(p["tf_over_theta"]) else p["tf_over_theta"] >= TF_THETA_MIN
                     for p in plant],
                    f"Minimum feed time at the set-point speed: {g(required.get('tf_macro_min'))} min"
                    if _pos(required.get("tf_macro_min")) else "")
            else:
                add("Macromixing", "Blend time θ95 (s)", g(lab_ref["theta95"], 2),
                    [g(p["theta95"], 2) for p in plant], "θ95 no longer than at lab scale",
                    [p["theta95"] <= lab_ref["theta95"] * 1.02 for p in plant])
        if any(k in codes for k in ("sl_suspension", "sl_transfer", "gls_sl", "gls_gl", "gls_kinetic")):
            label = lab_ref["ip"].get("N_js_label") or "N_js"
            add("Solids suspension", f"N / {label}", g(lab_ref["ip"].get("N_over_N_js"), 2),
                [g(p["ip"].get("N_over_N_js"), 2) for p in plant], f"N / {label} ≥ 1 (typically 1–1.5)",
                [None if p["ip"].get("N_over_N_js") is None else p["ip"]["N_over_N_js"] >= 1.0
                 for p in plant],
                f"{label} at plant: {g(required.get('N_js_rpm'))} RPM" if _pos(required.get("N_js_rpm")) else "")
        if any(k in codes for k in ("ll_film", "ll_kla")):
            add("Liquid–liquid", "ε̄ (W/kg) and N / N_jd",
                f"{g(lab_ref['pm'])}; {g(lab_ref['ip'].get('N_over_N_jd'), 2)}",
                [f"{g(p['pm'])}; {g(p['ip'].get('N_over_N_jd'), 2)}" for p in plant],
                "ε̄ ≥ lab value and N ≥ N_jd",
                [None if p["ip"].get("N_over_N_jd") is None else
                 (p["pm"] >= lab_ref["pm"] * 0.98 and p["ip"]["N_over_N_jd"] >= 1.0) for p in plant])
        if any(k in codes for k in ("gl_kla", "gls_gl")):
            add("Gas–liquid", "k_La (1/s)", g(lab_ref["ip"].get("kla")),
                [g(p["ip"].get("kla")) for p in plant], "k_La ≥ lab value",
                [None if not _pos(p["ip"].get("kla")) or not _pos(lab_ref["ip"].get("kla")) else
                 p["ip"]["kla"] >= lab_ref["ip"]["kla"] * 0.98 for p in plant],
                "Correlation constants differ from water in organic solvents: fit them to lab "
                "k_La data (measured in the slurry for three phases).")
        if any(k in codes for k in ("gl_kinetic", "gls_kinetic")):
            add("Gas–liquid", "Da_GL = r_max / (k_La·c*)", da_text(lab_ref["ip"]["da"].get("gl")),
                [da_text(p["ip"]["da"].get("gl")) for p in plant], "k_La·c* ≥ 10 × r_max (Da_GL ≤ 0.1)",
                [None if p["ip"]["da"].get("gl") is None else
                 (da_upper(p["ip"]["da"]["gl"]) or math.inf) <= DA_LOW for p in plant])
    all_met = (None if not evaluation or any(e["status"] == "pending" for e in evaluation) else
               all(e["status"] == "met" for e in evaluation))
    insensitive = ts["classification"] == "insensitive"
    if insensitive:
        all_met = True

    done = su.get("checks") or {}
    needed = [("heat_removal", "heat removal", True),
              ("suspension", "suspension", bool({cat.SL, cat.GLS} & set(tri["tag_codes"]))),
              ("gas_handling", "gas handling and flooding", bool({cat.GL, cat.GLS} & set(tri["tag_codes"]))),
              ("shear", "relevant shear measure", True)]
    open_checks = [label for key, label, need in needed if need and not done.get(key)]
    if not done.get("shear") or not (su.get("shear_measure") or ""):
        if "relevant shear measure" not in open_checks:
            open_checks.append("relevant shear measure (state which one matters)")
    option = su.get("fit_gap_option")
    option_ok = bool(option) and (option != "C" or bool(su.get("rescreened"))) and (
        option != "B" or bool((su.get("change_control_ref") or "").strip()))
    checklist = [
        check("Criterion selected for the controlling mechanism.", bool(criteria),
              "; ".join(cr["scenario"] for cr in criteria)),
        check("Plant set-points meet the criterion with margin.", all_met,
              "; ".join(f"{e['mechanism']}: {e['quantity']} not met" for e in evaluation
                        if e["status"] == "not_met"), na=insensitive),
        check("Worst-case plant condition defined.", worst_defined,
              "" if worst_defined else "Enter the worst-case plant condition.", na=insensitive),
        check("Secondary checks complete.", not open_checks,
              "Open: " + ", ".join(open_checks) if open_checks else ""),
        check("If the criterion is not met: fit-gap option chosen.", option_ok,
              "" if option_ok else "Choose option A, B or C" + (
                  " (B needs a change-control reference; C needs the screen repeated)."),
              na=all_met is not False and not option),
    ]
    actions = []
    if all_met is False:
        actions.append("Criterion not met: select other equipment (A), modify it (B) or adapt "
                       "the process (C), then update the plant condition. Repeat Stage 2 if the "
                       "process changes.")
    if insensitive and checks_done(checklist):
        g4 = gate(4, "exit", "ok", "Regular scale-up",
                  "Mixing-insensitive: scale up by rule (geometric similarity, reasonable P/V). "
                  "Still check heat removal, minimum agitation and minimum stirred volume.", checklist)
    elif checks_done(checklist):
        g4 = gate(4, "proceed", "ok", "Criterion met in the plant",
                  "Met at the set-point and the worst case"
                  + (f" with fit-gap option {option}." if option else "."), checklist)
    elif all_met is False:
        g4 = gate(4, "fail", "critical", "Criterion not met - redesign and re-screen",
                  "The plant as defined does not meet the criterion with margin.", checklist, actions)
    else:
        g4 = gate(4, "pending", "unknown", "Gate 4 open", "Complete the checklist.", checklist, actions)
    return {"blocked": "", "criteria": criteria, "evaluation": evaluation, "all_met": all_met,
            "predicted": predicted, "matrix": scale_matrix(scale_ratio or 0.0),
            "scale_ratio": scale_ratio, "required": required, "gate": g4}


# ---------------------------------------------------------------------------
# Stage 5 - Confirmation and scale-down (Sections 12, 13)
# ---------------------------------------------------------------------------
LIMITING = {"micromixing": ("t_E (s)", "Da_E"), "mesomixing": ("t_S (s)", "Da_S"),
            "macromixing": ("θ95 / t_f", "t_f/θ95"), "solid_liquid": ("N / N_js", "N/N_js"),
            "gas_liquid_solid": ("N / N_jsg and k_La", "N/N_jsg, k_La·c*/r_max"),
            "gas_liquid": ("k_La (1/s)", "k_La·c*/r_max"), "liquid_liquid": ("ε̄ (W/kg)", "constant ε")}


def severity(cond: dict, mechanism: str) -> float | None:
    """The limiting quantity of ``mechanism`` at a condition, oriented so larger = more severe."""
    ip = cond["ip"]
    if mechanism == "micromixing":
        return cond["t_E"]
    if mechanism == "mesomixing":
        return cond["t_S"]
    if mechanism == "macromixing":
        return 1.0 / cond["tf_over_theta"] if _pos(cond.get("tf_over_theta")) else (
            cond["theta95"] if not cond["fed"] else None)
    if mechanism == "solid_liquid":
        return 1.0 / ip["N_over_N_js"] if _pos(ip.get("N_over_N_js")) else None
    if mechanism == "gas_liquid":
        return 1.0 / ip["kla"] if _pos(ip.get("kla")) else None
    if mechanism == "gas_liquid_solid":
        return 1.0 / ip["kla"] if _pos(ip.get("kla")) else (
            1.0 / ip["N_over_N_js"] if _pos(ip.get("N_over_N_js")) else None)
    if mechanism == "liquid_liquid":
        return 1.0 / cond["pm"] if _pos(cond.get("pm")) else None
    return None


def confirmation(cf: dict, *, ts: dict, su: dict, chem: dict, scr: dict, record: dict,
                 target: dict | None, design: list[dict], actual: dict | None) -> dict:
    """Stage 5: scale-down design at the plant worst case, the acceptance check and the
    Gate 5 checklist. ``target`` is the plant worst-case condition, ``design`` the lab settings
    solved by the service, ``actual`` the lab condition of the confirmation run."""
    if ts["classification"] == "insensitive":
        return {"blocked": "", "required": False, "design": [], "matched": [], "limit": None,
                "accepted": None, "acceptance_text": "", "limiting": "",
                "gate": gate(5, "na", "ok", "Not required",
                             "Confirmation is needed only for sensitive steps.")}
    base, mc, direction = chem["baseline"]["mean"], chem["meaningful_change"], chem["direction"]
    if scr["runs"] and scr["runs"][0]["response"] is not None:
        base = scr["runs"][0]["response"]
    custom = cf.get("acceptance_limit") if _num(cf.get("acceptance_limit")) else None
    limit, text = None, ""
    if custom is not None:
        limit = custom
        text = f"Response {'≥' if direction == 'decrease' else '≤'} {g(custom)} (agreed limit)"
    elif base is not None and mc:
        if direction == "decrease":
            limit, text = base - mc, f"Response ≥ {g(base - mc)} (baseline − meaningful change)"
        elif direction == "increase":
            limit, text = base + mc, f"Response ≤ {g(base + mc)} (baseline + meaningful change)"
        else:
            limit, text = mc, f"|Response − {g(base)}| ≤ {g(mc)} (baseline ± meaningful change)"
    response = cf.get("response") if _num(cf.get("response")) else None
    accepted = None
    if response is not None and limit is not None:
        if custom is not None or direction != "either":
            accepted = response >= limit if direction == "decrease" else response <= limit
        else:
            accepted = abs(response - base) <= mc
    controlling = ts["controlling"]
    limiting = cf.get("limiting_mechanism") if cf.get("limiting_mechanism") in controlling else (
        controlling[0] if controlling else "")
    matched: list[dict] = []
    if target is not None and actual is not None:
        for mech in controlling:
            want, got = severity(target, mech), severity(actual, mech)
            ok = None if want is None or got is None else got >= want * MATCH_TOLERANCE
            matched.append({"mechanism": cat.MECHANISMS[mech], "quantity": LIMITING[mech][0],
                            "plant": want, "lab": got, "ok": ok, "limiting": mech == limiting,
                            "note": "" if ok is None else (
                                "Reproduced" if ok else
                                "Lab run is milder than the plant worst case")})
    # The run must reproduce the limiting ratio; the other mechanisms are reported.
    reproduced = next((m["ok"] for m in matched if m["limiting"]), None)
    report_fields = [("cpps", "proposed CPPs"), ("nor_par", "NOR / PAR inputs"),
                     ("monitoring", "monitoring"), ("open_risks", "open risks")]
    report_missing = [label for key, label in report_fields
                      if not (cf.get(key) if key == "cpps" else (cf.get(key) or "").strip())]
    reviewer = (record.get("technical_reviewer") or "").strip()
    independent = bool(reviewer) and reviewer.lower() != (record.get("assessor") or "").strip().lower()
    review_ok = bool(cf.get("review_accepted")) and independent
    deviation = (cf.get("deviation_notes") or "").strip()
    checklist = [
        check("Acceptance criterion agreed before testing.",
              bool(cf.get("criteria_agreed")) and limit is not None, text),
        check("Run reproduced the plant worst-case limiting ratio.",
              reproduced, "; ".join(f"{m['mechanism']}: {m['note']}" for m in matched if m["ok"] is False)
              or (f"Limiting ratio: {cat.MECHANISMS[limiting].lower()} ({LIMITING[limiting][1]})"
                  if limiting else "")),
        check("Response met the criterion, or the deviation was investigated.",
              None if accepted is None else (accepted or bool(deviation)),
              "" if accepted is None else (f"Response {g(response)} meets the criterion." if accepted else
                                           f"Response {g(response)} does not meet the criterion"
                                           + (": investigated - " + deviation if deviation else "."))),
        check("Control-strategy inputs recorded (CPPs, NOR/PAR, monitoring, open risks).", not report_missing,
              "Missing: " + ", ".join(report_missing) if report_missing else ""),
        check("Independent technical reviewer accepted the result.", review_ok,
              "" if review_ok else ("Name a technical reviewer who is not the assessor." if not independent else
                                    "Awaiting the reviewer's acceptance.")),
    ]
    if su.get("gate", {}).get("status") != "proceed":
        g5 = gate(5, "pending", "unknown", "Gate 5 open",
                  "Pass Gate 4 first.", checklist)
    elif checks_done(checklist) and accepted:
        g5 = gate(5, "proceed", "ok", "Accepted at technical review",
                  "The plant worst case is acceptable at lab scale. The set-points go into the "
                  "control strategy.", checklist)
    elif accepted is False:
        g5 = gate(5, "fail", "critical", "Confirmation run failed the acceptance criterion",
                  "Investigate, or return to Stage 4.",
                  checklist, ["Investigate the deviation."])
    else:
        g5 = gate(5, "pending", "unknown", "Gate 5 open", "Complete the checklist.", checklist)
    return {"blocked": "", "required": True, "design": design, "matched": matched,
            "limiting": limiting, "limit": limit, "acceptance_text": text, "accepted": accepted,
            "reproduced": reproduced, "gate": g5}


# ---------------------------------------------------------------------------
# Overall result
# ---------------------------------------------------------------------------
STATUS_LABEL = {"incomplete": "Incomplete", "review": "Review required", "pending": "Open",
                "fail": "Not passed", "proceed": "Passed", "exit": "Exit", "na": "Not required"}
STATUS_TONE = {"incomplete": "unknown", "review": "warning", "pending": "unknown", "fail": "critical",
               "proceed": "ok", "exit": "ok", "na": "info"}


def summary(gates: list[dict], tri: dict, ts: dict | None, su: dict | None) -> dict:
    """Stage tracker, overall verdict, next actions and the position in the overall scale-up
    workflow (gates SU-1 to SU-3, Section 3)."""
    stages = []
    closed = None                      # first gate that ends the workflow early
    current = None                     # first gate still open
    for stage, gt in zip(cat.STAGES, gates):
        status = gt["status"]
        if closed is not None:
            status = "na"
        elif current is None and status not in ("proceed", "exit", "na"):
            current = stage["stage"]
        stages.append({"stage": stage["stage"], "label": f"Stage {stage['stage']} · {stage['title']}",
                       "status": STATUS_LABEL[status], "code": status,
                       "tone": STATUS_TONE[status] if closed is None else "info",
                       "detail": gt["headline"] if closed is None else "Not required"})
        if closed is None and status == "exit":
            closed = stage["stage"]
    cls = ts["classification"] if ts else "pending"
    if closed == 0:
        verdict = {"kind": "ok", "headline": "Low triage risk - standard scale-up",
                   "detail": "Gate 0 closed the step as low risk. Re-assess if the process, "
                             "equipment or scale changes."}
    elif cls == "insensitive" and closed is not None:
        verdict = {"kind": "ok", "headline": "Mixing-insensitive - regular scale-up",
                   "detail": ts["detail"]}
    elif cls == "sensitive":
        names = ", ".join(cat.MECHANISMS[m].lower() for m in ts["controlling"])
        done = current is None
        verdict = {"kind": "ok" if done else "critical",
                   "headline": "Mixing-sensitive - " + ("assessment complete" if done else
                                                        "mechanism-based scale-up"),
                   "detail": f"Controlling mechanism(s): {names}. "
                             + ("All gates passed."
                                if done else f"Next: Gate {current}.")}
    elif tri["outcome"] == "incomplete":
        verdict = {"kind": "unknown", "headline": "Triage incomplete",
                   "detail": "Complete Stage 0."}
    else:
        verdict = {"kind": "warning" if tri["outcome"] == "potentially_sensitive" else "unknown",
                   "headline": "Potentially mixing-sensitive - assessment in progress"
                   if tri["outcome"] == "potentially_sensitive" else "Assessment in progress",
                   "detail": f"Next: Gate {current}." if current is not None else ""}
    actions = []
    for stage, gt, row in zip(cat.STAGES, gates, stages):
        if row["code"] == "na":
            continue
        actions += [{"area": f"Stage {stage['stage']}", "action": a, "code": f"gate{stage['stage']}"}
                    for a in gt["actions"]]
        actions += [{"area": f"Gate {stage['stage']}", "action": c["text"] + (f" - {c['note']}" if c["note"] else ""),
                     "code": f"gate{stage['stage']}"} for c in gt["checklist"] if c["status"] == "fail"]
        if row["code"] not in ("proceed", "exit"):
            break
    su1 = ("No - low triage risk: regular scale-up" if tri["low_risk"] else
           "Not yet decided" if tri["outcome"] == "incomplete" else "Yes - Stages 1–5")
    su2 = {"insensitive": "Regular (rule-based) scale-up",
           "sensitive": "Mechanism-based scale-up"}.get(cls, "Not yet decided")
    if tri["low_risk"]:
        su2 = "Regular (rule-based) scale-up"
    su3 = "Not yet assessed"
    if tri["low_risk"] or cls == "insensitive":
        su3 = ("Regular scale-up: confirm heat removal, minimum agitation and minimum stirred "
               "volume")
    elif su and su.get("all_met") is True:
        su3 = "Acceptable: the criterion is met with margin"
    elif su and su.get("all_met") is False:
        su3 = "Not acceptable: choose fit-gap option A, B or C"
    su4 = ("Accepted at Gate 5" if gates[5]["status"] == "proceed" else
           "Not required for regular scale-up" if cls == "insensitive" or tri["low_risk"]
           else "Not yet decided (Gate 5)")
    later = "After large-scale execution"
    results = [su1, su2, su3, su4, later, later]
    path = [{"Gate": code, "Question": question, "Result": result}
            for (code, question), result in zip(cat.SU_GATES, results)]
    return {"stages": stages, "verdict": verdict, "actions": actions, "scale_up_path": path,
            "current_stage": current, "closed_at": closed, "complete": current is None}
