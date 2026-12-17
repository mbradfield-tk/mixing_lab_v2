import { describe, expect, it } from "vitest";
import {
  BLANK_ANSWER, INITIAL, approve, buildRequest, localDate, localStamp, gateClosed, gateStatusTone, gateTone, hiddenBlocks, mergeDeep, nextVersion,
  parseRuns, workedExample, type Inputs, type MsaGate,
} from "./model";

const gate = (status: MsaGate["status"], kind: MsaGate["kind"] = "critical"): MsaGate => ({
  gate: 2, status, kind, headline: "", detail: "", checklist: [], actions: [],
});

describe("mixing sensitivity analysis model", () => {
  it("reads the independent baseline runs from free text", () => {
    expect(parseRuns("0.21, 0.19; 0.23")).toEqual([0.21, 0.19, 0.23]);
    expect(parseRuns(" 0.21\n0.19 x ")).toEqual([0.21, 0.19]);
    expect(parseRuns("")).toEqual([]);
  });

  it("sends blank and unusable entries as missing, never as a number", () => {
    const body = buildRequest({
      ...INITIAL,
      triage: { ...INITIAL.triage, meaningful_change: "-1", scale_target_L: "2000", safe_N_rpm: { min: "150", max: "" } },
      screen: { ...INITIAL.screen, V_L: "0", phi_impeller: "", responses: { "2": "0.42", "3": "" } },
      timescales: { ...INITIAL.timescales, plant_d_over_t: "1.5", plant_vvm: "0", rho_p: "2000", d50: "" },
    });
    expect(body.triage).toMatchObject({
      meaningful_change: null, scale_target_L: 2000, addition_mode: null, rate_class: null,
      safe_N_rpm: { min: 150, max: null },
    });
    expect(body.screen).toMatchObject({ V_L: null, phi_impeller: 2, responses: { "2": 0.42, "3": null } });
    expect(body.timescales?.plant).toMatchObject({ d_over_t: null, vvm: 0 });
    // Particle data are sent only when density and size are both usable.
    expect(body.timescales?.solids).toBeNull();
    expect(body.fluid).toMatchObject({ name: "Water", T_C: 25, rho_kg_m3: null });
  });

  it("builds the worked example of the protocol", () => {
    const body = buildRequest(workedExample("Lab vessel"));
    expect(body.chemistry).toMatchObject({ baseline_runs: [0.21, 0.19, 0.23], tr_source: "calorimetry", t_r_s: 0.1 });
    expect(body.screen).toMatchObject({ reactor: "Lab vessel", D_imp_m: 0.06, Np: 1.3, feed_time_min: 60 });
    expect(body.triage?.answers?.comp_consecutive).toMatchObject({ answer: "yes", confidence: "high" });
    expect(body.triage?.answers?.comp_parallel?.evidence).toBe("");
    expect(body.fluid).toMatchObject({ T_C: 0, rho_kg_m3: 890, mu_Pa_s: 0.00055 });
    expect(body.timescales?.plant).toMatchObject({ mode: "provisional", V_L: 2000, feed_location: "surface" });
  });

  it("hides the phase-specific triage blocks until their phase is selected", () => {
    expect([...hiddenBlocks(["single_liquid"])].sort()).toEqual(["H", "I", "J"]);
    expect([...hiddenBlocks(["gas_liquid_solid"])]).toEqual(["I"]);
    expect(hiddenBlocks(["unknown"]).size).toBe(0);
  });

  it("imports a case file level by level, keeping defaults for what the file lacks", () => {
    const file = {
      record: { project_name: "P", step_id: 7, obsolete: "x" },
      triage: { phases: ["solid_liquid"], answers: { must_suspend: { ...BLANK_ANSWER, answer: "yes" } }, safe_N_rpm: { min: "100" } },
      screen: { responses: { "2": "0.4" }, extra_runs: [{ system: "SOLID_LIQUID", variable: "N", level: "0.8 N_js", response: "1" }] },
      scale_up: "not an object",
    };
    const merged = mergeDeep(INITIAL, file);
    expect(merged.record).toMatchObject({ project_name: "P", step_id: "", record_version: "1" });
    expect(merged.record).not.toHaveProperty("obsolete");
    expect(merged.triage.phases).toEqual(["solid_liquid"]);
    expect(merged.triage.answers.must_suspend.answer).toBe("yes");
    expect(merged.triage.safe_N_rpm).toEqual({ min: "100", max: "" });
    expect(merged.screen.responses).toEqual({ "2": "0.4" });
    expect(merged.screen.extra_runs).toHaveLength(1);
    expect(merged.scale_up).toEqual(INITIAL.scale_up);
    expect(merged.chemistry).toEqual(INITIAL.chemistry);
  });

  it("starts a re-assessment as a new version linked to the previous one, without its approvals", () => {
    const approved: Inputs = {
      ...INITIAL,
      record: { ...INITIAL.record, record_version: "2" },
      triage: { ...INITIAL.triage, chemist_approved: true, reviewer_approved: true, safety_signed_off: true, response_name: "S" },
      confirmation: { ...INITIAL.confirmation, review_accepted: true, response: "0.24" },
    };
    const next = nextVersion(approved, "2026-12-11");
    expect(next.record).toMatchObject({ record_version: "3", previous_version: "2", date: "2026-12-11" });
    expect(next.triage).toMatchObject({ chemist_approved: false, reviewer_approved: false, safety_signed_off: false, response_name: "S" });
    expect(next.confirmation).toMatchObject({ review_accepted: false, response: "0.24" });
    expect(nextVersion({ ...INITIAL, record: { ...INITIAL.record, record_version: "A" } }, "").record.record_version).toBe("A.1");
  });

  it("stamps an approval with the time it was given and clears it when withdrawn", () => {
    const given = approve(INITIAL.triage, "chemist_approved", true, "2026-12-11 20:40");
    expect(given).toEqual({ chemist_approved: true, approval_times: { chemist_approved: "2026-12-11 20:40" } });
    const withdrawn = approve({ ...INITIAL.triage, ...given }, "chemist_approved", false, "later");
    expect(withdrawn).toEqual({ chemist_approved: false, approval_times: {} });
  });

  it("dates records in local time", () => {
    const evening = new Date(2026, 11, 11, 20, 46);
    expect(localDate(evening)).toBe("2026-12-11");
    expect(localStamp(evening)).toBe("2026-12-11 20:46");
  });

  it("colours a gate by whether it is passed, not by what the stage found", () => {
    expect(gateStatusTone("proceed")).toBe("ok");
    expect(gateStatusTone("fail")).toBe("critical");
    // An open gate stays neutral even when its content is severe.
    expect(gateTone(gate("pending", "critical"))).toBe("unknown");
    expect(gateTone(gate("proceed", "critical"))).toBe("critical");
    expect([gate("exit"), gate("na"), gate("review")].map(gateClosed)).toEqual([true, true, false]);
  });
});
