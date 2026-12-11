import { describe, expect, it } from "vitest";
import {
  INITIAL, adiabaticRise, adiabaticText, agitatorText, buildBody, colorLimits, heatStatus, kpiRows, reactionStatus,
  sweepRange,
} from "./model";

describe("heat-transfer text ports", () => {
  it("adiabatic rise and text (pages/heat_transfer._adiabatic_text)", () => {
    expect(adiabaticRise(1000, 4000, 1, -50)).toBeCloseTo(12.5);
    expect(adiabaticRise(0, 4000, 1, -50)).toBe(0);
    expect(adiabaticText(1000, 4000, 1, -50, 25)).toBe(
      "**Adiabatic (exothermic):** ΔT ≈ +12.5 °C → T_ad ≈ 37.5 °C (no cooling, from T_start = 25.0 °C).",
    );
    expect(adiabaticText(1000, 4000, 1, 20, 25)).toContain("(endothermic):** ΔT ≈ -5.0 °C");
  });

  it("agitator text", () => {
    expect(agitatorText(2.5, -100)).toBe(
      "**Agitator heat:** 2.50 W — about **2.5%** of the initial jacket duty (Q_max = 100.0 W).",
    );
    expect(agitatorText(2.5, 0)).toContain("about **∞**");
    expect(agitatorText(0, 100)).toBe("**Agitator heat:** not included (toggle *Include agitator heat* to add it).");
  });

  it("status lines", () => {
    expect(heatStatus(862.47, 1234.5, null)).toBe(
      "Computed successfully. U = 862.5 W/(m2.K), simulated time (const jacket) = 20.57 min, analytical = Infinity.",
    );
    expect(reactionStatus(-80, 40.04, 60.0, null)).toBe(
      "Reaction simulated (exothermic). Peak T = 40.0 C, adiabatic T = 60.0 C, time to 99% conversion = not reached.",
    );
  });

  it("kpiRows rounds like the Taipy table", () => {
    const rows = kpiRows({ Re: 8821.6, Pr: 6.123, Nu: 120.456, h_i_W_m2K: 1500.126, h_o_W_m2K: 2000, U_W_m2K: 862.474, A_ht_m2: 0.01, UA_W_K: 8.62474, agitator_power_W: 0 });
    expect(rows.map((r) => r.Value)).toEqual(["1500.13", "2000", "862.47", "8.62", "120.46", "8822", "6.12"]);
  });
});

describe("sweep defaults (core.heat_transfer.sweep_range_defaults)", () => {
  const ranges = { N_rpm_range: [50, 1000], V_L_range: null };
  it("uses vessel bounds for speed, ±50 % otherwise, and the zero-value table", () => {
    expect(sweepRange("n_rpm", 525, ranges, {})).toEqual([50, 1000]);
    expect(sweepRange("v_l", 0.06, ranges, {})).toEqual([0.03, 0.09]);
    expect(sweepRange("fouling", 0, ranges, { fouling: 0.002 })).toEqual([0, 0.002]);
  });

  it("colorLimits pads a flat surface", () => {
    expect(colorLimits([[1, 2], [3, null]])).toEqual([1, 3]);
    const [lo, hi] = colorLimits([[5, 5]]);
    expect(lo).toBeCloseTo(4.95);
    expect(hi).toBeCloseTo(5.05);
  });
});

describe("buildBody", () => {
  const FILLED = {
    ...INITIAL, reactor: "R", htm: "Water", nusselt: "N", d_tank: "0.1", d_imp: "0.05", a_ht: "0.01",
    wallMaterial: "stainless steel", wall_k: "16", wall_thickness_mm: "5", liningMaterial: "None",
  };

  it("sends every editable value as an override", () => {
    const r = buildBody(FILLED);
    if (!("body" in r)) throw new Error(r.error);
    expect(r.body.rho_kg_m3).toBe(997);
    expect(r.body.lining_thickness_mm).toBe(0);
    expect(r.body.project?.unit_operation).toBe("");
  });

  it("reports the first unusable number", () => {
    expect(buildBody({ ...FILLED, rho: "" })).toEqual({ error: "Enter a number for rho." });
    expect(buildBody({ ...FILLED, n_rpm: "0" })).toEqual({ error: "N must be greater than 0." });
    expect(buildBody({ ...FILLED, fouling: "-1" })).toEqual({ error: "Fouling cannot be negative." });
    expect(buildBody(INITIAL)).toEqual({ error: "Select a reactor." });
  });

  it("never assumes geometry, wall or lining data: names what the vessel record lacks", () => {
    expect(buildBody({ ...FILLED, d_imp: "", wall_thickness_mm: "" })).toEqual({
      error: "U is not calculated: enter the impeller diameter, wall thickness — not recorded for this vessel.",
    });
    const lined = { ...FILLED, liningMaterial: "glass", lining_k: "1", lining_thickness_mm: "" };
    expect(buildBody(lined)).toEqual({
      error: "U is not calculated: enter the lining thickness — not recorded for this vessel.",
    });
    const ok = buildBody({ ...lined, lining_thickness_mm: "1.5" });
    expect("body" in ok && ok.body.lining_thickness_mm).toBe(1.5);
    // A leftover lining thickness is ignored once the vessel is unlined.
    const unlined = buildBody({ ...lined, liningMaterial: "None", lining_thickness_mm: "1.5" });
    expect("body" in unlined && [unlined.body.lining_k_W_mK, unlined.body.lining_thickness_mm]).toEqual([0, 0]);
    expect(buildBody({ ...FILLED, liningMaterial: "" })).toHaveProperty("error");
  });
});
