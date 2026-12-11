import type { Schemas } from "../../api/client";
import { formatG, formatSig } from "../../format";

export type PointRequest = Schemas["PointRequest"];
export type ReactionOrder = NonNullable<NonNullable<PointRequest["reaction"]>["order"]>;
export const ORDERS: ReactionOrder[] = ["1", "2", "pseudo-1", "pseudo-2", "0"];

/** Form state; numbers are kept as typed text and parsed when a request is built. */
export interface Inputs {
  reactor: string;
  T: string;
  P: string;
  Tcool: string;
  htm: string;
  N: string;
  V: string;
  fed: boolean;
  dosingTime: string;
  dosingAmount: string;
  feedFluid: string;
  feedT: string;
  simulateFilling: boolean;
  feedDiam: string;
  feedLocation: string;
  dTank: string;
  dImp: string;
  Np: string;
  Nq: string;
  /** Jacket wall and lining (needed for U): blank until recorded for the vessel or entered. */
  wallMaterial: string;
  wallThickness: string;
  lined: boolean;
  liningMaterial: string;
  liningThickness: string;
  fluid: string;
  rho: string;
  mu: string;
  dmol: string;
  sigma: string;
  solids: boolean;
  particle: string;
  rhoP: string;
  d50: string;
  phi: string;
  xWt: string;
  loadingBasis: LoadingBasis;
  szw: string;
  gmbZ: string;
  cd: string;
  gas: boolean;
  gasTransfer: string;
  vs: string;
  coalescing: string;
  selfAspirating: boolean;
  cStar: string;
  reactionSource: "measured" | "classes" | "none";
  reaction: string;
  order: ReactionOrder;
  k: string;
  c0: string;
  trxn: string;
  dH: string;
  corr: string;
}

export const INITIAL: Inputs = {
  reactor: "",
  T: "25",
  P: "1",
  Tcool: "15",
  htm: "",
  N: "300",
  V: "1",
  fed: false,
  dosingTime: "1",
  dosingAmount: "0.1",
  feedFluid: "Water",
  feedT: "25",
  simulateFilling: false,
  feedDiam: "3",
  feedLocation: "bulk",
  dTank: "",
  dImp: "",
  Np: "1.27",
  Nq: "0.79",
  wallMaterial: "",
  wallThickness: "",
  lined: false,
  liningMaterial: "",
  liningThickness: "",
  fluid: "Water",
  rho: "997",
  mu: "0.00089",
  dmol: "2.3e-9",
  sigma: "0.072",
  solids: false,
  particle: "",
  rhoP: "1500",
  d50: "50",
  phi: "1",
  xWt: "5",
  loadingBasis: "g100",
  szw: "5.5",
  gmbZ: "3",
  cd: "0.33",
  gas: false,
  gasTransfer: "headspace",
  vs: "0.005",
  coalescing: "coalescing",
  selfAspirating: false,
  cStar: "0",
  reactionSource: "measured",
  reaction: "",
  order: "1",
  k: "0.01",
  c0: "0.1",
  trxn: "0",
  dH: "0",
  corr: "Literature",
};

const n = (s: string): number => (s.trim() === "" ? Number.NaN : Number(s));

/** Solids loading basis: wt-% of the whole slurry, or g solid per 100 g liquid (Zwietering X). */
export type LoadingBasis = "wt" | "g100";
export const LOADING_BASES: { code: LoadingBasis; label: string }[] = [
  { code: "wt", label: "wt-% of total slurry" },
  { code: "g100", label: "g / 100 g liquid" },
];
export const loadingUnit = (b: LoadingBasis) => (b === "wt" ? "wt-%" : "g / 100 g liquid");

/** g solid per 100 g liquid from a loading on ``basis`` (NaN when unusable; wt-% must be < 100). */
export function toG100(value: number, basis: LoadingBasis): number {
  if (!Number.isFinite(value) || value < 0) return Number.NaN;
  if (basis === "g100") return value;
  return value < 100 ? (100 * value) / (100 - value) : Number.NaN;
}

/** Loading on ``basis`` from g solid per 100 g liquid. */
export const fromG100 = (x: number, basis: LoadingBasis): number => (basis === "g100" ? x : (100 * x) / (100 + x));

/** Solids volume percentage of the slurry from g/100 g liquid and the two densities. */
export function solidsVolPct(xG100: number, rhoL: number, rhoP: number): number {
  if (!(xG100 >= 0) || !(rhoL > 0) || !(rhoP > 0)) return Number.NaN;
  const r = ((xG100 / 100) * rhoL) / rhoP;
  return (r / (1 + r)) * 100;
}

/** The loading text converted to the other basis (blank when not a number). */
export function switchBasis(text: string, from: LoadingBasis, to: LoadingBasis): string {
  const x = toG100(n(text), from);
  return from === to || !Number.isFinite(x) ? text : String(Number(fromG100(x, to).toPrecision(4)));
}

/** Characteristic reaction time (utils.calculations.damkohler.characteristic_reaction_time). */
export function autoTrxn(order: string, k: number, c0: number, tSpecified: number): number {
  if (tSpecified > 0) return tSpecified;
  if (!(k > 0)) return 0;
  const o = order.trim();
  if (o === "1" || o === "pseudo-1") return 1 / k;
  if ((o === "2" || o === "pseudo-2") && c0 > 0) return 1 / (k * c0);
  if (o === "0" && c0 > 0) return c0 / k;
  return 0;
}

export const asOrder = (value: unknown): ReactionOrder =>
  ORDERS.includes(String(value) as ReactionOrder) ? (String(value) as ReactionOrder) : "1";

/** The API request for the current inputs, or the name of the first unusable number. */
export function buildRequest(i: Inputs): { request: PointRequest } | { error: string } {
  const noReaction = i.reactionSource === "none";
  const required: [string, string][] = [
    ["Temperature", i.T], ["Pressure", i.P], ["Coolant temp", i.Tcool], ["Agitation speed", i.N],
    ["Fill volume", i.V], ["D_tank", i.dTank], ["D_imp", i.dImp], ["Np", i.Np], ["Nq", i.Nq],
    ["ρ", i.rho], ["μ", i.mu], ["D_mol", i.dmol],
  ];
  if (!noReaction) required.push(["k", i.k], ["C0", i.c0], ["t_rxn", i.trxn], ["ΔH_rxn", i.dH]);
  if (i.solids)
    required.push(["ρ_p", i.rhoP], ["d50", i.d50], ["φ", i.phi], ["Solids loading", i.xWt],
      ["Zwietering S", i.szw], ["GMB z", i.gmbZ], ["C/D", i.cd]);
  if (i.fed) required.push(["Feed pipe ID", i.feedDiam], ["Dosing temperature", i.feedT]);
  if (i.gas && i.gasTransfer === "sparging") required.push(["v_s", i.vs]);
  if (i.gas && i.gasTransfer !== "sparging") required.push(["C*", i.cStar]);
  if (!i.reactor) return { error: "Select a vessel." };
  // No default diameters: a vessel without them needs the user's values.
  for (const [name, v] of [["tank diameter", i.dTank], ["impeller diameter", i.dImp]] as const)
    if (v.trim() === "")
      return { error: `The ${name} of ${i.reactor} is not recorded — enter it under “Vessel geometry and wall”.` };
  const bad = required.find(([, v]) => !Number.isFinite(n(v)));
  if (bad) return { error: `Enter a number for ${bad[0]}.` };
  const positive: [string, string][] = [
    ["Agitation speed", i.N], ["Fill volume", i.V], ["D_tank", i.dTank], ["D_imp", i.dImp], ["Np", i.Np],
    ["Nq", i.Nq], ["ρ", i.rho], ["μ", i.mu], ["D_mol", i.dmol],
  ];
  positive.push(["Pressure", i.P]);
  if (i.solids) positive.push(["ρ_p", i.rhoP], ["d50", i.d50], ["φ", i.phi], ["Zwietering S", i.szw], ["GMB z", i.gmbZ], ["C/D", i.cd]);
  if (i.fed) positive.push(["Feed pipe ID", i.feedDiam]);
  // Wall data: blank = not available (U is then not calculated); anything typed must be usable.
  const typed = (v: string) => v.trim() !== "";
  if (typed(i.wallThickness)) positive.push(["Wall thickness", i.wallThickness]);
  if (i.lined && typed(i.liningThickness)) positive.push(["Lining thickness", i.liningThickness]);
  const nonPositive = positive.find(([, v]) => !(n(v) > 0));
  if (nonPositive) return { error: `${nonPositive[0]} must be greater than 0.` };
  const nonNegative: [string, string][] = [];
  if (!noReaction) nonNegative.push(["k", i.k], ["C0", i.c0], ["t_rxn", i.trxn]);
  if (i.gas) nonNegative.push(i.gasTransfer === "sparging" ? ["v_s", i.vs] : ["C*", i.cStar]);
  const negative = nonNegative.find(([, v]) => n(v) < 0);
  if (negative) return { error: `${negative[0]} cannot be negative.` };
  if (i.solids && n(i.phi) > 1) return { error: "φ cannot be greater than 1." };
  const loading = toG100(n(i.xWt), i.loadingBasis);
  if (i.solids && !Number.isFinite(loading)) return { error: "Solids loading must be ≥ 0 (and below 100 wt-%)." };

  const sparged = i.gas && i.gasTransfer === "sparging";
  const rate = feedRateMlMin(i.dosingAmount, i.dosingTime);
  return {
    request: {
      reactor: i.reactor,
      N_rpm: n(i.N),
      V_L: n(i.V),
      corr_source: i.corr as PointRequest["corr_source"],
      fluid: {
        name: i.fluid,
        T_C: n(i.T),
        P_atm: n(i.P),
        rho_kg_m3: n(i.rho),
        mu_Pa_s: n(i.mu),
        D_mol_m2_s: n(i.dmol),
      },
      reaction: noReaction
        ? null
        : { order: i.order, k: n(i.k), C0_mol_L: n(i.c0), t_rxn_s: n(i.trxn), dH_kJ_mol: n(i.dH) },
      gas: {
        present: i.gas,
        v_s_m_s: sparged ? n(i.vs) : 0,
        coalescing: sparged ? i.coalescing === "coalescing" : true,
        self_aspirating: !sparged && i.selfAspirating,
        C_star_mol_L: i.gas && !sparged ? n(i.cStar) : 0,
      },
      solids: i.solids
        ? {
            rho_p_kg_m3: n(i.rhoP),
            d50_um: n(i.d50),
            sphericity: n(i.phi),
            loading_g_per_100g: loading,
            zwietering_S: n(i.szw),
            gmb_z: n(i.gmbZ),
            clearance_ratio: n(i.cd),
          }
        : null,
      feed: i.fed
        ? {
            location: i.feedLocation as "bulk",
            d_pipe_mm: n(i.feedDiam),
            rate_mL_min: Number.isFinite(rate) ? rate : null,
            T_C: n(i.feedT),
            fluid: i.feedFluid || null,
          }
        : null,
      heat: { T_process_C: n(i.T), T_coolant_C: n(i.Tcool), htm: i.htm || null, v_jacket_m_s: 1, d_hyd_jacket_m: 0.05 },
      geometry: {
        D_tank_m: n(i.dTank),
        D_imp_m: n(i.dImp),
        Np: n(i.Np),
        Nq: n(i.Nq),
        // The page shows the complete wall data (loaded from the vessel record, then editable):
        // a blank entry is missing - never re-read from the record - and U is not calculated.
        wall_from_record: false,
        wall_material: i.wallMaterial || null,
        wall_thickness_mm: typed(i.wallThickness) ? n(i.wallThickness) : null,
        lined: i.lined,
        lining_material: i.lined ? i.liningMaterial || null : null,
        lining_thickness_mm: i.lined && typed(i.liningThickness) ? n(i.liningThickness) : null,
      },
    },
  };
}

/** What U still needs for this vessel: wall material / thickness and, if lined, the lining's. */
export function jacketDataMissing(i: Inputs): string[] {
  const missing: string[] = [];
  if (!i.wallMaterial) missing.push("wall material");
  if (!(n(i.wallThickness) > 0)) missing.push("wall thickness");
  if (i.lined && !i.liningMaterial) missing.push("lining material");
  if (i.lined && !(n(i.liningThickness) > 0)) missing.push("lining thickness");
  return missing;
}

export type FillingRequest = Schemas["FillingRequest"];
export type FillingResult = Schemas["FillingResult"];

/** Feed rate (mL/min) from the dosing amount (L) and time (h); NaN when either is unusable. */
export function feedRateMlMin(dosingAmountL: string, dosingTimeH: string): number {
  const amount = n(dosingAmountL);
  const time = n(dosingTimeH);
  return amount > 0 && time > 0 ? (amount * 1000) / (time * 60) : Number.NaN;
}

const nice125 = (x: number): number => {
  const e = Math.floor(Math.log10(x));
  const f = x / 10 ** e;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * 10 ** e;
};

/** Slider increment for a span: about 20 steps below a span of 10, about 100 above, rounded to 1/2/5. */
export function sliderStep(span: number): number {
  if (!(span > 0)) return 1;
  return Number(nice125(span < 10 ? span / 20 : span / 100).toPrecision(1));
}

/** Default dosing amount: half the headroom to the vessel maximum, else 20 % of the fill. */
export function defaultDose(vL: number, vMax: number): number {
  const amount = vMax > vL ? (vMax - vL) / 2 : vL * 0.2;
  return Number(amount.toPrecision(2));
}

/** The filling-simulation request, null when not requested, or the first unusable input. */
export function buildFilling(i: Inputs, point: PointRequest): { filling: FillingRequest | null } | { error: string } {
  if (!i.fed || !i.simulateFilling) return { filling: null };
  if (!(n(i.dosingTime) > 0)) return { error: "Enter a dosing time above 0 h." };
  if (!(n(i.dosingAmount) > 0)) return { error: "Enter a dosing amount above 0 L." };
  if (!i.feedFluid) return { error: "Select the dosed fluid." };
  return {
    filling: {
      point,
      dosing_time_h: n(i.dosingTime),
      dosing_amount_L: n(i.dosingAmount),
      feed_fluid: i.feedFluid,
      n_steps: 50,
    },
  };
}

const g3 = (x: number | null | undefined) => (x === null || x === undefined ? "—" : formatG(x, 3));

export type TemperatureRequest = Schemas["TemperatureRequest"];
export type TemperatureResult = Schemas["TemperatureResult"];

/** Damköhler parameters are meaningless without a reaction. */
export const isDamkohler = (field: string) => field.startsWith("Da_");

/**
 * Batch-temperature request: the dosed scenario when fed-batch dosing is defined, else the
 * batch scenario when the reaction releases or absorbs heat; null when nothing heats the batch.
 */
export function buildTemperature(i: Inputs, point: PointRequest): TemperatureRequest | null {
  if (jacketDataMissing(i).length) return null; // no U, so no temperature profile
  if (i.fed && n(i.dosingTime) > 0 && n(i.dosingAmount) > 0)
    return { point, dosing_time_h: n(i.dosingTime), dosing_amount_L: n(i.dosingAmount) };
  if (point.reaction && point.reaction.dH_kJ_mol) return { point };
  return null;
}

/** Headline tiles of a temperature profile. */
export function temperatureTiles(r: TemperatureResult): { label: string; value: string; unit?: string }[] {
  const reaction = r.Q_rxn_total_kJ !== 0;
  const tc = (x: number) => x.toFixed(1);
  const tiles = [
    { label: "Start temperature", value: tc(r.T_start_C), unit: "°C" },
    { label: `Peak temperature (at ${g3(r.t_T_max_min)} min)`, value: tc(r.T_max_C), unit: "°C" },
  ];
  if (r.T_min_C < r.T_start_C - 0.05)
    tiles.push({ label: `Lowest temperature (at ${g3(r.t_T_min_min)} min)`, value: tc(r.T_min_C), unit: "°C" });
  tiles.push(
    { label: r.scenario === "dosed" ? "End of dosing" : "End (99 % conversion)", value: tc(r.T_end_C), unit: "°C" },
    {
      label: "No-cooling end temperature",
      value: `${tc(r.T_ad_C)} (${r.dT_ad_K >= 0 ? "+" : ""}${formatG(r.dT_ad_K, 3)} K)`,
      unit: "°C",
    },
  );
  if (reaction) {
    tiles.push(
      { label: "Reaction heat (total)", value: formatG(r.Q_rxn_total_kJ, 3), unit: "kJ" },
      { label: r.scenario === "dosed" ? "Conversion at end of dosing" : "Final conversion", value: formatG(r.final_conversion * 100, 3), unit: "%" },
    );
    if (r.t_99_min !== null && r.t_99_min !== undefined)
      tiles.push({ label: "Time to 99 % conversion", value: formatG(r.t_99_min, 3), unit: "min" });
  }
  return tiles;
}

// Series summarised as start -> end tiles above the Filling Dynamics charts.
const FILLING_TILES = ["V_L", "rho_kg_m3", "mu_Pa_s", "Re", "P_V_W_L", "blend_time_95_s", "Da_macro", "Da_micro"];

/** "start → end" tiles for the headline filling series that are present. */
export function fillingTiles(res: FillingResult): { label: string; value: string; unit?: string }[] {
  return FILLING_TILES.flatMap((field) => {
    const s = res.series.find((x) => x.field === field);
    if (!s) return [];
    const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(s.label);
    const sig = (x: number | null) => (x === null ? "—" : formatSig(x));
    return [{ label: m ? m[1] : s.label, value: `${sig(s.values[0])} → ${sig(s.values[s.values.length - 1])}`, unit: m?.[2] }];
  });
}

/** One row per time step (time, then every series) for the data table and CSV. */
export function fillingRows(res: FillingResult): Record<string, string>[] {
  return res.time_min.map((t, k) => ({
    "Time (min)": formatG(t, 4),
    ...Object.fromEntries(res.series.map((s) => [s.label, g3(s.values[k])])),
  }));
}

/** "Order 2 · k = 0.5 L/(mol·s) · exothermic (ΔH = -80 kJ/mol)" (pages/vessel_assessment._kinetic_model). */
export function kineticModel(order: string, k: number, kUnits: string, dH: number): string {
  const thermo =
    dH === 0
      ? "athermal"
      : dH < 0
        ? `exothermic (ΔH = ${formatG(dH)} kJ/mol)`
        : `endothermic (ΔH = ${formatG(dH)} kJ/mol)`;
  return `Order ${order} · k = ${formatG(k)} ${kUnits}`.trimEnd() + ` · ${thermo}`;
}

/** `POST /assessment/solve` response (tuples arrive as plain arrays). */
export interface SolveResult {
  parameter: string;
  target: number;
  solve_for: "N_rpm" | "V_L";
  status: "solved" | "outside_vessel_range" | "unreachable";
  best: number | null;
  solutions: { value: number; achieved: number | null; in_vessel_range: boolean }[];
  search_range: number[];
  vessel_range: number[];
  achievable_span: (number | null)[] | null;
}

/** Solve-for status line (pages/vessel_assessment.on_va_solve). */
export function solveMessage(
  res: SolveResult,
  label: string,
  context: { N_rpm: number; V_L: number; corrLabel: string },
): { kind: "success" | "error" | "info"; text: string } {
  const solveN = res.solve_for === "N_rpm";
  const [name, unit] = solveN ? ["N", "RPM"] : ["V", "L"];
  const fixed = solveN ? `V = ${formatG(context.V_L, 3)} L` : `N = ${context.N_rpm.toFixed(0)} RPM`;
  const g4 = (x: number) => formatG(x, 4);
  const [lo, hi] = res.search_range;
  const [wlo, whi] = res.vessel_range;
  if (res.status === "unreachable") {
    const span = res.achievable_span;
    const spanText =
      span && span[0] !== null && span[1] !== null ? `${g4(span[0])}–${g4(span[1])}` : "n/a";
    return {
      kind: "error",
      text: `No solution: ${label} = ${formatG(res.target)} is not reachable for ${name} = ${g4(lo)}–${g4(hi)} ${unit} at ${fixed} (achievable range ${spanText}).`,
    };
  }
  if (res.status === "outside_vessel_range")
    return {
      kind: "error",
      text: `Solution outside vessel range: ${label} = ${formatG(res.target)} needs ${name} = ${g4(res.solutions[0].value)} ${unit} at ${fixed}; vessel window is ${name} = ${g4(wlo)}–${g4(whi)} ${unit}.`,
    };
  const extra = res.solutions.length > 1 ? " (multiple solutions — see table)" : "";
  return {
    kind: "success",
    text: `Solution: ${name} = ${g4(res.best as number)} ${unit} gives ${label} = ${formatG(res.target)} at ${fixed} (${context.corrLabel})${extra}.`,
  };
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** pandas ``to_csv(index=False)`` for a list of records. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  return [cols.map(csvCell).join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}

/** CSV blob with a UTF-8 BOM so Excel decodes symbols such as ², μ and ° correctly. */
export function csvBlob(rows: Record<string, unknown>[]): Blob {
  return new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" });
}

/** Tab-separated table (header + rows) — pastes as a table into Excel / Word. */
export function toTsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/[\t\n\r]+/g, " "));
  return [cols.join("\t"), ...rows.map((r) => cols.map((c) => cell(r[c])).join("\t"))].join("\n");
}

/** Copy text to the clipboard; falls back to execCommand when the app is served over plain HTTP
 * (navigator.clipboard exists only in secure contexts). */
export async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("Copy failed — your browser blocked clipboard access.");
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Tone = "critical" | "warning" | "ok" | "unknown" | "info";

export interface SolveTile {
  label: string;
  value: string;
  unit?: string;
  tone?: Tone;
  hint?: string;
}

/** Solve-for outcome tiles: the solved variable, the target, the held input and the vessel window. */
export function solveTiles(res: SolveResult, label: string, fixed: { N_rpm: number; V_L: number }): SolveTile[] {
  const solveN = res.solve_for === "N_rpm";
  const unit = solveN ? "RPM" : "L";
  const sig = (x: number) => formatSig(x);
  const [wlo, whi] = res.vessel_range;
  const achieved = res.solutions[0]?.achieved;
  const gives = achieved === null || achieved === undefined ? "" : ` · gives ${sig(achieved)}`;
  const headline: SolveTile =
    res.status === "solved"
      ? { label: solveN ? "Agitation speed N" : "Fill volume V", value: sig(res.best as number), unit, tone: "ok",
          hint: res.solutions.length > 1 ? `${res.solutions.length} solutions (see table)` : `Solution found${gives}` }
      : res.status === "outside_vessel_range"
        ? { label: solveN ? "Agitation speed N" : "Fill volume V", value: sig(res.solutions[0].value), unit,
            tone: "warning", hint: `Outside the vessel window${gives}` }
        : { label: solveN ? "Agitation speed N" : "Fill volume V", value: "No solution", tone: "critical",
            hint: res.achievable_span && res.achievable_span[0] !== null && res.achievable_span[1] !== null
              ? `Achievable ${label}: ${sig(res.achievable_span[0])}–${sig(res.achievable_span[1])}`
              : "Target not reachable" };
  return [
    headline,
    { label: `Target ${label}`, value: formatG(res.target) },
    solveN
      ? { label: "Held: fill volume V", value: formatG(fixed.V_L, 3), unit: "L" }
      : { label: "Held: agitation speed N", value: fixed.N_rpm.toFixed(0), unit: "RPM" },
    { label: "Vessel window", value: `${sig(wlo)}–${sig(whi)}`, unit },
  ];
}

/** Severity of a suspension conclusion (``suspension_state`` / ``particle_suspension_criterion``). */
export function suspensionTone(state: string): Tone {
  if (/^poorly/i.test(state)) return "critical";
  if (/^(partially|just|likely)/i.test(state)) return "warning";
  if (/^(fully|unlikely)/i.test(state)) return "ok";
  return "info";
}

/** Severity of a ``settling_class`` label. */
export function settlingTone(label: string): Tone {
  if (/^(very slow|slow)/i.test(label)) return "ok";
  if (/^moderate/i.test(label)) return "warning";
  if (/^fast/i.test(label)) return "critical";
  return "info";
}

/** Severity of a ``heat_balance_assessment`` label. */
export function heatBalanceTone(balance: string): Tone {
  if (balance.includes("🔴")) return "critical";
  if (balance.includes("⚠️") || /^moderate/i.test(balance)) return "warning";
  if (/^(easily|comfortable|net cooling)/i.test(balance)) return "ok";
  return "info";
}

/** Severity of a mass-transfer screening label (``MT_SCREENING_LABELS``). */
export function transferTone(screening: string): Tone {
  if (/transfer-limited/i.test(screening)) return "critical";
  if (/comparable/i.test(screening)) return "warning";
  if (/exceeds/i.test(screening)) return "ok";
  return "unknown";
}

/** Headline parameters shown as large tiles; the rest are listed smaller. */
export const HYDRO_FEATURED = [
  "Reynolds number",
  "Power per volume",
  "Energy dissipation rate ε̄",
  "Tip speed",
  "Blend time (95%)",
  "Micromixing time t_E",
  "Kolmogorov length η",
];

type RegimeTile = { label: string; value: string; tone: Tone; hint: string };

/** Impeller flow regime from Re (same 10 / 10⁴ bounds as core.sensitivity_rules; HIM Ch. 6). */
export function flowRegime(re: number | null | undefined): RegimeTile {
  const label = "Flow regime (Re 10 / 10⁴)";
  if (re === null || re === undefined || !(re > 0)) return { label, value: "—", tone: "unknown", hint: "Re unavailable" };
  if (re < 10) return { label, value: "Laminar", tone: "critical", hint: "Re < 10 · turbulent correlations not applicable" };
  if (re < 1e4) return { label, value: "Transitional", tone: "warning", hint: "10 ≤ Re < 10⁴ · turbulent correlations extrapolated" };
  return { label, value: "Turbulent", tone: "ok", hint: "Re ≥ 10⁴" };
}

/** Impeller-specific regime: turbulent above Re = 6370 / Np^(1/3) (Grenville & Nienow, HIM Ch. 9). */
export function flowRegimeNp(re: number | null | undefined, np: number | null | undefined): RegimeTile {
  const label = "Flow regime (Np-based)";
  if (re === null || re === undefined || !(re > 0) || np === null || np === undefined || !(np > 0))
    return { label, value: "—", tone: "unknown", hint: "Re or Np unavailable" };
  const reTurb = 6370 / Math.cbrt(np);
  const limit = `Re_turb = 6370/Np^(1/3) = ${formatSig(reTurb)}`;
  if (re < 10) return { label, value: "Laminar", tone: "critical", hint: `Re < 10 · ${limit}` };
  if (re < reTurb) return { label, value: "Transitional", tone: "warning", hint: `Re < ${limit}` };
  return { label, value: "Turbulent", tone: "ok", hint: `Re ≥ ${limit}` };
}

type TableRow = Record<string, unknown>;

export interface VerdictFinding {
  label: string;
  status: string;
  tone: Tone;
}

export interface Verdict {
  tone: Tone;
  title: string;
  findings: VerdictFinding[];
}

const ICONS = /^\s*(🔴|🟡|⚠️|🟢|✅|⚪)\s*/u;
const severity = (t: Tone) => (t === "critical" ? 3 : t === "warning" ? 2 : t === "unknown" ? 1 : 0);

/**
 * Headline of a Vessel Assessment: the worst of the Damköhler regimes, the solids suspension
 * state and the heat balance, with one line per finding.
 *
 * Only the phases selected for the case count: the gas-liquid Damköhler number (reported for the
 * free surface even without a gas phase) and the solid-liquid one are left out unless that
 * phase is part of the process.
 */
export function assessmentVerdict(
  tables: { damkohler: TableRow[]; solids: TableRow[]; heat: TableRow[] },
  { solids, gas }: { solids: boolean; gas: boolean },
): Verdict {
  const findings: VerdictFinding[] = [];
  const phaseOf: Record<string, boolean> = { Da_GL: gas, Da_SL: solids };
  for (const r of tables.damkohler) {
    if (phaseOf[String(r["Damköhler"])] === false) continue;
    const regime = String(r.Regime ?? "");
    const tone: Tone = regime.includes("🔴") ? "critical" : regime.includes("🟡") ? "warning" : regime.includes("🟢") ? "ok" : "info";
    const name = String(r.Type ?? "").replace(/\s*\([^()]*\)\s*$/, "").split(" — ")[0];
    findings.push({ label: name, status: `${regime.replace(ICONS, "")} (${String(r["Damköhler"])} = ${String(r.Value)})`, tone });
  }
  const value = (rows: TableRow[], parameter: string) => String(rows.find((r) => r.Parameter === parameter)?.Value ?? "");
  if (solids) {
    const state = value(tables.solids, "Suspension state");
    if (state) findings.push({ label: "Solids suspension", status: state.split(" - ")[0], tone: suspensionTone(state) });
  }
  const balance = value(tables.heat, "Balance");
  if (balance)
    findings.push({
      label: "Heat removal",
      status: balance.replace(ICONS, "").replace(/\s*\([^()]*\)\s*$/, ""),
      tone: /not assessed/i.test(balance) ? "unknown" : heatBalanceTone(balance),
    });

  const worst = findings.reduce<Tone>((w, f) => (severity(f.tone) > severity(w) ? f.tone : w), "ok");
  const names = (tone: number) => findings.filter((f) => severity(f.tone) === tone).map((f) => f.label.toLowerCase());
  const list = (items: string[]) => items.join(items.length > 2 ? ", " : " and ");
  let title: string;
  if (!findings.length) title = "Hydrodynamic assessment only — no reaction, solids or heat load to judge";
  else if (severity(worst) === 3) title = `Limiting at this operating point: ${list(names(3))}`;
  else if (severity(worst) === 2) title = `Watch: ${list(names(2))}`;
  else if (severity(worst) === 1) title = `Not fully assessed: ${list(names(1))}`;
  else title = "No mixing, suspension or heat-removal limitation at this operating point";
  return { tone: findings.length ? worst : "info", title, findings };
}
