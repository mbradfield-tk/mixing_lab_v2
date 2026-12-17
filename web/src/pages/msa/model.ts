import type { Schemas } from "../../api/client";

export type MsaBody = Schemas["MsaRequest"];
export type MsaResult = Schemas["MsaResult"];
export type MsaOptions = Schemas["MsaOptions"];
export type MsaGate = Schemas["MsaGate"];
export type Location = Schemas["MsaPlant"]["feed_location"];
export type Source = Schemas["MsaPlant"]["phi_source"];
export type AnswerCode = NonNullable<Schemas["MsaAnswer"]["answer"]>;
export type Tone = Schemas["MsaGate"]["kind"];
type CheckStatus = Schemas["MsaCheck"]["status"];

/** One closure-question answer; "" = not yet answered / not set. */
export interface AnswerInput {
  answer: AnswerCode | "";
  confidence: "high" | "medium" | "low" | "";
  rationale: string;
  evidence: string;
  detail: string;
}
export interface RangeInput {
  min: string;
  max: string;
}
export interface ExtraRun {
  system: string;
  variable: string;
  level: string;
  response: string;
}
export interface CatalystRun {
  w: string;
  rObs: string;
}

/** Page inputs: the request sections with numbers kept as typed text. */
export interface Inputs {
  record: {
    project_name: string;
    step_id: string;
    process_version: string;
    record_version: string;
    previous_version: string;
    date: string;
    assessor: string;
    technical_reviewer: string;
  };
  system: { reaction_name: string; fluid: string; T_C: string; rho: string; mu: string };
  triage: {
    operation_type: string;
    dev_phase: string;
    scale_current_L: string;
    scale_target_L: string;
    primary_response: string;
    response_name: string;
    secondary_response: string;
    method: string;
    unit: string;
    meaningful_change: string;
    response_rationale: string;
    phases: string[];
    phase_roles: Record<string, string>;
    phase_notes: string;
    addition_mode: string;
    feed_time_min: string;
    feed_point: string;
    feed_pipe_id_mm: string;
    feed_conc: string;
    rate_class: string;
    rate_data: string;
    answers: Record<string, AnswerInput>;
    solids_notes: string;
    ll_notes: string;
    gas_notes: string;
    supply_mode: string;
    vessel_changes: string[];
    nonstandard_geometry: string[];
    fixed_feed_nozzle: boolean;
    safe_N_rpm: RangeInput;
    safe_feed_time_min: RangeInput;
    safe_T_C: RangeInput;
    safe_P_bar: RangeInput;
    safety_reviewer: string;
    safety_signed_off: boolean;
    chemist_approved: boolean;
    reviewer_approved: boolean;
    approval_times: Record<string, string>;
    gap_owners: Record<string, string>;
  };
  chemistry: {
    reaction_scheme: string;
    side_reactions: string;
    pathway: string;
    step_type: string;
    sampling_point: string;
    quench: string;
    loq: string;
    direction: string;
    baseline_runs: string;
    spec_limit: string;
    spec_fraction_pct: string;
    secondary_responses: string;
    tr_source: NonNullable<Schemas["MsaChemistry"]["tr_source"]>;
    order: string;
    k: string;
    c_a0_mol_L: string;
    half_life_s: string;
    t_r_s: string;
    t_r_low_s: string;
    held_constant: string[];
    held_constant_other: string;
    safe_ranges_agreed: boolean;
    scouting_screen: boolean;
  };
  screen: {
    reactor: string;
    V_L: string;
    D_imp_m: string;
    Np: string;
    centre: NonNullable<Schemas["MsaScreen"]["centre"]>;
    centre_pm_W_kg: string;
    centre_rpm: string;
    n_low_limit_rpm: string;
    low_limit_reason: string;
    n_high_limit_rpm: string;
    high_limit_reason: string;
    feed_volume_mL: string;
    feed_time_min: string;
    baseline_location: Location;
    other_location: Location | "";
    phi_surface: string;
    phi_bulk: string;
    phi_impeller: string;
    phi_source: Source;
    extension_feed_time_min: string;
    responses: Record<string, string>;
    extra_runs: ExtraRun[];
    test_reaction: string;
  };
  timescales: {
    plant_mode: NonNullable<Schemas["MsaPlant"]["mode"]>;
    plant_reactor: string;
    plant_N_rpm: string;
    plant_V_L: string;
    plant_pm_W_kg: string;
    plant_d_over_t: string;
    plant_Po: string;
    plant_feed_location: Location;
    plant_feed_time_min: string;
    plant_feed_volume_L: string;
    plant_feed_pipe_id_mm: string;
    plant_phi: string;
    plant_phi_source: Source;
    plant_u_m_s: string;
    plant_u_source: Source;
    plant_theta95_s: string;
    plant_theta95_source: Source;
    plant_vvm: string;
    plant_kla_1_s: string;
    plant_kla_source: Source;
    lab_feed_pipe_id_mm: string;
    meso_A: string;
    u_ratio_surface: string;
    u_ratio_bulk: string;
    u_ratio_impeller: string;
    L_ratio: string;
    particle: string;
    rho_p: string;
    d50: string;
    loading: string;
    zwietering_S: string;
    gmb_z: string;
    lab_vvm: string;
    lab_kla_1_s: string;
    coalescing: boolean;
    gas_flooding_checked: boolean;
    njsg_slope: string;
    c_star_mol_L: string;
    r_max_mol_L_s: string;
    catalyst_w_kg_m3: string;
    eta_kr_m3_kg_s: string;
    phi_d: string;
    rho_d_kg_m3: string;
    sigma_N_m: string;
    k2_L_mol_s: string;
    c_B_mol_L: string;
    D_A_m2_s: string;
    catalyst_test: CatalystRun[];
    discrepancy_explanation: string;
    support_evidence: string;
  };
  scale_up: {
    worst_N_rpm: string;
    worst_V_L: string;
    worst_feed_time_min: string;
    worst_feed_location: Location | "";
    worst_notes: string;
    justification: string;
    checks: Record<string, boolean>;
    shear_measure: string;
    check_notes: string;
    fit_gap_option: "A" | "B" | "C" | "";
    fit_gap_notes: string;
    change_control_ref: string;
    rescreened: boolean;
  };
  confirmation: {
    criteria_agreed: boolean;
    acceptance_limit: string;
    limiting_mechanism: string;
    N_rpm: string;
    feed_time_min: string;
    feed_location: Location | "";
    response: string;
    deviation_notes: string;
    cpps: string[];
    cpp_notes: string;
    nor_par: string;
    monitoring: string;
    open_risks: string;
    review_accepted: boolean;
    review_date: string;
  };
}

export const BLANK_ANSWER: AnswerInput = { answer: "", confidence: "", rationale: "", evidence: "", detail: "" };
const BLANK_RANGE: RangeInput = { min: "", max: "" };

export const INITIAL: Inputs = {
  record: {
    project_name: "", step_id: "", process_version: "", record_version: "1", previous_version: "", date: "",
    assessor: "", technical_reviewer: "",
  },
  system: { reaction_name: "", fluid: "Water", T_C: "25", rho: "", mu: "" },
  triage: {
    operation_type: "", dev_phase: "", scale_current_L: "", scale_target_L: "", primary_response: "",
    response_name: "", secondary_response: "", method: "", unit: "", meaningful_change: "", response_rationale: "",
    phases: [], phase_roles: {}, phase_notes: "", addition_mode: "", feed_time_min: "", feed_point: "",
    feed_pipe_id_mm: "", feed_conc: "", rate_class: "", rate_data: "", answers: {}, solids_notes: "", ll_notes: "",
    gas_notes: "", supply_mode: "", vessel_changes: [], nonstandard_geometry: [], fixed_feed_nozzle: false,
    safe_N_rpm: BLANK_RANGE, safe_feed_time_min: BLANK_RANGE, safe_T_C: BLANK_RANGE, safe_P_bar: BLANK_RANGE,
    safety_reviewer: "", safety_signed_off: false, chemist_approved: false, reviewer_approved: false,
    approval_times: {}, gap_owners: {},
  },
  chemistry: {
    reaction_scheme: "", side_reactions: "", pathway: "", step_type: "", sampling_point: "", quench: "", loq: "",
    direction: "", baseline_runs: "", spec_limit: "", spec_fraction_pct: "20", secondary_responses: "",
    tr_source: "none", order: "2", k: "", c_a0_mol_L: "", half_life_s: "", t_r_s: "", t_r_low_s: "",
    held_constant: ["Temperature", "Concentrations", "Stoichiometry", "Total amount dosed"], held_constant_other: "",
    safe_ranges_agreed: false, scouting_screen: false,
  },
  screen: {
    reactor: "", V_L: "", D_imp_m: "", Np: "", centre: "default", centre_pm_W_kg: "0.2", centre_rpm: "",
    n_low_limit_rpm: "", low_limit_reason: "", n_high_limit_rpm: "", high_limit_reason: "", feed_volume_mL: "",
    feed_time_min: "", baseline_location: "impeller", other_location: "", phi_surface: "0.1", phi_bulk: "1",
    phi_impeller: "2", phi_source: "correlation", extension_feed_time_min: "", responses: {}, extra_runs: [],
    test_reaction: "",
  },
  timescales: {
    plant_mode: "provisional", plant_reactor: "", plant_N_rpm: "", plant_V_L: "", plant_pm_W_kg: "0.2",
    plant_d_over_t: "0.33", plant_Po: "1.3", plant_feed_location: "surface", plant_feed_time_min: "",
    plant_feed_volume_L: "", plant_feed_pipe_id_mm: "", plant_phi: "", plant_phi_source: "cfd", plant_u_m_s: "",
    plant_u_source: "cfd", plant_theta95_s: "", plant_theta95_source: "measurement", plant_vvm: "",
    plant_kla_1_s: "", plant_kla_source: "measurement", lab_feed_pipe_id_mm: "", meso_A: "1.2",
    u_ratio_surface: "0.05", u_ratio_bulk: "0.15", u_ratio_impeller: "0.5", L_ratio: "0.1", particle: "",
    rho_p: "", d50: "", loading: "", zwietering_S: "5.5", gmb_z: "3", lab_vvm: "", lab_kla_1_s: "",
    coalescing: true, gas_flooding_checked: false, njsg_slope: "0.94", c_star_mol_L: "", r_max_mol_L_s: "",
    catalyst_w_kg_m3: "", eta_kr_m3_kg_s: "", phi_d: "", rho_d_kg_m3: "", sigma_N_m: "", k2_L_mol_s: "",
    c_B_mol_L: "", D_A_m2_s: "", catalyst_test: [], discrepancy_explanation: "", support_evidence: "",
  },
  scale_up: {
    worst_N_rpm: "", worst_V_L: "", worst_feed_time_min: "", worst_feed_location: "", worst_notes: "",
    justification: "", checks: {}, shear_measure: "", check_notes: "", fit_gap_option: "", fit_gap_notes: "",
    change_control_ref: "", rescreened: false,
  },
  confirmation: {
    criteria_agreed: false, acceptance_limit: "", limiting_mechanism: "", N_rpm: "", feed_time_min: "",
    feed_location: "", response: "",
    deviation_notes: "", cpps: [], cpp_notes: "", nor_par: "", monitoring: "", open_risks: "",
    review_accepted: false, review_date: "",
  },
};

/** Typed text -> number; null for blank or unusable text. */
export const num = (v: string): number | null => {
  const t = v.trim();
  if (t === "") return null;
  const x = Number(t);
  return Number.isFinite(x) ? x : null;
};
/** A value that must be greater than 0 (null otherwise, so the request stays valid). */
export const pos = (v: string): number | null => {
  const x = num(v);
  return x !== null && x > 0 ? x : null;
};
/** A value that must not be negative. */
export const nonNeg = (v: string): number | null => {
  const x = num(v);
  return x !== null && x >= 0 ? x : null;
};
const or = (x: number | null, fallback: number) => x ?? fallback;
const range = (r: RangeInput) => ({ min: num(r.min), max: num(r.max) });
/** A fraction in (0, 1); null otherwise. */
const fraction = (v: string) => {
  const x = num(v);
  return x !== null && x > 0 && x < 1 ? x : null;
};

/** Numbers in free text ("0.21, 0.19; 0.23") - the independent baseline runs. */
export function parseRuns(text: string): number[] {
  return text
    .split(/[\s,;]+/)
    .map((t) => (t === "" ? Number.NaN : Number(t)))
    .filter((x) => Number.isFinite(x));
}

/** Request body for ``/msa/assess`` (and the report). Unusable entries are sent as missing. */
export function buildRequest(i: Inputs): MsaBody {
  const { triage: t, chemistry: c, screen: s, timescales: ts, scale_up: su, confirmation: cf } = i;
  const rhoP = pos(ts.rho_p);
  const d50 = pos(ts.d50);
  return {
    record: { ...i.record },
    fluid: {
      name: i.system.fluid || "Water", T_C: or(num(i.system.T_C), 25), P_atm: 1,
      rho_kg_m3: pos(i.system.rho), mu_Pa_s: pos(i.system.mu),
    },
    reaction_name: i.system.reaction_name,
    triage: {
      ...t,
      scale_current_L: nonNeg(t.scale_current_L),
      scale_target_L: nonNeg(t.scale_target_L),
      meaningful_change: nonNeg(t.meaningful_change),
      addition_mode: (t.addition_mode || null) as Schemas["MsaTriage"]["addition_mode"],
      feed_time_min: nonNeg(t.feed_time_min),
      feed_point: (t.feed_point || null) as Schemas["MsaTriage"]["feed_point"],
      feed_pipe_id_mm: nonNeg(t.feed_pipe_id_mm),
      rate_class: (t.rate_class || null) as Schemas["MsaTriage"]["rate_class"],
      supply_mode: (t.supply_mode || null) as Schemas["MsaTriage"]["supply_mode"],
      answers: Object.fromEntries(
        Object.entries(t.answers).map(([code, a]) => [code, { ...a, answer: a.answer || null, confidence: a.confidence || null }]),
      ),
      safe_N_rpm: range(t.safe_N_rpm),
      safe_feed_time_min: range(t.safe_feed_time_min),
      safe_T_C: range(t.safe_T_C),
      safe_P_bar: range(t.safe_P_bar),
    },
    chemistry: {
      ...c,
      loq: nonNeg(c.loq),
      direction: (c.direction || null) as Schemas["MsaChemistry"]["direction"],
      baseline_runs: parseRuns(c.baseline_runs),
      spec_limit: nonNeg(c.spec_limit),
      spec_fraction_pct: nonNeg(c.spec_fraction_pct),
      order: c.order as Schemas["MsaChemistry"]["order"],
      k: or(nonNeg(c.k), 0),
      c_a0_mol_L: or(nonNeg(c.c_a0_mol_L), 0),
      half_life_s: nonNeg(c.half_life_s),
      t_r_s: nonNeg(c.t_r_s),
      t_r_low_s: nonNeg(c.t_r_low_s),
    },
    screen: {
      ...s,
      V_L: pos(s.V_L),
      D_imp_m: pos(s.D_imp_m),
      Np: pos(s.Np),
      centre_pm_W_kg: pos(s.centre_pm_W_kg),
      centre_rpm: pos(s.centre_rpm),
      n_low_limit_rpm: nonNeg(s.n_low_limit_rpm),
      n_high_limit_rpm: nonNeg(s.n_high_limit_rpm),
      feed_volume_mL: nonNeg(s.feed_volume_mL),
      feed_time_min: nonNeg(s.feed_time_min),
      other_location: s.other_location || null,
      phi_surface: or(pos(s.phi_surface), 0.1),
      phi_bulk: or(pos(s.phi_bulk), 1),
      phi_impeller: or(pos(s.phi_impeller), 2),
      extension_feed_time_min: nonNeg(s.extension_feed_time_min),
      responses: Object.fromEntries(Object.entries(s.responses).map(([id, v]) => [id, num(v)])),
      extra_runs: s.extra_runs.map((x) => ({ system: x.system, variable: x.variable, level: x.level, response: num(x.response) })),
    },
    timescales: {
      plant: {
        mode: ts.plant_mode,
        reactor: ts.plant_reactor,
        N_rpm: pos(ts.plant_N_rpm),
        V_L: pos(ts.plant_V_L),
        pm_W_kg: pos(ts.plant_pm_W_kg),
        d_over_t: fraction(ts.plant_d_over_t),
        Po: pos(ts.plant_Po),
        feed_location: ts.plant_feed_location,
        feed_time_min: nonNeg(ts.plant_feed_time_min),
        feed_volume_L: nonNeg(ts.plant_feed_volume_L),
        feed_pipe_id_mm: nonNeg(ts.plant_feed_pipe_id_mm),
        phi: pos(ts.plant_phi),
        phi_source: ts.plant_phi_source,
        u_m_s: pos(ts.plant_u_m_s),
        u_source: ts.plant_u_source,
        theta95_s: pos(ts.plant_theta95_s),
        theta95_source: ts.plant_theta95_source,
        vvm: nonNeg(ts.plant_vvm),
        kla_1_s: pos(ts.plant_kla_1_s),
        kla_source: ts.plant_kla_source,
      },
      lab_feed_pipe_id_mm: nonNeg(ts.lab_feed_pipe_id_mm),
      meso_A: or(pos(ts.meso_A), 1.2),
      u_ratio_surface: or(pos(ts.u_ratio_surface), 0.05),
      u_ratio_bulk: or(pos(ts.u_ratio_bulk), 0.15),
      u_ratio_impeller: or(pos(ts.u_ratio_impeller), 0.5),
      L_ratio: or(pos(ts.L_ratio), 0.1),
      solids:
        rhoP !== null && d50 !== null
          ? {
              rho_p_kg_m3: rhoP, d50_um: d50, sphericity: 1, loading_g_per_100g: or(nonNeg(ts.loading), 5),
              zwietering_S: or(pos(ts.zwietering_S), 5.5), gmb_z: or(pos(ts.gmb_z), 3), clearance_ratio: 0.33,
            }
          : null,
      lab_vvm: nonNeg(ts.lab_vvm),
      lab_kla_1_s: pos(ts.lab_kla_1_s),
      coalescing: ts.coalescing,
      gas_flooding_checked: ts.gas_flooding_checked,
      njsg_slope: or(nonNeg(ts.njsg_slope), 0.94),
      c_star_mol_L: nonNeg(ts.c_star_mol_L),
      r_max_mol_L_s: nonNeg(ts.r_max_mol_L_s),
      catalyst_w_kg_m3: nonNeg(ts.catalyst_w_kg_m3),
      eta_kr_m3_kg_s: nonNeg(ts.eta_kr_m3_kg_s),
      phi_d: fraction(ts.phi_d),
      rho_d_kg_m3: nonNeg(ts.rho_d_kg_m3),
      sigma_N_m: nonNeg(ts.sigma_N_m),
      k2_L_mol_s: nonNeg(ts.k2_L_mol_s),
      c_B_mol_L: nonNeg(ts.c_B_mol_L),
      D_A_m2_s: nonNeg(ts.D_A_m2_s),
      catalyst_test: ts.catalyst_test.map((r) => ({ w_kg_m3: num(r.w), R_obs_mol_L_s: num(r.rObs) })),
      discrepancy_explanation: ts.discrepancy_explanation,
      support_evidence: ts.support_evidence,
    },
    scale_up: {
      worst: {
        N_rpm: pos(su.worst_N_rpm),
        V_L: pos(su.worst_V_L),
        feed_time_min: pos(su.worst_feed_time_min),
        feed_location: su.worst_feed_location || null,
        notes: su.worst_notes,
      },
      justification: su.justification,
      checks: su.checks,
      shear_measure: su.shear_measure,
      check_notes: su.check_notes,
      fit_gap_option: su.fit_gap_option || null,
      fit_gap_notes: su.fit_gap_notes,
      change_control_ref: su.change_control_ref,
      rescreened: su.rescreened,
    },
    confirmation: {
      ...cf,
      acceptance_limit: num(cf.acceptance_limit),
      N_rpm: pos(cf.N_rpm),
      feed_time_min: pos(cf.feed_time_min),
      feed_location: cf.feed_location || null,
      response: num(cf.response),
    },
  };
}

/** ``defaults`` overlaid, level by level, with the same-typed fields of ``raw`` (a case file). */
export function mergeDeep<T>(defaults: T, raw: unknown): T {
  if (Array.isArray(defaults)) return (Array.isArray(raw) ? raw : defaults) as T;
  if (defaults === null || typeof defaults !== "object") {
    return (raw !== null && raw !== undefined && typeof raw === typeof defaults ? raw : defaults) as T;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaults;
  const src = raw as Record<string, unknown>;
  const base = defaults as Record<string, unknown>;
  // An open map (answers, responses, gap owners, checks) has no fixed keys: take the file's entries.
  if (Object.keys(base).length === 0) return { ...src } as T;
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(base)) out[k] = k in src ? mergeDeep(d, src[k]) : d;
  return out as T;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Local calendar date, YYYY-MM-DD. */
export const localDate = (d = new Date()): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local date and time to the minute, YYYY-MM-DD HH:MM. */
export const localStamp = (d = new Date()): string => `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

type Approval = "chemist_approved" | "reviewer_approved" | "safety_signed_off";

/** Triage patch for an approval switch: the approval and the time it was given (cleared when withdrawn). */
export function approve(t: Inputs["triage"], key: Approval, on: boolean, now: string): Partial<Inputs["triage"]> {
  const times = { ...t.approval_times };
  if (on) times[key] = now;
  else delete times[key];
  return { [key]: on, approval_times: times };
}

/** New record version for a re-assessment: linked to the previous one, approvals cleared. */
export function nextVersion(i: Inputs, today: string): Inputs {
  const current = i.record.record_version.trim() || "1";
  const n = Number(current);
  return {
    ...i,
    record: {
      ...i.record, record_version: Number.isInteger(n) ? String(n + 1) : `${current}.1`, previous_version: current,
      date: today,
    },
    triage: {
      ...i.triage, chemist_approved: false, reviewer_approved: false, safety_signed_off: false, approval_times: {},
    },
    chemistry: { ...i.chemistry, safe_ranges_agreed: false },
    confirmation: { ...i.confirmation, criteria_agreed: false, review_accepted: false, review_date: "" },
  };
}

const CHECK_TONE: Record<CheckStatus, Tone> = { pass: "ok", fail: "critical", pending: "unknown", na: "info" };
const CHECK_LABEL: Record<CheckStatus, string> = { pass: "Met", fail: "Not met", pending: "Open", na: "N/A" };
export const checkTone = (status: CheckStatus): Tone => CHECK_TONE[status];
export const checkLabel = (status: CheckStatus): string => CHECK_LABEL[status];

const GATE_LABEL: Record<MsaGate["status"], string> = {
  incomplete: "Incomplete", review: "Review required", pending: "Open", fail: "Not passed", proceed: "Passed",
  exit: "Exit", na: "Not required",
};
export const gateLabel = (status: MsaGate["status"]): string => GATE_LABEL[status];
const GATE_STATUS_TONE: Record<MsaGate["status"], Tone> = {
  incomplete: "unknown", review: "warning", pending: "unknown", fail: "critical", proceed: "ok", exit: "ok", na: "info",
};
/** Tone of a gate's status (passed, open, not passed), independent of what the stage found. */
export const gateStatusTone = (status: MsaGate["status"]): Tone => GATE_STATUS_TONE[status];
/** True once a gate no longer holds the workflow up. */
export const gateClosed = (gate: MsaGate): boolean => ["proceed", "exit", "na"].includes(gate.status);
/** Banner tone of a gate: an open gate is neutral, whatever the severity of its content. */
export const gateTone = (gate: MsaGate): Tone =>
  gate.status === "pending" || gate.status === "incomplete" ? "unknown" : gate.kind;

export const VARIABLE_LABEL: Record<Schemas["MsaVariable"]["status"], string> = {
  response: "Response observed", no_response: "No response", inconclusive: "Inconclusive", pending: "Not yet run",
};

/** Da bands of Table 8-2 for the log scale. */
export const DA_ZONES: { to: number; label: string; tone: Tone }[] = [
  { to: 0.1, label: "Not limited", tone: "ok" },
  { to: 10, label: "Transitional / sensitive", tone: "warning" },
  { to: 1000, label: "Transport-controlled", tone: "critical" },
];

/** Blocks of the triage form that the phase selection hides (stored as N/A by phase selection). */
export function hiddenBlocks(phases: string[]): Set<string> {
  const has = (...p: string[]) => p.some((x) => phases.includes(x));
  const hidden = new Set<string>();
  if (!has("solid_liquid", "gas_liquid_solid", "unknown")) hidden.add("H");
  if (!has("liquid_liquid", "unknown")) hidden.add("I");
  if (!has("gas_liquid", "gas_liquid_solid", "unknown")) hidden.add("J");
  return hidden;
}

const A = (answer: AnswerCode, extra: Partial<AnswerInput> = {}): AnswerInput => ({
  ...BLANK_ANSWER, answer, confidence: "high", ...extra,
});

/**
 * The worked example of the protocol (Table 4-2, hypothetical values): N-acylation with an
 * over-acylation impurity, 1 L lab reactor (D = 0.06 m, Po = 1.3), 2000 L plant vessel with a fixed
 * surface nozzle. ``reactor`` is the laboratory vessel record used for its speed range.
 */
export function workedExample(reactor: string): Inputs {
  return {
    ...INITIAL,
    record: {
      ...INITIAL.record, project_name: "Worked example", step_id: "N-acylation", process_version: "1",
      assessor: "Process chemist", technical_reviewer: "Technical reviewer",
    },
    system: { reaction_name: "", fluid: "Water", T_C: "0", rho: "890", mu: "0.00055" },
    triage: {
      ...INITIAL.triage,
      operation_type: "reaction", dev_phase: "kilo_lab", scale_current_L: "1", scale_target_L: "2000",
      primary_response: "impurity", response_name: "Imide S (RRT 1.32)", method: "HPLC area % relative to R",
      unit: "%", meaningful_change: "0.06", response_rationale: "3s and 20 % of the 0.30 % limit",
      phases: ["single_liquid"], addition_mode: "gradual", feed_time_min: "60", feed_point: "impeller",
      feed_pipe_id_mm: "2", feed_conc: "1.05 equiv B in THF", rate_class: "seconds",
      rate_data: "Heat flow follows dosing; no accumulation",
      answers: {
        comp_consecutive: A("yes", { detail: "bis-acylated (imide) impurity S", evidence: "spiking study" }),
        comp_parallel: A("no", { rationale: "Dry THF; hydrolysis of B not observed" }),
        local_pH: A("no", { rationale: "Triethylamine in excess throughout" }),
        other_competition: A("no", { rationale: "None found in fate-and-purge work" }),
        local_supersat: A("no", { rationale: "Homogeneous throughout the addition" }),
        local_temp: A("no", { rationale: "Dosing-controlled, small adiabatic rise" }),
        local_conc_other: A("no", { rationale: "None known" }),
        change_affects_response: A("yes", { detail: "Plant has a fixed surface feed nozzle" }),
        prior_effect: A("no", { rationale: "Not varied so far" }),
        batch_variability: A("no", { rationale: "Three consistent lab batches" }),
        safety_flag: A("no", { rationale: "All changes within equipment limits" }),
        accumulation: A("no", { rationale: "No accumulation in reaction calorimetry" }),
      },
      vessel_changes: ["Vessel", "Feed nozzle"], nonstandard_geometry: ["Glass-lined"], fixed_feed_nozzle: true,
      safe_N_rpm: { min: "150", max: "800" }, safe_feed_time_min: { min: "15", max: "240" },
      safe_T_C: { min: "-5", max: "5" }, chemist_approved: true,
    },
    chemistry: {
      ...INITIAL.chemistry,
      reaction_scheme: "A + B → R (N-acylation of amine A with acid chloride B)",
      side_reactions: "R + B → S (bis-acylated imide); hydrolysis of B by residual water",
      pathway: "S forms only where B is in local excess over A", step_type: "consecutive",
      sampling_point: "5 min after end of addition", quench: "into MeOH", loq: "0.02",
      baseline_runs: "0.21, 0.19, 0.23", spec_limit: "0.30", spec_fraction_pct: "20",
      secondary_responses: "Yield, heat-flow profile", tr_source: "calorimetry", t_r_s: "0.1",
      safe_ranges_agreed: true,
    },
    screen: {
      ...INITIAL.screen,
      reactor, V_L: "1", D_imp_m: "0.06", Np: "1.3", feed_volume_mL: "100", feed_time_min: "60",
      responses: { "2": "0.42", "3": "0.12", "4": "0.33", "5": "0.20", "6": "0.38" },
    },
    timescales: {
      ...INITIAL.timescales,
      plant_V_L: "2000", plant_feed_location: "surface", plant_feed_time_min: "60", plant_feed_volume_L: "200",
      plant_feed_pipe_id_mm: "25",
    },
  };
}
