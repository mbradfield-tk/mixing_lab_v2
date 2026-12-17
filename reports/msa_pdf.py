"""PDF report of the Reaction Mixing Sensitivity Assessment."""
from __future__ import annotations

from core import msa_catalog as cat
from core import msa_rules as rules
from core import schemas as s
from core.msa_rules import g
from reports import pdf as rb

_BOX = {"ok": "GREEN", "critical": "RED"}
_CHECK = {"pass": "Met", "fail": "Not met", "pending": "Open", "na": "N/A"}
_WIDTH = 190.0


def _table(pdf: rb.MixingReport, rows: list[dict], columns: list[str] | None = None,
           widths: list[float] | None = None) -> None:
    if not rows:
        return
    cols = columns or list(rows[0])
    if widths is None:
        widths = [_WIDTH / len(cols)] * len(cols)
    pdf.data_table(cols, [["" if r.get(c) is None else str(r.get(c)) for c in cols] for r in rows],
                   col_widths=widths)


def _text(pdf: rb.MixingReport, label: str, value: str) -> None:
    if (value or "").strip():
        pdf.sub_title(label)
        pdf.body_text(value.strip())


def _gate(pdf: rb.MixingReport, gate: s.MsaGate) -> None:
    pdf.assessment_box(f"Gate {gate.gate}: {gate.headline}", _BOX.get(gate.kind, "AMBER"))
    if gate.detail:
        pdf.body_text(gate.detail)
    if gate.checklist:
        _table(pdf, [{"Gate checklist": c.text, "Status": _CHECK[c.status], "Note": c.note}
                     for c in gate.checklist], widths=[95, 20, 75])


def build_msa_pdf(req: s.MsaRequest, res: s.MsaResult) -> bytes:
    rec, t, c, sc, ts, su, cf = (req.record, req.triage, req.chemistry, req.screen,
                                 req.timescales, req.scale_up, req.confirmation)
    snap = {"project_name": rec.project_name, "step_number": rec.step_id,
            "unit_operation": cat.label_of(cat.OPERATION_TYPES, t.operation_type),
            "process_version": rec.process_version}
    pdf = rb.new_report("Mixing Sensitivity Assessment", header_label=rb.report_header_label(snap))
    pdf.add_page()
    pdf.set_font(pdf._FONT, "B", 20)
    pdf.set_text_color(30, 30, 80)
    pdf.cell(0, 14, pdf._s("Reaction Mixing Sensitivity Assessment"), align="C")
    pdf.ln(12)
    pdf.set_font(pdf._FONT, "", 9)
    pdf.set_text_color(100, 100, 100)
    pdf.cell(0, 6, pdf._s(f"Protocol {cat.PROTOCOL_VERSION} - record version {rec.record_version or '1'}"
                          + (f" (supersedes {rec.previous_version})" if rec.previous_version else "")),
             align="C")
    pdf.ln(10)

    # --- Overall result -------------------------------------------------------------
    v = res.summary.verdict
    pdf.section_title("Overall Result")
    pdf.assessment_box(v.headline, _BOX.get(v.kind, "AMBER"))
    if v.detail:
        pdf.body_text(v.detail)
    _table(pdf, [{"Stage": st.label, "Gate": st.status, "Result": st.detail} for st in res.summary.stages],
           widths=[70, 30, 90])
    _table(pdf, res.summary.scale_up_path, widths=[20, 80, 90])

    rb.project_meta_section(pdf, snap)
    pdf.kv("Development phase", cat.label_of(cat.DEV_PHASES, t.dev_phase) or "-")
    pdf.kv("Current / target scale", f"{g(t.scale_current_L)} L / {g(t.scale_target_L)} L")
    pdf.kv("Assessor / date", f"{rec.assessor or '-'} / {rec.date or '-'}")
    pdf.ln(2)

    # --- 1. Step description and response ------------------------------------------------
    pdf.add_page()
    pdf.section_title("1. Step Description and Measurable Response")
    pdf.kv("Primary response", f"{t.response_name or '-'} ({cat.label_of(cat.RESPONSE_TYPES, t.primary_response)})")
    pdf.kv("Method / unit", f"{t.method or '-'} / {t.unit or '-'}")
    pdf.kv("Meaningful change", f"{g(t.meaningful_change)} {t.unit}")
    pdf.kv("Phases present", ", ".join(cat.label_of(cat.PHASE_CLASSES, p) for p in t.phases) or "-")
    pdf.kv("Addition mode", cat.label_of(cat.ADDITION_MODES, t.addition_mode or "") or "-")
    if res.stage0.fed:
        pdf.kv("Feed time / position", f"{g(t.feed_time_min)} min / "
               f"{cat.label_of(cat.FEED_POINTS, t.feed_point or '') or '-'}")
    pdf.kv("Rate class", cat.label_of(cat.RATE_CLASSES, t.rate_class or "") or "-")
    pdf.ln(2)
    _text(pdf, "Reaction scheme", c.reaction_scheme)
    _text(pdf, "Side reactions", c.side_reactions)
    _text(pdf, "Mixing-sensitive pathway", c.pathway)
    _text(pdf, "Response definition", res.stage1.definition)
    _text(pdf, "Hypothesis tested in Stage 2", res.stage1.hypothesis)
    _text(pdf, "Dosing control", res.stage1.dosing_note)
    _text(pdf, "Secondary responses", c.secondary_responses)

    pdf.sub_title("Stage 0 - Triage record")
    shown = set(res.stage0.shown_blocks)
    answers = []
    for q in cat.QUESTIONS:
        a = t.answers.get(q.code)
        if q.block not in shown:
            answers.append({"Block": q.block, "Question": q.text, "Answer": cat.HIDDEN_BLOCK_ANSWER,
                            "Confidence": "", "Rationale / evidence": ""})
            continue
        if q.code == "change_affects_response" and not t.vessel_changes:
            continue
        note = "; ".join(x for x in ((a.detail if a else ""), (a.rationale if a else ""),
                                     (a.evidence if a else "")) if x)
        answers.append({"Block": q.block, "Question": q.text,
                        "Answer": cat.ANSWER_LABEL.get(a.answer if a else None, "Not answered"),
                        "Confidence": (a.confidence or "").capitalize() if a else "",
                        "Rationale / evidence": note})
    _table(pdf, answers, widths=[12, 78, 28, 22, 50])
    if res.stage0.tags:
        _table(pdf, [{"Mechanism tag (suspected)": tg.label, "Set by": "; ".join(tg.triggers)}
                     for tg in res.stage0.tags], widths=[50, 140])
    if res.stage0.gaps:
        _table(pdf, [{"Information gap / safety constraint": gp.text,
                      "Owner and due date": t.gap_owners.get(gp.code, "")} for gp in res.stage0.gaps],
               widths=[130, 60])
    safe = [("N (RPM)", t.safe_N_rpm), ("Feed time (min)", t.safe_feed_time_min),
            ("T (°C)", t.safe_T_C), ("P (bar)", t.safe_P_bar)]
    pdf.kv("Safe ranges", "; ".join(f"{label} {g(r.min)} to {g(r.max)}" for label, r in safe
                                    if r.min is not None and r.max is not None) or "not recorded")
    def stamp(key: str, given: bool) -> str:
        when = t.approval_times.get(key, "")
        return ("yes" + (f" ({when})" if when else "")) if given else "no"

    pdf.kv("Stage 0 record approved", stamp("chemist_approved", t.chemist_approved))
    pdf.kv("Second-person review", stamp("reviewer_approved", t.reviewer_approved))
    pdf.kv("Safety review sign-off", stamp("safety_signed_off", t.safety_signed_off)
           + (f" - {t.safety_reviewer}" if t.safety_reviewer else ""))
    pdf.ln(2)
    _gate(pdf, res.stage0.gate)
    if res.stage0.underlying:
        pdf.body_text(f"Without the safety review: {res.stage0.underlying.headline}. "
                      f"{res.stage0.underlying.detail}")

    # --- 2. Kinetics ----------------------------------------------------------------------
    pdf.section_title("2. Kinetic Data and Reaction Time")
    tr = res.stage1.t_R
    pdf.kv("Information available", tr.source_label or "-")
    pdf.kv("Reaction time t_R", tr.text, bold_val=True)
    pdf.kv("Basis", tr.basis or "-")
    pdf.kv("Confidence", tr.confidence or "-")
    if req.reaction_name:
        pdf.kv("Reaction (database)", req.reaction_name)
    pdf.kv("Baseline", f"{g(res.stage1.mean)} ± {g(res.stage1.s, 2)} {t.unit} (n = {res.stage1.n})")
    pdf.kv("3s / fraction of limit", f"{g(res.stage1.three_s)} / {g(res.stage1.spec_part)} {t.unit}")
    pdf.kv("Held constant", ", ".join(c.held_constant + ([c.held_constant_other] if c.held_constant_other else [])) or "-")
    pdf.ln(2)
    _gate(pdf, res.stage1.gate)

    # --- 3. Screen ------------------------------------------------------------------------
    pdf.add_page()
    pdf.section_title("3. Laboratory Reactor and Screening Experiments")
    pdf.kv("Laboratory reactor", f"{sc.reactor or '-'} at {g(sc.V_L)} L")
    pdf.kv("Fluid", f"{req.fluid.name} at {g(req.fluid.T_C)} °C")
    pdf.kv("Centre point", res.stage2.centre_note or "-")
    if res.stage2.window:
        pdf.body_text(res.stage2.window)
    if res.stage2.blocked:
        pdf.assessment_box(res.stage2.blocked, "AMBER")
    resp_col = next((k for k in (res.stage2.run_table[0] if res.stage2.run_table else {})
                     if k.startswith("Response")), "Response")
    cols = ["Run", "Achieved P/m (W/kg)", "N (RPM)", "Feed time (min)", "Feed location", "ε_loc/ε̄",
            resp_col, "Δ vs baseline", "Significant"]
    _table(pdf, res.stage2.run_table, cols, [44, 20, 16, 16, 28, 14, 18, 18, 16])
    _table(pdf, [{"Variable": x.variable, "Classification": x.status.replace("_", " "), "Detail": x.detail}
                 for x in res.stage2.variables], widths=[45, 30, 115])
    _table(pdf, [{"Additional variable": f"{x.variable} ({x.level})", "Response": g(x.response)}
                 for x in sc.extra_runs if x.variable], widths=[140, 50])
    for w in res.stage2.warnings:
        pdf.body_text("Note: " + w)
    _text(pdf, "Interpretation", res.stage2.interpretation)
    _text(pdf, "Critical feed time", res.stage2.tf_crit)
    _text(pdf, "Test reaction (optional confirmation)", sc.test_reaction)
    _gate(pdf, res.stage2.gate)

    # --- 4. Damköhler table -------------------------------------------------------------
    pdf.add_page()
    pdf.section_title("4. Time Scales and Damköhler Numbers")
    if res.stage3.plant_note:
        pdf.body_text(res.stage3.plant_note)
    if res.stage3.blocked:
        pdf.assessment_box(res.stage3.blocked, "AMBER")
    time_cols = [k for k in ("Condition", "N (RPM)", "ε̄ (W/kg)", "ε_loc/ε̄", "t_E (s)", "t_S (s)",
                             "t_D (s)", "θ95 (s)", "t_f/θ95") if res.stage3.time_table
                 and k in res.stage3.time_table[0]]
    _table(pdf, res.stage3.time_table, time_cols, [50] + [(_WIDTH - 50) / max(len(time_cols) - 1, 1)] * (len(time_cols) - 1))
    if res.stage3.da_table:
        da_cols = list(res.stage3.da_table[0])
        _table(pdf, res.stage3.da_table, da_cols, [50] + [(_WIDTH - 50) / max(len(da_cols) - 1, 1)] * (len(da_cols) - 1))
    _table(pdf, [{"Mechanism (plant)": p.mechanism, "Da": f"{p.symbol} {p.text}",
                  "Classification": p.classification, "Source": p.source} for p in res.stage3.plant],
           widths=[60, 40, 60, 30])
    _table(pdf, res.stage3.prerequisites)
    _table(pdf, [{"Pattern": x.pattern, "Observed": x.observed, "Theoretical check": x.check,
                  "Interpretation": x.interpretation} for x in res.stage3.trends], widths=[28, 42, 55, 65])
    _table(pdf, [{"Situation": x.situation, "Decision": x.decision, "Reason": x.reason}
                 for x in res.stage3.cfd], widths=[40, 40, 110])
    ct = res.stage3.catalyst_test
    if ct:
        pdf.body_text(f"Catalyst-loading test (n = {ct.n}): c*/R_obs = {g(ct.intercept)} + {g(ct.slope)}/w "
                      f"(R² = {g(ct.r2)}); slurry k_La = {g(ct.kla_1_s)} 1/s. {ct.text}")
    for n in res.stage3.notes:
        pdf.body_text(n)
    _text(pdf, "Discrepancy between screen and calculation", ts.discrepancy_explanation)
    _text(pdf, "Supporting CFD / additional experiment", ts.support_evidence)

    # --- 5. Classification and criterion ------------------------------------------------
    pdf.section_title("5. Classification and Scale-Up Criterion")
    pdf.assessment_box(res.stage3.headline, {"insensitive": "GREEN", "sensitive": "RED"}.get(
        res.stage3.classification, "AMBER"))
    pdf.body_text(res.stage3.detail)
    _gate(pdf, res.stage3.gate)
    _table(pdf, [{"Scenario": x.scenario, "Primary criterion": x.criterion,
                  "Secondary checks": x.secondary, "Reason": x.reason} for x in res.stage4.criteria],
           widths=[40, 55, 50, 45])
    _table(pdf, [{"Mechanism": x.mechanism, "Quantity": x.quantity, "Lab baseline": x.lab,
                  "Plant set-point": x.plant, "Plant worst case": x.worst, "Requirement": x.requirement,
                  "Status": x.status.replace("_", " ")} for x in res.stage4.evaluation],
           widths=[24, 34, 26, 26, 26, 38, 16])
    for x in res.stage4.evaluation:
        if x.note:
            pdf.body_text(f"{x.mechanism}: {x.note}")
    _table(pdf, res.stage4.setpoints, widths=[130, 30, 30])
    w = su.worst
    pdf.kv("Worst-case plant condition", "; ".join(x for x in (
        f"N = {g(w.N_rpm)} RPM" if w.N_rpm else "", f"fill = {g(w.V_L)} L" if w.V_L else "",
        f"t_f = {g(w.feed_time_min)} min" if w.feed_time_min else "",
        f"feed at {rules.LOCATIONS[w.feed_location].lower()}" if w.feed_location else "", w.notes) if x)
        or "not defined")
    done = [label for key, label in cat.SECONDARY_CHECKS if su.checks.get(key)]
    pdf.kv("Secondary checks completed", ", ".join(done) or "none")
    pdf.kv("Relevant shear measure", cat.label_of(cat.SHEAR_MEASURES, su.shear_measure) or "-")
    if su.fit_gap_option:
        opt = next(o for o in cat.FIT_GAP if o[0] == su.fit_gap_option)
        pdf.kv("Fit-gap option", f"{opt[0]}. {opt[1]}" + (f" (change control {su.change_control_ref})"
                                                          if su.change_control_ref else ""))
    pdf.ln(2)
    _text(pdf, "Justification", su.justification)
    _text(pdf, "Secondary-check notes", su.check_notes)
    _text(pdf, "Fit-gap options considered", su.fit_gap_notes)
    _gate(pdf, res.stage4.gate)

    # --- 6. Confirmation ------------------------------------------------------------------
    pdf.section_title("6. Confirmation, Control Strategy and Open Risks")
    if not res.stage5.required:
        pdf.body_text(res.stage5.gate.detail)
    else:
        _table(pdf, res.stage5.design, widths=[30, 50, 65, 45])
        pdf.kv("Acceptance criterion", res.stage5.acceptance_text or "-")
        pdf.kv("Confirmation run", "; ".join(x for x in (
            f"N = {g(cf.N_rpm)} RPM" if cf.N_rpm else "",
            f"t_f = {g(cf.feed_time_min)} min" if cf.feed_time_min else "",
            f"feed at {rules.LOCATIONS[cf.feed_location].lower()}" if cf.feed_location else "",
            f"response = {g(cf.response)} {t.unit}" if cf.response is not None else "") if x) or "not yet run")
        pdf.ln(2)
        _table(pdf, res.stage5.matched, widths=[35, 35, 30, 30, 60])
        _text(pdf, "Deviation", cf.deviation_notes)
        pdf.kv("Proposed CPPs", ", ".join(cf.cpps) or "-")
        _text(pdf, "CPP notes", cf.cpp_notes)
        _text(pdf, "NOR / PAR inputs", cf.nor_par)
        _text(pdf, "Monitoring", cf.monitoring)
        _text(pdf, "Open risks", cf.open_risks)
        pdf.kv("Technical review", f"{rec.technical_reviewer or '-'}: "
               f"{'accepted' if cf.review_accepted else 'not yet accepted'}"
               + (f" on {cf.review_date}" if cf.review_date else ""))
        pdf.ln(2)
        _gate(pdf, res.stage5.gate)

    if res.summary.actions:
        pdf.section_title("Open Actions")
        _table(pdf, [{"Area": a.area, "Action": a.action} for a in res.summary.actions], widths=[30, 160])
    pdf.section_title("Re-assessment Triggers and Limitations")
    for trig in cat.TRIGGERS:
        pdf.body_text("- " + trig)
    pdf.body_text(cat.LIMITATIONS)
    return rb.report_bytes(pdf)
