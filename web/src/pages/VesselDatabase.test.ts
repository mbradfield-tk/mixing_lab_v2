import { describe, expect, it } from "vitest";
import {
  cardFacts,
  defaultFill,
  defaultProps,
  defaultRpm,
  fillSliderRange,
  fillStatus,
  groupFacts,
  groupVessels,
  rpmSliderRange,
  searchVessels,
  specGroups,
  splitLabel,
  vesselRatios,
  type Fill,
} from "./VesselDatabase";

const OK: Fill = {
  total_L: 10,
  level_mm: 50,
  fill_pct: 40,
  contact_area_m2: 0.1,
  warnings: [],
  level_warning_kind: null,
  other_level_warning: "",
};

describe("vessel helpers (ports of pages/vessel_database.py)", () => {
  it("splitLabel", () => {
    expect(splitLabel("Max Volume [L]")).toEqual(["Max Volume", "L"]);
    expect(splitLabel("Owner")).toEqual(["Owner", ""]);
  });

  it("rpmSliderRange / defaultRpm: rated speed range, else 0-1000 rpm", () => {
    expect(rpmSliderRange({ N_rpm_min: 50, N_rpm_max: 1000 })).toEqual([50, 1000]);
    expect(rpmSliderRange({ N_rpm_min: null, N_rpm_max: 125 })).toEqual([0, 125]);
    expect(rpmSliderRange({ N_rpm_min: null, N_rpm_max: null })).toEqual([0, 1000]);
    expect(defaultRpm({ N_rpm_min: 50, N_rpm_max: 1000 })).toBe(525);
  });

  it("fillSliderRange: min-max fill volume, else 0 / brim-full", () => {
    expect(fillSliderRange({ V_L_min: 0.03, V_L_max: 0.1 }, 0.18)).toEqual([0.03, 0.1]);
    expect(fillSliderRange({ V_L_min: null, V_L_max: null }, 0.18)).toEqual([0, 0.18]);
    expect(fillSliderRange({ V_L_min: null, V_L_max: null }, 0)).toBeNull();
    expect(fillSliderRange({ V_L_min: 0.03, V_L_max: null, V_L: 0.08 }, 0.18)).toEqual([0.03, 0.08]);
  });

  it("defaultFill: mid working volume, else 70 % of brim-full", () => {
    expect(defaultFill({ V_L_min: 0.03, V_L_max: 0.1 }, 0.18)).toBe(0.07);
    expect(defaultFill({ V_L_min: null, V_L_max: 0.1 }, 0.18677)).toBe(0.13);
  });

  it("fillStatus: volume band first, then level warnings", () => {
    const row = { V_L_min: 2, V_L_max: 8 };
    expect(fillStatus(row, 1, { ...OK, level_warning_kind: "red" })).toBe("🔴 Below Min Volume (2 L)");
    expect(fillStatus(row, 9.5, OK)).toBe("🔴 Above Max Volume (8 L)");
    expect(fillStatus(row, 5, { ...OK, level_warning_kind: "red" })).toBe(
      "🔴 Liquid level is below the lowest impeller",
    );
    expect(fillStatus(row, 5, { ...OK, level_warning_kind: "yellow" })).toBe(
      "🟡 Liquid level is at the lowest impeller",
    );
    expect(fillStatus(row, 5, { ...OK, other_level_warning: "Top impeller exposed" })).toBe(
      "🟡 Top impeller exposed",
    );
    expect(fillStatus({}, 5, OK)).toBe("");
  });
});

describe("vesselRatios", () => {
  it("picks defaults by column so a relabelled column stays visible", () => {
    const labels = new Map([["D_imp_m", "Impeller Diameter [m]"], ["D_tank_m", "Tank Diameter [m]"]]);
    const props = defaultProps(labels);
    expect(props).toEqual(expect.arrayContaining(["Impeller Diameter", "D/T", "H/T"]));
    expect(defaultProps(new Map([["D_imp_m", "Impeller 1 Diameter [m]"]]))).toContain("Impeller 1 Diameter");
  });

  it("derives D/T and H/T (dish + tan-tan height) from the tank diameter, skipping missing values", () => {
    expect(
      vesselRatios({ D_tank_m: 0.05, D_imp_m: 0.03, H_bot_dish_m: 0.01164, L_tan_tan_m: 0.088, H_m: 0.09384 }).map((r) => [
        r.prop,
        r.value,
      ]),
    ).toEqual([
      ["D/T", "0.6"],
      ["H/T", "1.99"],
    ]);
    // no measured dish height: falls back to H_max - L_tan_tan; full height is ignored
    expect(vesselRatios({ D_tank_m: 1, H_max_m: 1.5, L_tan_tan_m: 1.2, H_m: 9 }).map((r) => r.value)).toEqual(["1.5"]);
    expect(vesselRatios({ D_tank_m: 1.2, D_imp_m: "0.4", L_tan_tan_m: "" }).map((r) => r.prop)).toEqual(["D/T"]);
    expect(vesselRatios({ D_tank_m: 0, D_imp_m: 0.4, L_tan_tan_m: 1 })).toEqual([]);
  });
});

describe("Database Explorer cards", () => {
  it("groupVessels: 'Owner - Location' groups A-Z, vessels by name, unnamed rows dropped", () => {
    const groups = groupVessels([
      { reactor_name: "R-10", owner: "Takeda", location: "TMA" },
      { reactor_name: "Orphan", owner: null, location: "" },
      { reactor_name: "R-2", owner: " Takeda ", location: " TMA " },
      { reactor_name: "K-1", owner: "Cambrex", location: "Milan" },
      { reactor_name: "K-2", owner: "Cambrex", location: "High Point" },
      { reactor_name: "S-1", owner: null, location: "Milan" },
      { reactor_name: "T-1", owner: "Takeda", location: null },
      { reactor_name: "", owner: "Cambrex", location: "Milan" },
    ]);
    expect(groups.map((g) => [g.group, g.vessels.map((v) => v.reactor_name)])).toEqual([
      ["Cambrex - High Point", ["K-2"]],
      ["Cambrex - Milan", ["K-1"]],
      ["Milan", ["S-1"]],
      ["Takeda", ["T-1"]],
      ["Takeda - TMA", ["R-2", "R-10"]],
      ["Unspecified", ["Orphan"]],
    ]);
  });

  it("cardFacts: max volume, impeller count and scale, with a dash for missing values", () => {
    expect(cardFacts({ V_L_max: 1932.3, impeller_count: 2.0, scale: "Manufacturing" }).map((f) => f.value)).toEqual([
      "1,932.3 L",
      "2",
      "Manufacturing",
    ]);
    expect(cardFacts({ V_L_max: null, impeller_count: "", scale: null }).map((f) => f.value)).toEqual(["–", "–", "–"]);
  });

  it("groupFacts: span of the max volumes and the scales from lab to manufacturing", () => {
    const facts = (rows: Parameters<typeof groupFacts>[0]) => groupFacts(rows).map((f) => f.value);
    expect(
      facts([
        { V_L_max: 2000, scale: "Manufacturing" },
        { V_L_max: null, V_L: 0.1, scale: "Lab" },
        { V_L_max: 30, scale: "Pilot" },
        { V_L_max: "", scale: "Lab" },
      ]),
    ).toEqual(["0.1 – 2,000 L", "Lab, Pilot, Manufacturing"]);
    expect(facts([{ V_L_max: 1, scale: "Lab" }, { V_L_max: 1, scale: "" }])).toEqual(["1 L", "Lab"]);
    expect(facts([{ V_L_max: null, scale: null }])).toEqual(["–", "–"]);
  });

  it("searchVessels: every word must be in the owner, location, name, tag or reactor ID", () => {
    const rows = [
      { reactor_name: "Cambrex R-B01", tag: "R-B01", reactor_id: "RX-004", owner: "Cambrex", location: "High Point" },
      { reactor_name: "Cambrex R-101", tag: "R-101", reactor_id: "RX-020", owner: "Cambrex", location: "Milan", scale: "Pilot" },
      { reactor_name: "TMA EasyMax-102", tag: "", reactor_id: "RX-015", owner: "Takeda", location: "TMA" },
      { reactor_name: "", tag: "R-999", reactor_id: "RX-099", owner: "Cambrex", location: "Milan" },
    ];
    const found = (q: string) => searchVessels(rows, q).map((r) => r.reactor_name);
    expect(found("cambrex")).toEqual(["Cambrex R-101", "Cambrex R-B01"]);
    expect(found("  MILAN r-1 ")).toEqual(["Cambrex R-101"]);
    expect(found("point cambrex")).toEqual(["Cambrex R-B01"]);
    expect(found("rx-015")).toEqual(["TMA EasyMax-102"]);
    expect(found("r-b01")).toEqual(["Cambrex R-B01"]);
    expect(found("pilot")).toEqual([]); // other columns are not searched
    expect(found("r-999")).toEqual([]); // unnamed rows are not vessels
    expect(found("   ")).toEqual([]);
  });
});

describe("specGroups (Vessel Explorer spec sheet)", () => {
  const labels = new Map([
    ["D_tank_m", "Tank Diameter [m]"],
    ["D_imp_m", "Impeller 1 Diameter [m]"],
    ["N_rpm_max", "Max Stir Speed [rpm]"],
    ["owner", "Owner"],
  ]);
  const row = { N_rpm_max: 125, owner: "Cambrex", D_imp_m: 0.6, custom_col: "x", D_tank_m: 1.2, tag: "", Np: null };
  const shape = (props: string[]) =>
    specGroups(row, labels, props).map((g) => [g.group, g.items.map((i) => `${i.prop}=${i.value}${i.unit && " " + i.unit}`)]);

  it("orders non-blank properties by group, with derived ratios and unknown columns under Other", () => {
    expect(shape([])).toEqual([
      ["Identity", ["Owner=Cambrex"]],
      ["Geometry", ["Tank Diameter=1.2 m"]],
      ["Operating range", ["Max Stir Speed=125 rpm"]],
      ["Impellers", ["Impeller 1 Diameter=0.6 m", "D/T=0.5"]],
      ["Other", ["custom_col=x"]],
    ]);
  });

  it("keeps only the picked properties and drops groups left empty", () => {
    expect(shape(["D/T", "Owner", "Power Number"])).toEqual([
      ["Identity", ["Owner=Cambrex"]],
      ["Impellers", ["D/T=0.5"]],
    ]);
  });
});
