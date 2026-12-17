"""Reaction Mixing Sensitivity Assessment (protocol v0.16): gate rules, the worked example of
Table 4-2 through all six stages, and the API / report endpoints."""
import copy

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from core import bourne_plan as plan
from core import msa_catalog as cat
from core import msa_rules as rules
from core import msa_services
from core import schemas as s

V1 = "/api/v1"
LAB = "TSHO Optimax-1001"


def A(answer, confidence="high", rationale="", evidence="", detail=""):
    return {"answer": answer, "confidence": confidence, "rationale": rationale,
            "evidence": evidence, "detail": detail}


def example() -> dict:
    """Worked example of Table 4-2: N-acylation with an over-acylation impurity S; 1 L lab
    reactor (D = 0.06 m, Po = 1.3), THF at 0 °C, 2000 L plant vessel with a surface nozzle."""
    return copy.deepcopy({
        "record": {"project_name": "DEMO", "step_id": "3", "assessor": "P. Chemist",
                   "technical_reviewer": "T. Reviewer"},
        "fluid": {"name": "Water", "T_C": 0.0, "rho_kg_m3": 890.0, "mu_Pa_s": 0.00055},
        "triage": {
            "operation_type": "reaction", "dev_phase": "kilo_lab", "scale_current_L": 1,
            "scale_target_L": 2000, "primary_response": "impurity", "response_name": "Imide S",
            "method": "HPLC area % vs R", "unit": "%", "meaningful_change": 0.06,
            "phases": ["single_liquid"], "addition_mode": "gradual", "feed_time_min": 60,
            "feed_point": "impeller", "feed_pipe_id_mm": 2, "rate_class": "seconds",
            "answers": {
                "comp_consecutive": A("yes", detail="imide S"),
                "comp_parallel": A("no", rationale="dry THF"),
                "local_pH": A("no", rationale="buffered"),
                "other_competition": A("no", rationale="none in spiking"),
                "local_supersat": A("no", rationale="homogeneous"),
                "local_temp": A("no", rationale="dosing-controlled"),
                "local_conc_other": A("no", rationale="none known"),
                "change_affects_response": A("yes", detail="fixed surface nozzle"),
                "prior_effect": A("no", rationale="not varied"),
                "batch_variability": A("no", rationale="3 batches"),
                "safety_flag": A("no", rationale="within limits"),
                "accumulation": A("no", rationale="no accumulation"),
            },
            "vessel_changes": ["Vessel", "Feed nozzle"], "nonstandard_geometry": ["Glass-lined"],
            "fixed_feed_nozzle": True, "safe_N_rpm": {"min": 150, "max": 800},
            "safe_feed_time_min": {"min": 15, "max": 240}, "safe_T_C": {"min": -5, "max": 5},
            "chemist_approved": True,
        },
        "chemistry": {
            "pathway": "S forms where B is in local excess", "step_type": "consecutive",
            "sampling_point": "5 min after end of addition", "quench": "MeOH", "loq": 0.02,
            "baseline_runs": [0.21, 0.19, 0.23], "spec_limit": 0.30, "spec_fraction_pct": 20,
            "tr_source": "calorimetry", "t_r_s": 0.1, "held_constant": ["Temperature"],
            "safe_ranges_agreed": True,
        },
        "screen": {
            "reactor": LAB, "V_L": 1.0, "D_imp_m": 0.06, "Np": 1.3, "feed_volume_mL": 100,
            "feed_time_min": 60,
            "responses": {"2": 0.42, "3": 0.12, "4": 0.33, "5": 0.20, "6": 0.38},
        },
        "timescales": {"plant": {"mode": "provisional", "V_L": 2000, "feed_location": "surface",
                                 "feed_time_min": 60, "feed_volume_L": 200, "feed_pipe_id_mm": 25}},
    })


def low_risk_triage() -> dict:
    """Every closure question No with evidence, nothing changing, safe ranges recorded."""
    t = example()["triage"]
    t["answers"]["comp_consecutive"] = A("no", rationale="no second acylation possible")
    t.update(vessel_changes=[], nonstandard_geometry=[], fixed_feed_nozzle=False, rate_class="hours",
             chemist_approved=False)
    del t["answers"]["change_affects_response"]
    return t


def assess(payload: dict) -> s.MsaResult:
    return msa_services.msa_assess(s.MsaRequest.model_validate(payload))


# --- Stage 0: Gate 0 decision rules (Table 5-3) ---------------------------------------------
def test_gate0_blank_record_is_incomplete_and_lists_what_is_missing():
    tri = rules.triage(s.MsaTriage().model_dump())
    assert (tri["outcome"], tri["rule"], tri["gate"]["status"]) == ("incomplete", 1, "incomplete")
    assert "B: meaningful-change threshold" in tri["missing"] and "A: step" in tri["missing"]
    # Blocks H-J are hidden by the (empty) phase selection: their questions are not asked.
    assert not any(m.startswith(("H:", "I:", "J:")) for m in tri["missing"])


def test_gate0_worked_example_goes_to_stage_1_with_the_protocol_tags():
    tri = rules.triage(example()["triage"], "3")
    assert (tri["outcome"], tri["rule"], tri["gate"]["status"]) == ("potentially_sensitive", 3, "proceed")
    assert tri["tag_codes"] == [cat.MICRO, cat.MESO, cat.GEOMETRY]
    assert tri["hidden_blocks"] == ["H", "I", "J"]


def test_gate0_low_risk_needs_evidence_and_both_approvals():
    t = low_risk_triage()
    tri = rules.triage(t, "3")
    assert (tri["outcome"], tri["rule"]) == ("low_risk", 4)
    assert tri["gate"]["status"] == "pending"            # approvals outstanding
    tri = rules.triage(t | {"chemist_approved": True, "reviewer_approved": True}, "3")
    assert tri["gate"]["status"] == "exit" and tri["low_risk_exit"]

    # A "No" without rationale or evidence, or with low confidence, cannot close the step.
    for weak in (A("no"), A("no", confidence="low", rationale="guess")):
        tri = rules.triage(t | {"answers": t["answers"] | {"local_pH": weak}}, "3")
        assert (tri["outcome"], tri["rule"], tri["gate"]["status"]) == ("potentially_sensitive", 0, "proceed")
    # "Unknown" is an information gap, never a "No".
    tri = rules.triage(t | {"answers": t["answers"] | {"local_temp": A("unknown")}}, "3")
    assert tri["rule"] == 3 and any(g["code"] == "local_temp" for g in tri["gaps"])


def test_gate0_safety_review_holds_the_gate_until_signed_off():
    t = example()["triage"]
    t["answers"]["accumulation"] = A("unknown")
    tri = rules.triage(t, "3")
    assert (tri["rule"], tri["gate"]["status"]) == (2, "review")
    assert tri["underlying"]["headline"].startswith("Potentially mixing-sensitive")
    tri = rules.triage(t | {"safety_signed_off": True, "safety_reviewer": "S. Afety"}, "3")
    assert (tri["rule"], tri["gate"]["status"]) == (3, "proceed")
    # Missing safe ranges are never signed away.
    tri = rules.triage(t | {"safe_N_rpm": {"min": None, "max": None}, "safety_signed_off": True,
                            "safety_reviewer": "S. Afety"}, "3")
    assert tri["gate"]["status"] == "review" and "stirrer speed" in tri["gate"]["detail"]


def test_phase_selection_opens_blocks_and_three_phase_replaces_the_two_phase_tags():
    t = example()["triage"]
    t["phases"] = ["solid_liquid", "gas_liquid"]
    t["safe_P_bar"] = {"min": 1, "max": 5}
    t["answers"] |= {"must_suspend": A("yes"), "solids_outcome": A("no", rationale="x"),
                     "gas_consumed": A("yes"), "gas_rate_dependence": A("unknown")}
    tri = rules.triage(t, "3")
    assert tri["hidden_blocks"] == ["I"]
    assert cat.GLS in tri["tag_codes"] and not {cat.SL, cat.GL} & set(tri["tag_codes"])
    t["answers"]["gas_consumed"] = A("no", rationale="inert blanket")
    t["answers"]["gas_rate_dependence"] = A("no", rationale="no uptake")
    assert cat.SL in rules.triage(t, "3")["tag_codes"]


# --- Stage 1 -----------------------------------------------------------------------------------
def test_stage1_baseline_variability_meaningful_change_and_gate1():
    req = example()
    res = assess(req).stage1
    assert res.mean == pytest.approx(0.21) and res.s == pytest.approx(0.02)
    assert res.recommended_change == pytest.approx(0.06)      # max(3s, 20 % of 0.30)
    assert res.gate.status == "proceed" and res.direction == "increase"
    assert res.t_R.bound == "upper" and res.t_R.t_R_s == 0.1

    req["triage"]["meaningful_change"] = 0.03                 # below 3s: cannot be detected
    res = assess(req).stage1
    assert res.detectable is False and res.gate.status == "pending"


@pytest.mark.parametrize("chem, t_r, bound, confidence", [
    ({"tr_source": "rate_constant", "order": "2", "k": 50.0, "c_a0_mol_L": 0.5}, 0.04, "exact", "High"),
    ({"tr_source": "half_life", "half_life_s": 0.693147}, 1.0, "exact", "Medium"),
    ({"tr_source": "calorimetry", "t_r_s": 0.5}, 0.5, "upper", "Low–medium"),
    ({"tr_source": "qualitative"}, 1.0, "upper", "Low"),
    ({"tr_source": "none"}, None, None, ""),
])
def test_reaction_time_follows_table_6_3(chem, t_r, bound, confidence):
    tr = rules.reaction_time(s.MsaChemistry(**chem).model_dump())
    assert tr["t_R"] == pytest.approx(t_r) and (tr["bound"], tr["confidence"]) == (bound, confidence)


def test_no_kinetics_allows_only_a_scouting_screen():
    req = example()
    req["chemistry"] |= {"tr_source": "none", "t_r_s": None}
    assert assess(req).stage1.gate.status == "pending"
    req["chemistry"]["scouting_screen"] = True
    res = assess(req)
    assert res.stage1.gate.status == "proceed" and res.stage1.scouting
    # Negative results alone never make the step insensitive.
    req["screen"]["responses"] = {k: 0.21 for k in "23456"}
    res = assess(req)
    assert res.stage3.classification == "inconclusive"


# --- Stage 2 -----------------------------------------------------------------------------------
def lab_system(n_max=1200.0) -> plan.BourneSystem:
    return plan.BourneSystem(D_imp=0.06, Np=1.3, rho=890.0, mu=0.00055, D_mol=1e-9, V_L=1.0,
                             n_min=30.0, n_max=n_max, D_tank=0.1, H_liquid=0.13)


def run_screen(triage: dict, screen: dict, system=None) -> dict:
    t = s.MsaTriage(**triage).model_dump()
    tri = rules.triage(t, "3")
    chem = rules.chemistry(s.MsaChemistry(**example()["chemistry"]).model_dump(), t, tri)
    opts = {"u_ratio": {"surface": 0.05, "bulk": 0.15, "impeller": 0.5}, "meso_A": 1.2,
            "L_ratio": 0.1, "lab_pipe_mm": 2.0}
    return rules.screen(s.MsaScreen(**screen).model_dump(), system or lab_system(), t=t, tri=tri,
                        chem=chem, centre_pm=0.2, centre_note="", opts=opts)


def test_screen_settings_match_the_worked_example():
    scr = run_screen(example()["triage"], example()["screen"])
    runs = {r["id"]: r for r in scr["runs"]}
    assert [round(runs[i]["N_rpm"]) for i in "123"] == [350, 162, 753]
    assert [runs[i]["feed_time_min"] for i in "145"] == [60, 20, 180]
    assert (runs["1"]["phi"], runs["6"]["phi"], runs["6"]["location"]) == (2.0, 0.1, "surface")
    assert scr["pm_span"] == pytest.approx(100.0)
    assert {v["variable"]: v["status"] for v in scr["variables"]} == {
        "Agitation (P/m)": "response", "Feed time": "response", "Feed location": "response"}
    assert scr["candidates"] == ["micromixing", "mesomixing"]
    assert (scr["tf_crit"]["lower"], scr["tf_crit"]["upper"]) == (20, 60)
    assert scr["gate"]["status"] == "proceed"


def test_screen_never_proposes_a_run_outside_the_safe_ranges():
    t = example()["triage"] | {"safe_N_rpm": {"min": 200, "max": 600},
                               "safe_feed_time_min": {"min": 30, "max": 120}}
    scr = run_screen(t, example()["screen"])
    assert all(200 <= r["N_rpm"] <= 600 for r in scr["runs"])
    assert all(30 <= r["feed_time_min"] <= 120 for r in scr["runs"])
    assert scr["pm_span"] < 90 and any("span" in w for w in scr["warnings"])
    # Without a recorded safe range no experiment is proposed at all.
    scr = run_screen(t | {"safe_N_rpm": {"min": None, "max": None}}, example()["screen"])
    assert scr["runs"] == [] and "safe range" in scr["blocked"]


def test_feed_time_still_changing_at_the_longest_run_needs_an_extension():
    screen = example()["screen"]
    screen["responses"]["5"] = 0.10                          # still falling at 3 t_f0
    scr = run_screen(example()["triage"], screen)
    assert scr["tf_crit"]["needs_extension"] and scr["gate"]["status"] == "fail"
    screen |= {"extension_feed_time_min": 240}
    screen["responses"]["5b"] = 0.09                         # plateau reached
    scr = run_screen(example()["triage"], screen)
    assert not scr["tf_crit"]["needs_extension"] and scr["gate"]["status"] == "proceed"


# --- Stages 3-5: the worked example ----------------------------------------------------------
def test_worked_example_time_scales_and_plant_prediction():
    res = assess(example())
    table = {row["Condition"][0]: row for row in res.stage3.time_table}
    assert table["1"]["t_E (s)"] == pytest.approx(0.0215, abs=5e-4)       # protocol: 0.021 s
    assert table["6"]["t_E (s)"] == pytest.approx(0.096, abs=1e-3)        # protocol: 0.096 s
    plant = {p.key: p for p in res.stage3.plant}
    assert plant["micro"].da == pytest.approx(0.96, abs=0.01) and plant["micro"].open
    assert res.stage3.classification == "sensitive"
    assert res.stage3.controlling == ["micromixing", "mesomixing"]
    assert res.stage3.provisional and any(c.cfd for c in res.stage3.cfd)

    # The plant as designed (surface feed) is predicted to behave like run 6: out of range.
    micro = next(e for e in res.stage4.evaluation if e.mechanism == "Micromixing")
    assert micro.status == "not_met" and "0.38" in micro.note
    assert res.stage4.gate.status == "fail" and res.stage4.all_met is False
    assert not res.summary.complete and res.summary.scale_up_path[1]["Result"] == "Mechanism-based scale-up"


def test_worked_example_completes_after_the_equipment_change():
    req = example()
    req["timescales"]["plant"] |= {"feed_location": "impeller", "phi": 1.5, "phi_source": "cfd",
                                   "pm_W_kg": 0.15, "feed_time_min": 240, "feed_pipe_id_mm": 3}
    req["timescales"]["support_evidence"] = "CFD-001"
    req["scale_up"] = {"worst": {"feed_time_min": 240}, "checks": {"heat_removal": True, "shear": True},
                       "shear_measure": "kolmogorov", "fit_gap_option": "B", "change_control_ref": "CC-1"}
    req["confirmation"] = {"criteria_agreed": True, "N_rpm": 290, "feed_time_min": 180, "response": 0.24,
                           "cpps": ["Agitation"], "nor_par": "x", "monitoring": "y", "open_risks": "z",
                           "review_accepted": True}
    res = assess(req)
    assert [st.code for st in res.summary.stages] == ["proceed"] * 6 and res.summary.complete
    # Scale-down design: same t_E as the dip pipe, reached at about 0.11 W/kg = 290 RPM.
    assert "0.112 W/kg ≈ 289 RPM" in res.stage5.design[0]["Lab setting"]
    assert res.stage5.limiting == "micromixing" and res.stage5.accepted

    # A reviewer who is also the assessor is not independent.
    req["record"]["technical_reviewer"] = "P. Chemist"
    assert assess(req).stage5.gate.status == "pending"
    # A response beyond baseline + meaningful change (0.27) fails the confirmation.
    req["record"]["technical_reviewer"] = "T. Reviewer"
    req["confirmation"]["response"] = 0.30
    assert assess(req).stage5.gate.status == "fail"


def test_insensitive_only_with_no_response_and_bounded_plant_da_below_threshold():
    req = example()
    req["screen"]["responses"] = {k: 0.21 for k in "23456"}
    req["chemistry"] |= {"tr_source": "direct", "t_r_s": 5000.0}
    req["timescales"]["plant"]["feed_time_min"] = 600
    res = assess(req)
    assert res.stage3.classification == "insensitive" and res.stage3.gate.status == "exit"
    assert res.stage4.criteria[0].code == "insensitive" and not res.stage5.required
    assert res.summary.scale_up_path[1]["Result"] == "Regular (rule-based) scale-up"

    # t_R known only as an upper bound: plant Da < 0.1 is not demonstrated.
    req["chemistry"]["tr_source"] = "calorimetry"
    res = assess(req)
    assert res.stage3.classification == "inconclusive" and res.stage3.gate.status != "exit"


def test_three_phase_step_checks_gassed_suspension_and_gas_liquid_transfer():
    req = example()
    t = req["triage"]
    t["phases"] = ["gas_liquid_solid"]
    t["safe_P_bar"] = {"min": 1, "max": 5}
    t["answers"] |= {"must_suspend": A("yes"), "solids_outcome": A("unknown"),
                     "gas_consumed": A("yes"), "gas_rate_dependence": A("yes")}
    req["timescales"] |= {
        "solids": {"rho_p_kg_m3": 2000, "d50_um": 50, "loading_g_per_100g": 1},
        "lab_vvm": 0.5, "c_star_mol_L": 0.003, "r_max_mol_L_s": 0.001, "gas_flooding_checked": True,
        "catalyst_test": [{"w_kg_m3": w, "R_obs_mol_L_s": 0.003 / (10.0 + 20.0 / w)} for w in (1, 2, 5)]}
    req["timescales"]["plant"]["vvm"] = 0.5
    res = assess(req)
    assert [tg.tag for tg in res.stage0.tags if tg.tag in cat.INTERPHASE_TAGS] == [cat.GLS]
    assert {"sl", "gl"} <= {p.key for p in res.stage3.plant}
    assert any(row["Check"] == "N/N_jsg" for row in res.stage3.prerequisites)
    assert any(c.code.startswith("gls_") for c in res.stage4.criteria)
    # c*/R_obs = 10 + 20/w: intercept 1/k_La = 10 s, slope 20.
    ct = res.stage3.catalyst_test
    assert ct.kla_1_s == pytest.approx(0.1) and ct.slope == pytest.approx(20.0)
    # Gate 2 asks for the phase-specific runs of the tag.
    assert next(c for c in res.stage2.gate.checklist if c.text.startswith("Phase-specific")).status == "fail"


def test_standard_scale_up_rules_reproduce_figure_10_1():
    rows = {r["Rule"]: r for r in rules.scale_matrix(10.0)}
    pv = rows["Constant P/V (≈ constant ε̄)"]
    assert (pv["N"], pv["Tip speed"], pv["Blend time θ95"], pv["Micromix t_E"], pv["k_La (const vvm)"],
            pv["N/N_js"]) == ("×0.22", "×2.2", "×4.6", "×1", "×3.2", "×1.5")
    tip = rows["Constant tip speed (πND)"]
    assert (tip["P/V"], tip["Micromix t_E"], tip["k_La (const v_s)"]) == ("×0.1", "×3.2", "×0.4")


# --- API ---------------------------------------------------------------------------------------
@pytest.fixture(scope="module")
def client():
    return TestClient(create_app())


def test_msa_endpoints(client):
    opts = client.get(f"{V1}/msa/options").json()
    assert [b["code"] for b in opts["blocks"]] == list("ABCDEFGHIJKLM")
    assert {q["block"] for q in opts["questions"]} == set("EGHIJKLM")
    assert len(opts["stages"]) == 6 and opts["protocol_version"] == "v0.16"

    blank = client.post(f"{V1}/msa/assess", json={}).json()
    assert blank["stage0"]["gate"]["status"] == "incomplete" and blank["stage2"]["runs"] == []

    res = client.post(f"{V1}/msa/assess", json=example()).json()
    assert res["summary"]["verdict"]["headline"].startswith("Mixing-sensitive")
    assert len(res["stage2"]["runs"]) == 6 and len(res["stage3"]["da_table"]) == 7

    assert client.post(f"{V1}/msa/assess", json={"screen": {"V_L": -1}}).status_code == 422
    unknown = example()
    unknown["screen"]["reactor"] = "No such vessel"
    assert "Unknown reactor" in client.post(f"{V1}/msa/assess", json=unknown).json()["stage2"]["blocked"]

    pdf = client.post(f"{V1}/reports/msa", json={"assessment": example()})
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert "MixSensAssessment_DEMO_step3" in pdf.headers["content-disposition"]
