import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { api, postForFile, unwrap, type Schemas } from "../api/client";
import type { Row } from "../api/tables";
import { CaseBar } from "../components/CaseBar";
import { Chart } from "../components/Chart";
import { NumberField, Segmented, SelectField, Switch } from "../components/Form";
import { Fader, InstrumentPanel, Knob, Selector, Setpoint } from "../components/Instrument";
import {
  Pill, StatGrid, TableDetails, VerdictBanner, statsFromRows, stripIcon, toneOf, type Stat,
} from "../components/Insights";
import { MultiSelect } from "../components/MultiSelect";
import { NoticeBar, useNotice } from "../components/Notice";
import { PropertyTable } from "../components/PropertyTable";
import { symNode } from "../components/Sym";
import { Card, ErrorNote, MenuIcon, PageLink, PageTitle } from "../components/ui";
import { VesselSchematic, type Drawing } from "../components/VesselSchematic";
import { VesselViewer, type VesselMedia } from "../components/VesselViewer";
import { formatG, tidyNumber } from "../format";
import { useDebounced, useSequence } from "../hooks";
import { mergeKnown, usePageRef, usePageState, type CaseFile } from "../state/pageState";
import {
  HYDRO_FEATURED, INITIAL, LOADING_BASES, asOrder, assessmentVerdict, autoTrxn, buildFilling, buildRequest, buildTemperature, defaultDose,
  downloadBlob, feedRateMlMin, fillingRows, fillingTiles, flowRegime, flowRegimeNp, fromG100, heatBalanceTone, isDamkohler, jacketDataMissing,
  kineticModel, loadingUnit,
  settlingTone, sliderStep, solidsVolPct, solveMessage, solveTiles, suspensionTone, switchBasis, temperatureTiles, toG100,
  transferTone, type FillingRequest, type FillingResult, type Inputs, type LoadingBasis, type PointRequest, type SolveResult,
  type TemperatureRequest, type TemperatureResult,
} from "./assessment/model";

const FILLING_GROUPS: [string, string][] = [
  ["fluid", "Fill level & blended fluid properties"],
  ["hydrodynamics", "Hydrodynamics"],
  ["mass_transfer", "Mass transfer & suspension"],
  ["damkohler", "Damköhler numbers"],
  ["heat", "Heat transfer"],
];

type Figures = Schemas["ChartResult"]["figures"];
interface Filling {
  request: FillingRequest;
  result: FillingResult;
  figures: Figures;
  caption: string;
}
interface Temperature {
  request: TemperatureRequest;
  result: TemperatureResult;
  figures: Figures;
}

type Tables = Schemas["AssessmentTables"];
type OptionItem = Schemas["OptionItem"];

const DEFAULT_VESSEL = "TMA EasyMax-102";
const LITERATURE: OptionItem = { code: "Literature", label: "Empirical (literature)" };

const num = (v: unknown, fallback: number) => {
  const x = v === null || v === undefined || v === "" ? Number.NaN : Number(v);
  return Number.isFinite(x) ? x : fallback;
};

/** "Macromixing (bulk blending)" -> "Macromixing". */
const stripParen = (s: string) => s.replace(/\s*\([^()]*\)\s*$/, "");

/** "Not limiting - very slow settling ..." -> ["Not limiting", "very slow settling ..."]. */
const splitStatus = (s: string): [string, string] => {
  const [head, ...rest] = stripParen(stripIcon(s)).split(" - ");
  return [head, rest.join(" - ")];
};

const valueOf = (rows: Row[], parameter: string) => rows.find((r) => r.Parameter === parameter)?.Value ?? "—";

/** Parameter/Value/Units rows as cells, colouring the row named ``statusRow`` with ``tone``. */
function toned(rows: Row[], statusRow: string, tone: (v: string) => Stat["tone"]): Stat[] {
  return statsFromRows(rows).map((s, i) =>
    rows[i].Parameter === statusRow
      ? { ...s, value: stripParen(stripIcon(String(s.value))), tone: tone(String(s.value)), wide: true }
      : s,
  );
}

/** Results-sheet abbreviations; the full parameter name is kept as the cell tooltip. */
const ABBREV: Record<string, string> = {
  "Reynolds number": "Re",
  "Flow regime (Re 10 / 10⁴)": "Regime (Re)",
  "Flow regime (Np-based)": "Regime (Np)",
  Power: "P",
  "Impellers in power draw": "Impellers",
  "Power per volume": "P/V",
  "Energy dissipation rate ε̄": "ε̄",
  "Tip speed": "v_tip",
  "Blend time (95%)": "t_95",
  "Micromixing time t_E": "t_E",
  "Kolmogorov length η": "η",
  "Circulation time": "t_c",
  "Average shear rate": "γ̇ (avg)",
  "Maximum shear rate": "γ̇ (max)",
  Torque: "τ",
  "Froude number": "Fr",
  "Free-surface kLa (Lamont–Scott)": "kLa_surface",
  "Upper impeller submergence H_sub": "H_sub",
  "Upper impeller diameter D": "D_upper",
  "N_min drawdown": "N_min",
  "Operating speed N": "N",
  "Drawdown state": "Drawdown",
  "Drawdown kLa (Dynochem, power only) A·ε^b": "kLa_dd (P)",
  "Drawdown kLa (Dynochem, power + submergence) C·ε^d·(H/D)^e": "kLa_dd (P, H/D)",
  "Drawdown mass-transfer rate kLa_c·V_L·C*": "Rate",
  "Gas required N_mol = V_L·C*": "N_mol",
  "Time for mass transfer t_mt": "t_mt",
  "Minimum gas supply Q_g,min": "Q_{g,min}",
  "N_js (Zwietering)": "N_js (Zw)",
  "N/N_js criterion": "N/N_js",
  "Settling velocity v_t": "v_t",
  "Settling class": "Settling",
  "Suspension state": "Suspension",
  "Solid-liquid k_SL": "k_SL",
  "Solid-liquid kLa_SL": "kLa_SL",
  "Heat generation Q_gen": "Q_gen",
  "Feed sensible heat Q_feed": "Q_feed",
  "Net heat load Q_gen + Q_feed": "Q_load",
  "Coolant (HTF)": "HTF",
  "Jacket-side h_o": "h_o",
  "Overall U": "U",
  "Jacket area A": "A",
  "Overall UA": "UA",
  "Specific sUA (UA / working volume)": "sUA",
  "Cooling capacity Q_cool": "Q_cool",
};

/** Short label for a results cell: the ABBREV entry, else the name with "Zwietering" shortened. */
function abbreviate(label: string): string {
  return ABBREV[label] ?? label.replace("Zwietering", "Zw");
}

/** "Gas-liquid (free surface, Lamont–Scott)" -> "G–L (free surface)". */
function shortPath(path: string): string {
  return path
    .replace(/^Gas-liquid/, "G–L")
    .replace(/^Solid-liquid/, "S–L")
    .replace(/, (Lamont–Scott|Dynochem|van 't Riet)\)$/, ")");
}

/** Table rows with a Symbol column (the results-sheet abbreviation) after the name column ``key``. */
function withSymbols(rows: Row[], key = "Parameter", short: (name: string) => string = abbreviate): Row[] {
  return rows.map(({ [key]: name, ...rest }) => ({ [key]: name, Symbol: short(String(name ?? "")), ...rest }));
}

type SheetItem = Stat & { title?: string };

interface SheetGroup {
  title: string;
  items: SheetItem[];
  note?: ReactNode;
}

/** Results grouped by category in the Vessels spec-sheet style: label over value, several cells per row. */
function ResultSheet({ groups }: { groups: SheetGroup[] }) {
  // Abbreviation -> full name of every abbreviated label shown, for the legend.
  const legend = [
    ...new Map(
      groups
        .flatMap((g) => g.items)
        .map((s): [string, string] => {
          const full = typeof s.label === "string" ? s.label : "";
          return [full ? abbreviate(full) : "", s.title ?? full];
        })
        .filter(([short, full]) => short && short !== full),
    ),
  ];
  return (
    <section className="spec-panel result-sheet" aria-label="Assessment results">
      {groups.map((g) => (
        <section key={g.title} className="spec-group">
          <h4>{g.title}</h4>
          <div className="spec-body">
            {g.items.length > 0 && (
              <dl>
                {g.items.map((s, i) => {
                  const full = typeof s.label === "string" ? s.label : "";
                  const short = full ? abbreviate(full) : s.label;
                  return (
                    <div
                      key={i}
                      className={s.wide ? "wide" : undefined}
                      title={s.title ?? (short !== full ? full : undefined)}
                    >
                      <dt>{symNode(short)}</dt>
                      <dd className={s.tone && s.tone !== "info" ? `tone-${s.tone}` : undefined}>
                        {symNode(tidyNumber(s.value))}
                        {s.unit && s.unit !== "–" && <span className="spec-unit"> {s.unit}</span>}
                      </dd>
                      {s.hint && <dd className="spec-hint">{symNode(s.hint)}</dd>}
                    </div>
                  );
                })}
              </dl>
            )}
            {g.note}
          </div>
        </section>
      ))}
      {legend.length > 0 && (
        <details className="sheet-legend">
          <summary>Symbols used in this table</summary>
          <dl>
            {legend.map(([short, full]) => (
              <div key={short}>
                <dt>{symNode(short)}</dt>
                <dd>{symNode(full)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

function AssessmentInsights({ t, solids, gas, stale }: { t: Tables; solids: boolean; gas: boolean; stale: boolean }) {
  const hydro = statsFromRows(t.hydro);
  const featured = HYDRO_FEATURED.map((n) => hydro.find((s) => s.label === n)).filter((s): s is Stat => !!s);
  const rest = hydro.filter((s) => !featured.includes(s));
  featured.splice(
    featured.findIndex((s) => s.label === "Reynolds number") + 1,
    0,
    flowRegime(t.point.Re),
    flowRegimeNp(t.point.Re, t.point.Np),
  );
  const reaction = t.damkohler.length > 0;
  const groups: SheetGroup[] = [
    {
      title: "Mixing sensitivity",
      items: t.damkohler.map((r) => {
        const regime = String(r.Regime ?? "");
        return {
          label: String(r["Damköhler"]),
          title: String(r.Type),
          value: String(r.Value),
          tone: toneOf(regime),
          hint: stripIcon(regime),
        };
      }),
      note: reaction ? (
        <>
          <p className="muted">Da &lt; 0.1 mixing-insensitive · 0.1–1 transitional · &gt; 1 mixing-limited.</p>
          <TableDetails rows={t.damkohler} csvName="vessel_assessment_damkohler.csv" stale={stale} />
        </>
      ) : (
        <p className="muted">No reaction selected — Damköhler numbers do not apply (hydrodynamic assessment).</p>
      ),
    },
    {
      title: "Hydrodynamics",
      items: [...featured, ...rest],
      note: (
        <>
          {t.applicability && (
            <details>
              <summary>Correlation applicability</summary>
              {md(t.applicability)}
            </details>
          )}
          <TableDetails rows={withSymbols(t.hydro)} csvName="vessel_assessment_hydrodynamics.csv" stale={stale} />
        </>
      ),
    },
  ];
  if (t.mass_transfer.length > 0)
    groups.push({
      title: "Mass transfer vs reaction demand",
      items: t.mass_transfer.map((r) => {
        const screening = String(r.Screening ?? "");
        return {
          label: shortPath(String(r["Transfer path"])),
          title: String(r["Transfer path"]),
          value: `${String(r["Capacity / demand"])}×`,
          tone: transferTone(screening),
          hint: `${screening} · kLa ${String(r["kLa (1/s)"])} 1/s vs 1/t_rxn ${String(r["Demand 1/t_rxn (1/s)"])} 1/s`,
          wide: true,
        };
      }),
      note: (
        <>
          <p className="muted">
            Rough screen: kLa / (1/t<sub>rxn</sub>). Confirm with solubility and driving-force data.
          </p>
          <TableDetails rows={withSymbols(t.mass_transfer, "Transfer path", shortPath)} csvName="vessel_assessment_mass_transfer.csv" stale={stale} />
        </>
      ),
    });
  if ((t.gas ?? []).length > 0)
    groups.push({
      title: "Headspace gas drawdown",
      items: statsFromRows(t.gas ?? []).map((s) =>
        s.label === "Drawdown state"
          ? { ...s, wide: true, tone: String(s.value).startsWith("Drawing") ? "ok" : "caution" }
          : s,
      ),
      note: (
        <>
          <p className="muted">
            Dynochem: no gas is drawn down below N<sub>min</sub> = (Fr·g·H<sub>sub</sub>/D²)<sup>0.5</sup>. The drawdown
            kLa is separate from the free-surface kLa (Lamont–Scott) under Hydrodynamics. Estimates only — measure
            N<sub>min</sub> and kLa in the vessel where possible.
          </p>
          <TableDetails rows={withSymbols(t.gas ?? [])} csvName="vessel_assessment_gas_drawdown.csv" stale={stale} />
        </>
      ),
    });
  if (solids)
    groups.push({
      title: "Solids suspension & dissolution",
      items: statsFromRows(t.solids).map((s) => {
        if (s.label === "Suspension state" || s.label === "N/N_js criterion") {
          const [head, detail] = splitStatus(String(s.value));
          return { ...s, value: head, hint: detail || undefined, tone: suspensionTone(String(s.value)), wide: true };
        }
        if (s.label === "Settling class") return { ...s, tone: settlingTone(String(s.value)), wide: true };
        if (s.label === "N / N_js" || String(s.label).startsWith("N_js (design"))
          return { ...s, tone: suspensionTone(String(valueOf(t.solids, "N/N_js criterion"))) };
        return s;
      }),
      note: (
        <>
          <p className="muted">
            N_js is the higher of the Zwietering and GMB predictions. N ≥ N_js decides first; below N_js the settling
            velocity is weighed: slow-settling solids (v_t &lt; 3 mm/s) suspend more easily than the correlations predict, and
            below 0.5 mm/s poor suspension is unlikely to limit (a settled bed still needs a minimum speed to lift off).
          </p>
          <TableDetails rows={withSymbols(t.solids)} csvName="vessel_assessment_solids.csv" stale={stale} />
        </>
      ),
    });
  groups.push({
    title: "Heat balance",
    items: t.heat.length > 0 ? toned(t.heat, "Balance", heatBalanceTone) : [],
    note:
      t.heat.length > 0 ? (
        <>
          {t.point.jacket_data_missing && (
            <p className="stale-note">
              ⚠️ U, the cooling capacity and the temperature profile are not calculated: enter the{" "}
              {t.point.jacket_data_missing} under <em>Vessel geometry and wall</em> in section 1. Nothing is assumed in its
              place.
            </p>
          )}
          <TableDetails rows={withSymbols(t.heat)} csvName="vessel_assessment_heat_balance.csv" stale={stale} />
        </>
      ) : (
        <p className="muted">
          No heat load. Enter ΔH<sub>rxn</sub> (Section 4) or a dosing temperature different from the process temperature
          (Section 3).
        </p>
      ),
  });
  const verdict = assessmentVerdict(t, { solids, gas });
  return (
    <>
      <VerdictBanner tone={verdict.tone} eyebrow="At this operating point" title={verdict.title}>
        {verdict.findings.length > 0 && (
          <ul className="verdict-findings">
            {verdict.findings.map((f) => (
              <li key={f.label}>
                <Pill tone={f.tone}>{f.label}</Pill> {symNode(f.status)}
              </li>
            ))}
          </ul>
        )}
      </VerdictBanner>
      <ResultSheet groups={groups} />
    </>
  );
}

function RateLaw({ order }: { order: string }) {
  const o = order.trim();
  return (
    <span className="rate-law">
      <i>r</i> = <i>k</i>{" "}
      {o === "1" || o === "pseudo-1" ? (
        <>
          <i>C</i>
          <sub>A</sub>
        </>
      ) : o === "2" || o === "pseudo-2" ? (
        <>
          <i>C</i>
          <sub>A</sub> <i>C</i>
          <sub>B</sub>
        </>
      ) : (
        <>
          <i>f</i>(<i>C</i>)
        </>
      )}
    </span>
  );
}

const md = (text: string) => <ReactMarkdown>{text}</ReactMarkdown>;

function TemperatureProfile({ temp, stale }: { temp: Temperature; stale: boolean }) {
  const r = temp.result;
  const reaction = r.Q_rxn_total_kJ !== 0;
  return (
    <Card title="Temperature Profile">
      {r.scenario === "dosed" ? (
        <p>
          <strong>Dosed</strong> over {formatG(r.time_min[r.time_min.length - 1], 3)} min
          {reaction ? ": heat is released as the co-reagent is dosed and reacts." : ", without reaction heat."} Includes the
          feed&apos;s sensible heat and the jacket duty, which grows as the vessel fills.
        </p>
      ) : (
        <p>
          <strong>Batch</strong>: all reagent reacts to 99% conversion against the jacket duty (as on the{" "}
          <PageLink pageKey="Heat_Transfer" /> page; no activation energy).
        </p>
      )}
      <p className="muted">
        <em>No-cooling end temperature</em>: the final temperature if the jacket removed no heat.
      </p>
      {stale && <p className="stale-note">⚠️ Inputs changed since the simulation — updating…</p>}
      <StatGrid size="sm" stats={temperatureTiles(r)} />
      <Chart figure={temp.figures.temperature} />
    </Card>
  );
}

function FillingDynamics({ filling, stale }: { filling: Filling; stale: boolean }) {
  const rows = fillingRows(filling.result);
  return (
    <Card title="Filling Dynamics">
      <p>
        Parameters at {filling.request.n_steps} steps as the vessel fills at constant speed (liquid = blend of the initial and
        dosed fluids).
      </p>
      {stale && <p className="stale-note">⚠️ Inputs changed since the simulation — updating…</p>}
      {md(filling.caption)}
      <StatGrid size="sm" stats={fillingTiles(filling.result)} />
      {FILLING_GROUPS.filter(([g]) => filling.figures[g]).map(([g, title]) => (
        <section key={g}>
          <h3>{title}</h3>
          <Chart figure={filling.figures[g]} />
        </section>
      ))}
      <TableDetails rows={rows} csvName="vessel_assessment_filling_dynamics.csv" stale={stale} summary="Show data table" />
    </Card>
  );
}

export function VesselAssessment() {
  const { notice, setNotice, run } = useNotice();
  const [inputs, setInputs] = usePageState<Inputs>("inputs", INITIAL);
  const set = (patch: Partial<Inputs>) => setInputs((i) => ({ ...i, ...patch }));
  const [corrSources, setCorrSources] = usePageState<OptionItem[]>("corrSources", [LITERATURE]);
  const [corrStatus, setCorrStatus] = usePageState("corrStatus", "");
  const [rxnInfo, setRxnInfo] = usePageState<{ model: string; scheme: string } | null>("rxnInfo", null);
  const [fluidLibrary, setFluidLibrary] = usePageState("fluidLibrary", true);
  const [fluidNote, setFluidNote] = usePageState("fluidNote", "");
  const [ranges, setRanges] = usePageState<{ N: [number, number]; V: [number, number] } | null>("ranges", null);

  const options = useQuery({
    queryKey: ["options"],
    queryFn: async () => unwrap(await api.GET("/api/v1/options")),
  });
  const parameters = useQuery({
    queryKey: ["assessment-parameters"],
    queryFn: async () => unwrap(await api.GET("/api/v1/assessment/parameters")),
    staleTime: Infinity,
  });
  const htOptions = useQuery({
    queryKey: ["heat-transfer-options"],
    queryFn: async () => unwrap(await api.GET("/api/v1/heat-transfer/options")),
    staleTime: Infinity,
  });
  const htmList = Object.keys(htOptions.data?.media ?? {});
  const wallMaterials = Object.keys(htOptions.data?.wall_materials ?? {});
  const liningMaterials = Object.keys(htOptions.data?.linings ?? {});
  const typicalLining = htOptions.data?.linings[inputs.liningMaterial]?.[1];
  const liningHint = typicalLining ? `typically ${typicalLining} mm` : undefined;
  // U is only needed when there is heat to remove (reaction heat, or a feed at another temperature).
  const jacketNeeded =
    (inputs.reactionSource !== "none" && Number(inputs.dH) !== 0) || (inputs.fed && inputs.feedT !== inputs.T);
  const jacketMissing = jacketDataMissing(inputs);
  const geometryIncomplete =
    !!inputs.reactor &&
    (inputs.dTank.trim() === "" || inputs.dImp.trim() === "" || (jacketNeeded && jacketMissing.length > 0));
  // Opens itself when something is missing and then stays open while the user completes it
  // (closing only on the user's toggle, or for the next vessel if that one is complete).
  const [geometryOpen, setGeometryOpen] = useState(false);
  useEffect(() => {
    if (geometryIncomplete) setGeometryOpen(true);
  }, [geometryIncomplete]);
  useEffect(() => {
    setGeometryOpen(geometryIncomplete);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputs.reactor]);
  // Default the coolant once only: "" is also the "Typical jacket" choice, which must survive
  // leaving and returning to the page.
  const htmDefaulted = usePageRef("htmDefaulted", false);
  useEffect(() => {
    if (!htmList.length || htmDefaulted.current) return;
    htmDefaulted.current = true;
    if (!inputs.htm) set({ htm: htmList.includes("Water") ? "Water" : htmList[0] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [htOptions.data]);
  const labelOf = useMemo(
    () => new Map((parameters.data ?? []).map((p) => [p.field, p.label])),
    [parameters.data],
  );
  const enums = options.data?.enums ?? {};
  const rxnOn = inputs.reactionSource !== "none";
  const reactionList =
    (inputs.reactionSource === "classes"
      ? options.data?.reaction_classes
      : rxnOn
        ? options.data?.reactions_measured
        : []) ?? [];

  // --- loaders (each mirrors a Taipy on_change handler) -----------------------
  const begin = useSequence();
  // ``imported`` (a case file's inputs) is applied in the same update as the vessel's ranges:
  // the knob / fader clamp to the range on screen, so applying it earlier would clamp the
  // imported speed and volume to the previously selected vessel.
  // ``recordWall``: take the jacket wall data from the vessel record (a case file saved before
  // the wall inputs existed has none).
  async function loadVessel(name: string, keepInputs = false, imported?: Inputs, recordWall = false) {
    const latest = begin("vessel");
    const d = unwrap(await api.GET("/api/v1/assessment/vessel-defaults/{name}", { params: { path: { name } } }));
    if (!latest()) return;
    const sources = d.corr_sources.length ? d.corr_sources : [LITERATURE];
    const wall = {
      wallMaterial: d.wall_material,
      wallThickness: d.wall_thickness_mm == null ? "" : String(d.wall_thickness_mm),
      lined: d.lined,
      liningMaterial: d.lining_material,
      liningThickness: d.lining_thickness_mm == null ? "" : String(d.lining_thickness_mm),
    };
    if (keepInputs)
      setInputs((current) => {
        const i = imported ?? current;
        return { ...i, ...(recordWall ? wall : {}), corr: sources.some((s) => s.code === i.corr) ? i.corr : sources[0].code };
      });
    else
      setInputs((i) => ({
        ...i,
        reactor: name,
        // Blank (never a default) when the vessel record has no value: the user is prompted.
        dTank: d.D_tank_m == null ? "" : String(d.D_tank_m),
        dImp: d.D_imp_m == null ? "" : String(d.D_imp_m),
        N: String(d.N_rpm),
        V: String(d.V_L),
        Np: String(d.Np),
        Nq: String(d.Nq),
        ...wall,
        dosingAmount: String(defaultDose(d.V_L, d.V_L_range[1])),
        corr: sources.some((s) => s.code === i.corr) ? i.corr : sources[0].code,
      }));
    setRanges({ N: [d.N_rpm_range[0], d.N_rpm_range[1]], V: [d.V_L_range[0], d.V_L_range[1]] });
    setCorrSources(sources);
    setCorrStatus(d.corr_status);
  }

  async function fluidProps(name: string, T: string, P: string) {
    return unwrap(
      await api.GET("/api/v1/fluids/properties", {
        params: { query: { name, T_C: num(T, 25), P_atm: num(P, 1) } },
      }),
    );
  }

  function applyFluid(f: Schemas["FluidProperties"]) {
    set({
      fluid: f.name,
      rho: String(f.rho_kg_m3),
      mu: String(f.mu_Pa_s),
      dmol: String(f.D_mol_m2_s),
      sigma: String(f.surface_tension_N_m),
    });
    setFluidLibrary(f.library);
    setFluidNote(f.note);
  }

  async function loadFluid(name: string) {
    const latest = begin("fluid");
    const f = await fluidProps(name, inputs.T, inputs.P);
    if (latest()) applyFluid(f);
  }

  async function loadReaction(name: string, switchFluid: boolean) {
    if (!name) return;
    const latest = begin("reaction");
    const r = unwrap(await api.GET("/api/v1/reactions/{name}", { params: { path: { name } } })) as Row;
    if (!latest()) return;
    const order = asOrder(r.order);
    const k = num(r.k_value, num(inputs.k, 0.01));
    const c0 = num(r.C0_mol_L, num(inputs.c0, 0.1));
    const dH = num(r.delta_H_kJ_mol, 0);
    set({
      reaction: name,
      order,
      k: String(k),
      c0: String(c0),
      trxn: String(autoTrxn(order, k, c0, num(r.t_rxn_s, 0))),
      dH: String(dH),
    });
    setRxnInfo({
      model: kineticModel(String(r.order ?? "1"), k, String(r.k_units ?? ""), dH),
      scheme: String(r.reaction_scheme ?? ""),
    });
    const solvent = String(r.solvent ?? "").trim();
    if (switchFluid && solvent) {
      const latestFluid = begin("fluid");
      const f = await fluidProps(solvent, inputs.T, inputs.P);
      if (f.found && latestFluid()) applyFluid(f);
    }
  }

  async function loadParticle(name: string) {
    if (!name) return;
    const latest = begin("particle");
    const p = unwrap(await api.GET("/api/v1/particles/{name}", { params: { path: { name } } })) as Row;
    if (!latest()) return;
    setInputs((i) => ({
      ...i,
      particle: name,
      rhoP: String(num(p.rho_p_kg_m3, num(i.rhoP, 1500))),
      d50: String(num(p.d50_um, num(i.d50, 50))),
      phi: String(num(p.shape_factor, num(i.phi, 1))),
    }));
  }

  const report = (p: Promise<unknown>) => void p.catch((e: Error) => setNotice({ kind: "error", text: e.message }));

  async function importCase(file: CaseFile) {
    const next = mergeKnown(INITIAL, file.inputs);
    fluidTp.current = `${next.T}|${next.P}`;
    if (next.reactor) {
      try {
        await loadVessel(next.reactor, true, next, !("wallMaterial" in file.inputs));
      } catch (e) {
        setInputs(next);
        throw e;
      }
    } else setInputs(next);
    if (next.reactionSource !== "none" && next.reaction) {
      const r = unwrap(await api.GET("/api/v1/reactions/{name}", { params: { path: { name: next.reaction } } })) as Row;
      setRxnInfo({
        model: kineticModel(String(r.order ?? "1"), Number(next.k), String(r.k_units ?? ""), Number(next.dH)),
        scheme: String(r.reaction_scheme ?? ""),
      });
    }
    setFluidNote("");
  }

  // Initial selections once the option lists arrive (kept when returning to the page).
  const initialised = usePageRef("initialised", false);
  useEffect(() => {
    const o = options.data;
    if (!o || initialised.current) return;
    initialised.current = true;
    const reactor = o.reactors.includes(DEFAULT_VESSEL) ? DEFAULT_VESSEL : (o.reactors[0] ?? "");
    const measured = o.reactions_measured.length ? o.reactions_measured : o.reaction_classes;
    report(loadVessel(reactor));
    report(loadReaction(measured[0] ?? "", false));
    report(loadParticle(o.particles[0] ?? ""));
    report(loadFluid(o.fluids.includes("Water") ? "Water" : (o.fluids[0] ?? "Water")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.data]);

  // T / P changes refresh library-solvent properties (custom fluids are fixed).
  const tp = useDebounced(`${inputs.T}|${inputs.P}`, 400);
  const fluidTp = useRef(`${inputs.T}|${inputs.P}`);
  useEffect(() => {
    if (tp === fluidTp.current) return;
    fluidTp.current = tp;
    if (fluidLibrary && initialised.current) report(loadFluid(inputs.fluid));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tp]);

  const media = useQuery({
    queryKey: ["vessel-media", inputs.reactor],
    queryFn: async () => {
      const res = await api.GET("/api/v1/media/vessels/{name}", { params: { path: { name: inputs.reactor } } });
      if (res.response.status === 404) return null;
      return unwrap(res) as unknown as VesselMedia;
    },
    enabled: !!inputs.reactor,
  });
  // Liquid level is drawn client-side from the capacity curve, so one drawing per vessel suffices.
  const drawing = useQuery({
    queryKey: ["vessel-drawing", inputs.reactor, null, null],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/media/vessels/{name}/drawing", { params: { path: { name: inputs.reactor } } }),
      ) as unknown as Drawing,
    enabled: !!inputs.reactor,
  });
  const fillValue = Number(inputs.V);
  const fillL = inputs.V.trim() !== "" && Number.isFinite(fillValue) && fillValue >= 0 ? fillValue : null;

  // --- compute ------------------------------------------------------------
  const built = useMemo(() => buildRequest(inputs), [inputs]);
  const builtFilling = useMemo(
    () => ("request" in built ? buildFilling(inputs, built.request) : { filling: null }),
    [inputs, built],
  );
  const builtTemperature = useMemo(
    () => ("request" in built ? buildTemperature(inputs, built.request) : null),
    [inputs, built],
  );
  const currentKey =
    "request" in built && "filling" in builtFilling
      ? JSON.stringify({ point: built.request, filling: builtFilling.filling, temperature: builtTemperature })
      : null;
  const [last, setLast] = usePageState<{
    key: string;
    request: PointRequest;
    reaction: string;
    tables: Tables;
    filling: Filling | null;
    temperature: Temperature | null;
  } | null>("last", null);
  const stale = !!last && currentKey !== last.key;
  const resultsRef = useRef<HTMLDivElement>(null);
  const corrLabel = (code: string) => corrSources.find((c) => c.code === code)?.label ?? code;

  const compute = useMutation({
    mutationFn: async ({
      request,
      filling,
      temperature,
    }: {
      request: PointRequest;
      filling: FillingRequest | null;
      temperature: TemperatureRequest | null;
    }) => {
      const [tables, sim, temp] = await Promise.all([
        api.POST("/api/v1/assessment/tables", { body: request }).then(unwrap),
        filling
          ? Promise.all([
              api.POST("/api/v1/assessment/filling", { body: filling }).then(unwrap),
              api
                .POST("/api/v1/charts/{kind}", { params: { path: { kind: "assessment-filling" } }, body: filling })
                .then(unwrap),
            ])
          : null,
        temperature
          ? Promise.all([
              api.POST("/api/v1/assessment/temperature", { body: temperature }).then(unwrap),
              api
                .POST("/api/v1/charts/{kind}", { params: { path: { kind: "assessment-temperature" } }, body: temperature })
                .then(unwrap),
            ])
          : null,
      ]);
      const sim2: Filling | null =
        filling && sim
          ? { request: filling, result: sim[0], figures: sim[1].figures, caption: sim[1].captions?.filling ?? "" }
          : null;
      const temp2: Temperature | null =
        temperature && temp ? { request: temperature, result: temp[0], figures: temp[1].figures } : null;
      return { tables, filling: sim2, temperature: temp2 };
    },
  });

  // Results follow the inputs: recompute once they settle; responses for superseded inputs are dropped.
  const inputError = "error" in built ? built.error : "error" in builtFilling ? builtFilling.error : null;
  const settledKey = useDebounced(currentKey, 500);
  const requested = useRef<string | null>(null);
  const [computeError, setComputeError] = usePageState<string | null>("computeError", null);
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    requested.current = null;
    setAttempt((n) => n + 1);
  };
  useEffect(() => {
    if (!settledKey || settledKey !== currentKey || settledKey === requested.current) return;
    if (settledKey === last?.key) {
      requested.current = settledKey;
      setComputeError(null);
      return;
    }
    if (!("request" in built) || !("filling" in builtFilling)) return;
    const key = settledKey;
    const request = built.request;
    const filling = builtFilling.filling;
    const temperature = builtTemperature;
    const reaction = rxnOn ? inputs.reaction : "No reaction";
    requested.current = key;
    setComputeError(null);
    compute
      .mutateAsync({ request, filling, temperature })
      .then((res) => {
        if (requested.current !== key) return;
        setComputeError(null);
        setLast({
          key,
          request,
          reaction,
          tables: res.tables,
          filling: res.filling,
          temperature: res.temperature,
        });
      })
      .catch((e: Error) => {
        if (requested.current === key) setComputeError(e.message);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledKey, currentKey, attempt]);
  const updating = stale && !inputError && !computeError;

  const feedLocationLabel = (code: string) =>
    (enums.FeedLocation ?? []).find((o) => o.code === code)?.label.toLowerCase() ?? code;
  // What the results on screen were computed for (the request, not the inputs being edited).
  const operatingPoint: [string, string][] = last
    ? [
        ["Vessel", last.request.reactor],
        ["Stir speed", `${formatG(last.request.N_rpm, 4)} RPM`],
        ["Fill volume", `${formatG(last.request.V_L, 3)} L`],
        [
          "Fluid",
          `${last.request.fluid?.name ?? "Water"} at ${formatG(last.request.fluid?.T_C ?? 25, 4)} °C, ` +
            `${formatG(last.request.fluid?.P_atm ?? 1, 3)} atm`,
        ],
        ["Reaction", last.request.reaction ? last.reaction || "custom kinetics" : "none"],
        [
          "Phases",
          [
            "liquid",
            ...(last.request.gas?.present ? [(last.request.gas.v_s_m_s ?? 0) > 0 ? "sparged gas" : "headspace gas"] : []),
            ...(last.request.solids ? ["solids"] : []),
          ].join(" + "),
        ],
        ...(last.request.feed ? ([["Dosing", `fed-batch, feed: ${feedLocationLabel(last.request.feed.location ?? "bulk")}`]] as [string, string][]) : []),
        ["Correlations", corrLabel(last.request.corr_source ?? "Literature")],
      ]
    : [];

  // --- envelope and surfaces ------------------------------------------------
  const [envParams, setEnvParams] = usePageState<string[] | null>("envParams", null);
  const envSelected = (envParams ?? (parameters.data ?? []).filter((p) => p.default).map((p) => p.field)).filter(
    (f) => rxnOn || !isDamkohler(f),
  );
  const envKey = envSelected.join("|");
  const envelope = useQuery({
    queryKey: ["chart", "assessment-envelope", last?.key, envKey],
    queryFn: async () =>
      unwrap(
        await api.POST("/api/v1/charts/{kind}", {
          params: { path: { kind: "assessment-envelope" } },
          body: { point: last!.request, envelope_parameters: envSelected },
        }),
      ),
    enabled: !!last && envSelected.length > 0,
    placeholderData: keepPreviousData,
  });

  const surfaces = useMutation({
    mutationFn: async (vars: { request: PointRequest; params: string[] }) =>
      unwrap(
        await api.POST("/api/v1/charts/{kind}", {
          params: { path: { kind: "assessment-surfaces" } },
          body: { point: vars.request, envelope_parameters: vars.params },
        }),
      ),
  });
  const [surfaceKey, setSurfaceKey] = usePageState<string | null>("surfaceKey", null);
  const [surfaceData, setSurfaceData] = usePageState<Schemas["ChartResult"] | null>("surfaceData", null);
  const surfacesStale = !!surfaceKey && surfaceKey !== `${last?.key}#${envKey}`;

  function onSurfaces() {
    if (!last || stale) {
      const text =
        inputError || computeError
          ? "Fix the inputs so the assessment can be computed before generating 3D surfaces."
          : "Wait for the assessment to finish updating before generating 3D surfaces.";
      setNotice({ kind: "error", text });
      return;
    }
    void run(surfaces.mutateAsync({ request: last.request, params: envSelected }), "3D response surfaces generated.")
      .then((data) => {
        setSurfaceData(data);
        setSurfaceKey(`${last.key}#${envKey}`);
      })
      .catch(() => undefined);
  }

  // --- export & save --------------------------------------------------------
  const pdf = useMutation({
    mutationFn: () =>
      postForFile("/api/v1/reports/assessment", {
        point: last!.request,
        envelope_parameters: envSelected,
        reaction_name: last!.reaction,
      }),
  });
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST("/api/v1/assessment/save", { body: { point: last!.request, reaction_name: last!.reaction } })),
  });

  // --- solve for -------------------------------------------------------------
  const [solveFor, setSolveFor] = usePageState<"N_rpm" | "V_L">("solveFor", "N_rpm");
  const [solveParam, setSolveParam] = usePageState("solveParam", "P_V_W_L");
  const [solveTarget, setSolveTarget] = usePageState("solveTarget", "0.5");
  const [solved, setSolved] = usePageState<{
    res: SolveResult;
    text: string;
    kind: string;
    applied: boolean;
    fixed: { N_rpm: number; V_L: number };
    /** The operating point the solution was computed for. */
    basis?: string;
  } | null>("solved", null);
  const solvedStale =
    !!solved && !solved.applied && !!solved.basis && "request" in built && solved.basis !== JSON.stringify(built.request);
  const solve = useMutation({
    mutationFn: async (vars: { request: PointRequest; parameter: string; target: number; solve_for: "N_rpm" | "V_L" }) =>
      unwrap(
        await api.POST("/api/v1/assessment/solve", {
          body: { point: vars.request, parameter: vars.parameter, target: vars.target, solve_for: vars.solve_for },
        }),
      ),
  });

  function onSolve() {
    const target = Number(solveTarget);
    if (!Number.isFinite(target) || solveTarget.trim() === "") {
      setNotice({ kind: "error", text: "Choose a parameter and a numeric target value." });
      return;
    }
    if ("error" in built) {
      setNotice({ kind: "error", text: built.error });
      return;
    }
    const request = built.request;
    solve
      .mutateAsync({ request, parameter: solveParam, target, solve_for: solveFor })
      .then((res) => {
        const msg = solveMessage(res, labelOf.get(solveParam) ?? solveParam, {
          N_rpm: request.N_rpm,
          V_L: request.V_L,
          corrLabel: corrLabel(request.corr_source ?? "Literature"),
        });
        setSolved({
          res,
          ...msg,
          applied: false,
          fixed: { N_rpm: request.N_rpm, V_L: request.V_L },
          basis: JSON.stringify(request),
        });
        setNotice({
          kind: msg.kind,
          text:
            res.status === "solved"
              ? `Solved: ${solveFor === "N_rpm" ? "N" : "V"} = ${formatG(res.best as number, 4)} ${solveFor === "N_rpm" ? "RPM" : "L"}.`
              : res.status === "unreachable"
                ? "Target not reachable."
                : "Solution lies outside the vessel operating range.",
        });
      })
      .catch((e: Error) => setNotice({ kind: "error", text: `Solve failed: ${e.message}` }));
  }

  function applySolution() {
    if (!solved || solved.res.best === null || solved.res.best === undefined) return;
    const best = solved.res.best;
    if (solved.res.solve_for === "N_rpm") set({ N: String(Math.round(best * 10) / 10) });
    else set({ V: String(Math.round(best * 1e4) / 1e4) });
    setSolved({ ...solved, applied: true });
    setNotice({ kind: "info", text: "Solution applied — results updated for the new operating point." });
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const t = last?.tables;
  const paramOptions = (parameters.data ?? [])
    .filter((p) => rxnOn || !isDamkohler(p.field))
    .map((p) => ({ code: p.field, label: p.label }));

  return (
    <>
      <PageTitle pageKey="Vessel_Assessment">Vessel Assessment</PageTitle>
      <CaseBar
        page="vessel-assessment"
        label={inputs.reactor}
        inputs={inputs}
        onImport={importCase}
        onMessage={setNotice}
      />
      {options.isError && <ErrorNote error={options.error} />}

      <Card title="1. Vessel">
        <div className="grid-2 va-top">
          <div>
            <SelectField
              label="Vessel"
              value={inputs.reactor}
              options={options.data?.reactors ?? []}
              onChange={(v) => {
                report(loadVessel(v));
                setNotice({ kind: "info", text: "Vessel geometry loaded." });
              }}
            />
            <InstrumentPanel title="Operating point">
              {ranges && (
                <Knob
                  label="Stir speed"
                  value={inputs.N}
                  onChange={(N) => set({ N })}
                  min={ranges.N[0]}
                  max={ranges.N[1]}
                  step={sliderStep(ranges.N[1] - ranges.N[0])}
                  unit="RPM"
                />
              )}
              {ranges && (
                <Fader
                  label="Fill volume"
                  value={inputs.V}
                  onChange={(V) => set({ V })}
                  min={ranges.V[0]}
                  max={ranges.V[1]}
                  step={sliderStep(ranges.V[1] - ranges.V[0])}
                  unit="L"
                />
              )}
              <Setpoint label="Temperature" value={inputs.T} onChange={(T) => set({ T })} unit="°C" />
              <Setpoint label="Pressure" value={inputs.P} onChange={(P) => set({ P })} unit="atm" step={0.1} min={0} />
              <Setpoint label="Coolant temp" value={inputs.Tcool} onChange={(Tcool) => set({ Tcool })} unit="°C" />
              <Selector
                label="Coolant"
                value={inputs.htm}
                options={[{ code: "", label: "Typical jacket" }, ...htmList.map((m) => ({ code: m, label: m }))]}
                onChange={(htm) => set({ htm })}
              />
            </InstrumentPanel>
            <details open={geometryOpen} onToggle={(e) => setGeometryOpen(e.currentTarget.open)}>
              <summary>Vessel geometry and wall{geometryIncomplete ? " — needs your input" : ""}</summary>
              <p className="muted">
                Filled from the vessel record. Nothing is assumed for a blank entry: enter it here, or complete the vessel
                in the <PageLink pageKey="Vessel_Database" /> database.
              </p>
              <PropertyTable
                groups={[
                  {
                    title: "Geometry",
                    rows: [
                      {
                        label: "Tank diameter D_tank", unit: "m", value: inputs.dTank, positive: true,
                        error: inputs.dTank.trim() === "" ? "Not recorded for this vessel — enter it" : undefined,
                        onChange: (dTank) => set({ dTank }),
                      },
                      {
                        label: "Impeller diameter D_imp", unit: "m", value: inputs.dImp, positive: true,
                        error: inputs.dImp.trim() === "" ? "Not recorded for this vessel — enter it" : undefined,
                        onChange: (dImp) => set({ dImp }),
                      },
                      { label: "Power number Np", unit: "–", value: inputs.Np, positive: true, onChange: (Np) => set({ Np }) },
                      { label: "Flow number Nq", unit: "–", value: inputs.Nq, positive: true, onChange: (Nq) => set({ Nq }) },
                    ],
                  },
                  {
                    title: "Jacket wall (needed for U)",
                    rows: [
                      {
                        label: "Wall material",
                        value: inputs.wallMaterial,
                        options: [{ code: "", label: "— not recorded —" }, ...wallMaterials.map((m) => ({ code: m, label: m }))],
                        error: jacketNeeded && !inputs.wallMaterial ? "Select the wall material to calculate U" : undefined,
                        onChange: (wallMaterial) => set({ wallMaterial }),
                      },
                      {
                        label: "Wall thickness", unit: "mm", value: inputs.wallThickness, positive: true, optional: true,
                        error:
                          jacketNeeded && inputs.wallThickness.trim() === "" ? "Enter the wall thickness to calculate U" : undefined,
                        onChange: (wallThickness) => set({ wallThickness }),
                      },
                      {
                        label: "Lined vessel",
                        value: inputs.lined ? "yes" : "no",
                        options: [{ code: "no", label: "No" }, { code: "yes", label: "Yes" }],
                        onChange: (v) => set({ lined: v === "yes" }),
                      },
                      {
                        label: "Lining material",
                        value: inputs.liningMaterial,
                        hidden: !inputs.lined,
                        options: [{ code: "", label: "— not recorded —" }, ...liningMaterials.map((m) => ({ code: m, label: m }))],
                        error: jacketNeeded && !inputs.liningMaterial ? "Select the lining material to calculate U" : undefined,
                        onChange: (liningMaterial) => set({ liningMaterial }),
                      },
                      {
                        label: "Lining thickness", unit: "mm", value: inputs.liningThickness, positive: true, optional: true,
                        hidden: !inputs.lined,
                        placeholder: liningHint,
                        error:
                          jacketNeeded && inputs.liningThickness.trim() === ""
                            ? "Enter the lining thickness to calculate U"
                            : undefined,
                        onChange: (liningThickness) => set({ liningThickness }),
                      },
                    ],
                  },
                ]}
              />
            </details>
          </div>
          <div className="va-media">
            <figure className="media-box">
              {media.data ? (
                <VesselViewer media={media.data} name={inputs.reactor} />
              ) : media.isSuccess ? (
                <p className="muted placeholder">No image or 3D model available for this vessel.</p>
              ) : null}
            </figure>
            <figure className="va-schematic" aria-label="Cross-section and liquid level">
              {drawing.isError && <ErrorNote error={drawing.error} />}
              {drawing.data && (
                <VesselSchematic
                  data={drawing.data}
                  fillL={fillL}
                  rpm={null}
                  fillRange={ranges?.V ?? null}
                  onFill={(v) => set({ V: String(v) })}
                  name={inputs.reactor}
                  compact
                />
              )}
            </figure>
          </div>
        </div>
      </Card>

      <Card title="2. Phases">
        <div className="phase-grid">
          <section className="phase-panel">
            <h3>
              <MenuIcon pageKey="Fluid_Database" /> Liquid / Solvent
            </h3>
            <SelectField
              label="Solvent / fluid"
              value={inputs.fluid}
              options={options.data?.fluids ?? []}
              onChange={(v) => {
                report(loadFluid(v));
                setNotice({ kind: "info", text: "Fluid properties loaded." });
              }}
            />
            <PropertyTable
              groups={[
                {
                  title: "Properties",
                  rows: [
                    { label: "Density ρ", unit: "kg/m³", value: inputs.rho, positive: true, onChange: (rho) => set({ rho }) },
                    { label: "Viscosity μ", unit: "Pa·s", value: inputs.mu, positive: true, onChange: (mu) => set({ mu }) },
                    { label: "Diffusivity D_mol", unit: "m²/s", value: inputs.dmol, positive: true, onChange: (dmol) => set({ dmol }) },
                    // Shown for reference: no correlation on this page uses it.
                    { label: "Surface tension σ", unit: "N/m", value: inputs.sigma, readOnly: true },
                  ],
                },
              ]}
            />
            {fluidNote && <p className="muted">{fluidNote}</p>}
          </section>

          <section className="phase-panel">
            <h3>
              <MenuIcon pageKey="Particle_Database" /> Solid
            </h3>
            <Switch label="Include solid particles" checked={inputs.solids} onChange={(solids) => set({ solids })} />
            {inputs.solids ? (
              <>
                <SelectField
                  label="Particle"
                  value={inputs.particle}
                  options={options.data?.particles ?? []}
                  onChange={(v) => report(loadParticle(v))}
                />
                <PropertyTable
                  groups={[
                    {
                      title: "Particle",
                      rows: [
                        { label: "Density ρ_p", unit: "kg/m³", value: inputs.rhoP, positive: true, onChange: (rhoP) => set({ rhoP }) },
                        { label: "Size d50", unit: "µm", value: inputs.d50, positive: true, onChange: (d50) => set({ d50 }) },
                        { label: "Shape factor φ", unit: "–", value: inputs.phi, positive: true, max: 1, onChange: (phi) => set({ phi }) },
                        {
                          label: "Loading basis",
                          value: inputs.loadingBasis,
                          options: LOADING_BASES,
                          onChange: (v) =>
                            set({
                              loadingBasis: v as LoadingBasis,
                              xWt: switchBasis(inputs.xWt, inputs.loadingBasis, v as LoadingBasis),
                            }),
                        },
                        {
                          label: "Solids loading",
                          unit: loadingUnit(inputs.loadingBasis),
                          value: inputs.xWt,
                          min: 0,
                          onChange: (xWt) => set({ xWt }),
                        },
                        ...(() => {
                          const x = toG100(Number(inputs.xWt), inputs.loadingBasis);
                          const other: LoadingBasis = inputs.loadingBasis === "wt" ? "g100" : "wt";
                          const vol = solidsVolPct(x, Number(inputs.rho), Number(inputs.rhoP));
                          const show = (v: number) => (Number.isFinite(v) ? formatG(v, 4) : "—");
                          return [
                            { label: "= Solids loading", unit: loadingUnit(other), readOnly: true, value: show(fromG100(x, other)) },
                            { label: "= Solids volume fraction", unit: "vol-%", readOnly: true, value: show(vol) },
                          ];
                        })(),
                      ],
                    },
                    {
                      title: "Suspension constants",
                      rows: [
                        { label: "Zwietering S", unit: "–", value: inputs.szw, positive: true, onChange: (szw) => set({ szw }) },
                        { label: "GMB z", unit: "–", value: inputs.gmbZ, positive: true, onChange: (gmbZ) => set({ gmbZ }) },
                        { label: "Clearance C/D", unit: "–", value: inputs.cd, positive: true, onChange: (cd) => set({ cd }) },
                      ],
                    },
                  ]}
                />
              </>
            ) : (
              <p className="muted">
                Enable to check off-bottom suspension (N_js) and solid–liquid mass transfer.
              </p>
            )}
          </section>

          <section className="phase-panel">
            <h3>🫧 Gas</h3>
            <Switch label="Include gas phase" checked={inputs.gas} onChange={(gas) => set({ gas })} />
            {inputs.gas ? (
              <>
                <Segmented
                  label="Mass-transfer mode"
                  value={inputs.gasTransfer}
                  options={enums.GasTransfer ?? []}
                  onChange={(gasTransfer) => set({ gasTransfer })}
                />
                {inputs.gasTransfer === "sparging" ? (
                  <>
                    <NumberField label="Superficial gas velocity v_s (m/s)" value={inputs.vs} rule="nonNegative" onChange={(vs) => set({ vs })} />
                    <Segmented
                      label="Coalescence"
                      value={inputs.coalescing}
                      options={enums.Coalescence ?? []}
                      onChange={(coalescing) => set({ coalescing })}
                    />
                  </>
                ) : (
                  <>
                    <p className="muted">
                      Two headspace kLa values are reported separately. <b>Free-surface kLa</b> (Lamont–Scott) covers
                      transfer through the flat liquid surface and is always shown. <b>Drawdown kLa</b> (Dynochem) covers gas
                      pulled in by the upper submerged impeller above N<sub>min</sub>:
                      0.07·(P/M)<sup>0.56</sup>·(H<sub>sub</sub>/D)<sup>0.08</sup>. Da<sub>GL</sub> uses the larger of the two.
                    </p>
                    <Switch
                      label="Self-aspirating impeller (Fr = 0.2; else vortexing, Fr = 0.15)"
                      checked={inputs.selfAspirating}
                      onChange={(selfAspirating) => set({ selfAspirating })}
                    />
                    <NumberField
                      label="Gas saturation C* (mol/L, 0 = skip gas demand)"
                      value={inputs.cStar}
                      rule="nonNegative"
                      onChange={(cStar) => set({ cStar })}
                    />
                  </>
                )}
              </>
            ) : (
              <p className="muted">
                Enable to include gas–liquid mass transfer (headspace or sparged) in the Damköhler screen.
              </p>
            )}
          </section>
        </div>
      </Card>

      <Card title="3. Dosing">
        <Switch label="Fed-batch" checked={inputs.fed} onChange={(fed) => set({ fed })} />
        {inputs.fed ? (
          <>
            <p className="muted">
              Adds the <strong>mesomixing</strong> check and the feed&apos;s sensible heat to the heat balance.
            </p>
            <div className="prop-narrow">
              <PropertyTable
                groups={[
                  {
                    title: "Feed",
                    rows: [
                      { label: "Dosed fluid", value: inputs.feedFluid, options: options.data?.fluids ?? [], onChange: (feedFluid) => set({ feedFluid }) },
                      { label: "Dosing time", unit: "h", value: inputs.dosingTime, positive: true, onChange: (dosingTime) => set({ dosingTime }) },
                      { label: "Dosing amount", unit: "L", value: inputs.dosingAmount, positive: true, onChange: (dosingAmount) => set({ dosingAmount }) },
                      {
                        label: "Feed rate (calculated)",
                        unit: "mL/min",
                        readOnly: true,
                        value: (() => {
                          const r = feedRateMlMin(inputs.dosingAmount, inputs.dosingTime);
                          return Number.isFinite(r) ? formatG(r, 4) : "—";
                        })(),
                      },
                      { label: "Dosing temperature", unit: "°C", value: inputs.feedT, onChange: (feedT) => set({ feedT }) },
                      { label: "Feed pipe ID", unit: "mm", value: inputs.feedDiam, positive: true, onChange: (feedDiam) => set({ feedDiam }) },
                      {
                        label: "Feed location",
                        value: inputs.feedLocation,
                        options: enums.FeedLocation ?? [],
                        onChange: (feedLocation) => set({ feedLocation }),
                      },
                    ],
                  },
                ]}
              />
            </div>
            <Switch
              label="Simulate Filling"
              checked={inputs.simulateFilling}
              onChange={(simulateFilling) => set({ simulateFilling })}
            />
            {inputs.simulateFilling && (
              <p className="muted">
                Computes all parameters at 50 steps from {inputs.V || "?"} L to{" "}
                {(() => {
                  const end = Number(inputs.V) + Number(inputs.dosingAmount);
                  return Number.isFinite(end) ? formatG(end, 4) : "?";
                })()}{" "}
                L.
              </p>
            )}
          </>
        ) : (
          <p className="muted">Enable to define a fed (semi-batch) second fluid.</p>
        )}
      </Card>

      <Card title="4. Reaction">
        <div className="form-row">
          <SelectField
            label="Reaction source"
            value={inputs.reactionSource}
            options={[
              { code: "measured", label: "Measured kinetics" },
              { code: "classes", label: "Reaction classes" },
              { code: "none", label: "No reaction" },
            ]}
            onChange={(v) => {
              const source = v as Inputs["reactionSource"];
              set({ reactionSource: source });
              if (source === "none") return;
              const list = (source === "classes" ? options.data?.reaction_classes : options.data?.reactions_measured) ?? [];
              const next = list.includes(inputs.reaction) ? inputs.reaction : list[0];
              if (next) report(loadReaction(next, true));
            }}
          />
          {rxnOn && (
            <SelectField
              label="Reaction"
              value={inputs.reaction}
              options={reactionList}
              onChange={(v) => {
                report(loadReaction(v, true));
                setNotice({ kind: "info", text: "Reaction kinetics loaded." });
              }}
            />
          )}
        </div>
        {!rxnOn ? (
          <p className="muted">No reaction: hydrodynamics only (plus filling and heat with dosing). No Damköhler numbers.</p>
        ) : (
          <>
            {rxnInfo ? (
              <>
                <p>
                  <strong>{rxnInfo.model.split(" · ")[0]}</strong> · {rxnInfo.model.split(" · ").slice(1).join(" · ")}
                </p>
                <p>
                  <strong>Rate law:</strong> <RateLaw order={inputs.order} />
                </p>
                {rxnInfo.scheme && <p className="scheme-box">{rxnInfo.scheme}</p>}
              </>
            ) : (
              <p className="muted">No reaction selected.</p>
            )}
            <div className="prop-narrow">
              <PropertyTable
                groups={[
                  {
                    title: "Kinetics (editable)",
                    rows: [
                      { label: "Rate constant k", unit: "1/s or L/mol·s", value: inputs.k, min: 0, onChange: (k) => set({ k }) },
                      { label: "Initial concentration C₀", unit: "mol/L", value: inputs.c0, min: 0, onChange: (c0) => set({ c0 }) },
                      { label: "Reaction time t_rxn", unit: "s (0 = auto)", value: inputs.trxn, min: 0, onChange: (trxn) => set({ trxn }) },
                      { label: "Heat of reaction ΔH", unit: "kJ/mol (− = exo)", value: inputs.dH, onChange: (dH) => set({ dH }) },
                    ],
                  },
                ]}
              />
            </div>
          </>
        )}
      </Card>

      <Card title="5. Correlations">
        <p>Only sources available for this vessel are listed.</p>
        <div className="form-row">
          <SelectField label="Correlation source" value={inputs.corr} options={corrSources} onChange={(corr) => set({ corr })} />
          <p className="muted">{corrStatus}</p>
        </div>
      </Card>

      <div ref={resultsRef} className="va-compute-status" aria-live="polite">
        {inputError ? (
          <p className="stale-note">⚠️ {inputError}</p>
        ) : computeError ? (
          <>
            <ErrorNote error={new Error(computeError)} />
            <button type="button" onClick={retry}>
              Retry
            </button>
          </>
        ) : updating || compute.isPending ? (
          <p className="muted">Updating results…</p>
        ) : null}
      </div>

      {t && last && (
        <>
          <Card title="Results">
            <dl className="op-summary" aria-label="Operating point of these results">
              {operatingPoint.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <AssessmentInsights t={t} solids={!!last.request.solids} gas={!!last.request.gas?.present} stale={stale} />
          </Card>

          {last.temperature && <TemperatureProfile temp={last.temperature} stale={stale} />}

          {last.filling && <FillingDynamics filling={last.filling} stale={stale} />}

          <Card title="Operating Envelope">
            <p className="muted">
              Each parameter across the vessel&apos;s speed range. Solid line: max fill; dotted: min fill; shaded: reachable
              region; red ★: current point; dashed (Da panels): 0.1 and 1 thresholds.
            </p>
            <MultiSelect
              label="Parameters to plot"
              options={paramOptions.map((p) => p.label)}
              value={envSelected.map((f) => labelOf.get(f) ?? f)}
              onChange={(labels) =>
                setEnvParams(paramOptions.filter((p) => labels.includes(p.label)).map((p) => p.code))
              }
              placeholder="Select parameters"
            />
            {envelope.isError && <ErrorNote error={envelope.error} />}
            {envSelected.length > 0 && envelope.data?.captions?.envelope && md(envelope.data.captions.envelope)}
            <Chart figure={envSelected.length > 0 ? envelope.data?.figures.envelope : undefined} />
          </Card>

          <Card title="Response Surfaces (3D)">
            <p className="muted">
              The parameters above over the full speed × fill window (drag to rotate). Red ◆: current point; planes: Da 0.1 and 1
              thresholds, and the Re 10 / 10⁴ flow-regime transitions.
            </p>
            <button
              type="button"
              className={`compute-btn ${!surfaceKey || surfacesStale ? "primary" : "done"}`}
              disabled={surfaces.isPending}
              onClick={onSurfaces}
            >
              {surfaces.isPending ? "Generating…" : "Generate 3D surfaces"}
            </button>
            {surfacesStale && (
              <p className="stale-note">
                ⚠️ Results changed - click <em>Generate 3D surfaces</em> to refresh.
              </p>
            )}
            {surfaceKey && surfaceData && (
              <>
                {md(surfaceData.captions?.surfaces ?? "")}
                <Chart figure={surfaceData.figures.surfaces} />
              </>
            )}
          </Card>

          <Card title="Export & Save">
            <p>
              Download a PDF of this assessment, or save it to <PageLink pageKey="Recorded_Results" />.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="primary"
                disabled={stale || pdf.isPending}
                onClick={() =>
                  void run(pdf.mutateAsync(), "PDF report downloaded.")
                    .then(({ blob, filename }) => downloadBlob(blob, filename))
                    .catch(() => undefined)
                }
              >
                {pdf.isPending ? "Building PDF…" : "Download PDF report"}
              </button>
              <button
                type="button"
                disabled={stale || save.isPending}
                onClick={() =>
                  void run(save.mutateAsync(), "Saved 1 result — view it on the Recorded Results page.").catch(
                    () => undefined,
                  )
                }
              >
                Save results to Recorded Results
              </button>
            </div>
          </Card>
        </>
      )}

      <Card title="Solve for">
        <p>
          Find the speed (or fill volume) that gives a target value. The other variable stays at its Section 1 input.
        </p>
        <div className="prop-narrow">
          <PropertyTable
            groups={[
              {
                title: "Target",
                rows: [
                  {
                    label: "Solve for",
                    value: solveFor,
                    options: [
                      { code: "N_rpm", label: "Agitation speed N (RPM)" },
                      { code: "V_L", label: "Fill volume V (L)" },
                    ],
                    onChange: (v) => setSolveFor(v as "N_rpm" | "V_L"),
                  },
                  { label: "Target parameter", value: solveParam, options: paramOptions, onChange: setSolveParam },
                  { label: "Target value", value: solveTarget, onChange: setSolveTarget },
                ],
              },
            ]}
          />
        </div>
        <button type="button" className="compute-btn primary" disabled={solve.isPending} onClick={onSolve}>
          {solve.isPending ? "Solving…" : "Solve"}
        </button>
        {solved && (
          <>
            <StatGrid
              stats={solveTiles(solved.res, labelOf.get(solved.res.parameter) ?? solved.res.parameter, solved.fixed)}
            />
            <p className={`status status-${solved.kind}`}>
              <strong>{solved.text.split(":")[0]}:</strong>
              {solved.text.slice(solved.text.indexOf(":") + 1)}
            </p>
            {solved.res.solutions.length > 1 && (
              <table className="results">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Solved variable</th>
                    <th>Value</th>
                    <th>Achieved</th>
                    <th>Within vessel range</th>
                  </tr>
                </thead>
                <tbody>
                  {solved.res.solutions.map((s, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>{solved.res.solve_for === "N_rpm" ? "N (RPM)" : "V (L)"}</td>
                      <td className="num">{formatG(s.value, 4, true)}</td>
                      <td>
                        {labelOf.get(solved.res.parameter) ?? solved.res.parameter} ={" "}
                        {s.achieved === null ? "—" : formatG(s.achieved, 4)}
                      </td>
                      <td>{s.in_vessel_range ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {solvedStale && (
              <p className="stale-note">⚠️ Inputs changed since this solution — click Solve again to refresh it.</p>
            )}
            {solved.res.status === "solved" && !solved.applied && !solvedStale && (
              <button type="button" onClick={applySolution}>
                Apply solution to operating inputs
              </button>
            )}
          </>
        )}
      </Card>

      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
    </>
  );
}
