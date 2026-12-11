import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api, postForFile, unwrap, type Schemas } from "../api/client";
import { CaseBar } from "../components/CaseBar";
import { Chart } from "../components/Chart";
import { NumberField, Segmented, SelectField, Switch } from "../components/Form";
import { Fader, InstrumentPanel, Setpoint } from "../components/Instrument";
import {
  InsightCard, InsightGrid, Pill, Stages, StatGrid, TableDetails, ThresholdBar, VerdictBanner, stripIcon,
} from "../components/Insights";
import { Markdown } from "../components/Markdown";
import { NoticeBar, useNotice } from "../components/Notice";
import { PropertyTable } from "../components/PropertyTable";
import { ResultTable } from "../components/ResultTable";
import { Card, ErrorNote, PageTitle } from "../components/ui";
import { VesselViewer, type VesselMedia } from "../components/VesselViewer";
import { useSequence } from "../hooks";
import { mergeKnown, usePageRef, usePageState, type CaseFile } from "../state/pageState";
import { downloadBlob, sliderStep } from "./assessment/model";
import {
  CENTRE_MODES, FEED_BASES, INITIAL, STATUS_LABEL, STATUS_TONE, TEST_TITLES, blankKpi, buildPlan, completeKpis,
  dominantTone, kpiStatus, kpiWarning, mirrorKpis, nextVolume, parse, round3, seedKpi, testKey, testScope, testStages,
  type Inputs, type KpiRow, type PlanBody, type TestNo,
} from "./bourne/model";

type AssessResult = Schemas["BourneAssessResult"];
type AssessBody = Schemas["BourneAssessRequest"];
interface Assessed {
  key: string;
  scope: string;
  out: AssessResult;
  request: AssessBody;
}

const TESTS: TestNo[] = [1, 2, 3];
const DEFAULT_COLUMNS: Record<TestNo, string[]> = {
  1: ["Low speed", "Centre", "High speed"],
  2: ["Slow feed", "Centre", "Fast feed"],
  3: ["Surface", "Mid", "Impeller"],
};
const NOT_STARTED = "Define the system, then click Start Protocol.";
const STARTED = "Run the Test 1 conditions and enter the responses.";
const INVALIDATED = "Inputs changed - previous results no longer apply. Redo the protocol from Test 1.";

interface Project {
  projectName: string;
  step: string;
  unitOperation: string;
  processVersion: string;
}

const fmt = (x: number) => (Math.abs(x) >= 1000 || x === Math.round(x) ? String(x) : x.toPrecision(4).replace(/\.?0+$/, ""));

/** One test's verdict banner and a card per KPI (change vs threshold). */
function TestResult({ n, out, columns }: { n: TestNo; out: Schemas["BourneTestOut"]; columns: string[] }) {
  return (
    <>
      <VerdictBanner tone={STATUS_TONE[out.status]} eyebrow={`Test ${n} result · ${TEST_TITLES[n]}`} title={STATUS_LABEL[out.status]}>
        <Markdown>{stripIcon(out.verdict).replace(/^\*\*[^*]+\*\*\s*—\s*(\S)/, (_, c: string) => c.toUpperCase())}</Markdown>
      </VerdictBanner>
      <InsightGrid>
        {out.kpi_details.map((k, i) => {
          const st = kpiStatus(k);
          return (
            <InsightCard
              key={i}
              tone={st.tone}
              title={
                <>
                  {k.name}
                  {k.critical && (
                    <>
                      {" "}
                      <Pill tone="info">critical KPI</Pill>
                    </>
                  )}
                </>
              }
              status={st.label}
            >
              <div className="kpi-change">{k.max_change_pct.toFixed(1)}%</div>
              <div className="muted">change vs centre · threshold {k.threshold_pct.toFixed(0)}%</div>
              <ThresholdBar value={k.max_change_pct} threshold={k.threshold_pct} tone={st.tone} />
              <div className="kpi-values">
                {[k.low, k.centre, k.high].map((v, j) => (
                  <span key={j}>
                    {columns[j]}: <strong>{fmt(v)}</strong>
                    {k.unit && ` ${k.unit}`}
                  </span>
                ))}
              </div>
            </InsightCard>
          );
        })}
      </InsightGrid>
      <TableDetails rows={out.kpis} csvName={`bourne_test_${n}_kpi_results.csv`} />
    </>
  );
}

/** Decision-tree outcome: dominant regime, test tracker and key figures. */
function OutcomeDashboard({ out }: { out: Schemas["BourneAssessResult"] }) {
  const last = out.tests[out.tests.length - 1];
  const nSens = last.kpi_details.filter((k) => k.sensitive).length;
  return (
    <>
      <VerdictBanner
        tone={dominantTone(out.dominant, out.tentative)}
        eyebrow="Dominant mixing regime"
        title={out.tentative ? `${out.dominant} (tentative)` : out.dominant}
      >
        <Markdown>{stripIcon(out.conclusion)}</Markdown>
      </VerdictBanner>
      <Stages
        items={testStages(out).map((s) => ({ ...s, detail: s.detail ? <Markdown>{s.detail}</Markdown> : undefined }))}
      />
      <StatGrid
        size="sm"
        stats={[
          {
            label: `Sensitive KPIs (Test ${last.test})`,
            value: `${nSens} / ${last.kpi_details.length}`,
            tone: nSens ? "critical" : "ok",
          },
          {
            label: "Test 1 EDR span",
            value: `${out.pm_span.toFixed(out.pm_span < 100 ? 1 : 0)}×`,
            tone: out.pm_span >= 100 ? "ok" : "warning",
            hint: out.pm_span >= 100 ? "Full range" : "Below 100×",
          },
          {
            label: "Next step",
            value: out.next_test ? `Run Test ${out.next_test}` : "Done",
            tone: out.next_test ? "info" : "ok",
          },
        ]}
      />
    </>
  );
}

/** Editable KPI response table (KPI / Unit suggestions, three responses, noise columns). */
function KpiEditor({
  test,
  rows,
  columns,
  metrics,
  units,
  onChange,
}: {
  test: TestNo;
  rows: KpiRow[];
  columns: string[];
  metrics: string[];
  units: string[];
  onChange: (rows: KpiRow[]) => void;
}) {
  const edit = (k: number, patch: Partial<KpiRow>) => onChange(rows.map((r, j) => (j === k ? { ...r, ...patch } : r)));
  const fields: (keyof KpiRow)[] = ["low", "centre", "high", "stdDev"];
  const heads = [...columns, "Std dev"];
  return (
    <div className="table-scroll">
      <datalist id={`bp-metrics-${test}`}>
        {metrics.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <datalist id={`bp-units-${test}`}>
        {units.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
      <table className="data-table kpi-editor" aria-label={`Test ${test} KPI responses`}>
        <thead>
          <tr>
            <th>KPI</th>
            <th>Unit</th>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, k) => (
            <tr key={k}>
              <td>
                <input aria-label="KPI" list={`bp-metrics-${test}`} value={r.name} onChange={(e) => edit(k, { name: e.target.value })} />
              </td>
              <td>
                <input aria-label="Unit" list={`bp-units-${test}`} value={r.unit} onChange={(e) => edit(k, { unit: e.target.value })} />
              </td>
              {fields.map((f, j) => (
                <td key={f}>
                  <input
                    aria-label={heads[j]}
                    type="number"
                    step="any"
                    value={r[f]}
                    onChange={(e) => edit(k, { [f]: e.target.value })}
                  />
                </td>
              ))}
              <td>
                <button type="button" className="icon-btn" title="Delete row" onClick={() => onChange(rows.filter((_, j) => j !== k))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => onChange([...rows, blankKpi()])}>
        Add KPI
      </button>
    </div>
  );
}

export function BourneProtocol() {
  const { notice, setNotice } = useNotice();
  const [tab, setTab] = usePageState<"Protocol" | "Plan">("tab", "Protocol");
  const [inputs, setInputs] = usePageState<Inputs>("inputs", INITIAL);
  const set = (patch: Partial<Inputs>) => setInputs((i) => ({ ...i, ...patch }));
  const [project, setProject] = usePageState<Project>("project", { projectName: "", step: "", unitOperation: "", processVersion: "" });
  const [kpis, setKpis] = usePageState<Record<TestNo, KpiRow[]>>("kpis", () => ({ 1: [seedKpi()], 2: [seedKpi()], 3: [seedKpi()] }));
  const [results, setResults] = usePageState<Partial<Record<TestNo, Assessed>>>("results", {});
  const [limits, setLimits] = usePageState<Schemas["BourneDefaults"]["reactor_limits"] | null>("limits", null);
  const [vRange, setVRange] = usePageState<[number, number] | null>("vRange", null);
  const [started, setStarted] = usePageState("started", false);
  // The vessel record has no impeller diameter: the user enters it (it is never assumed).
  const [needsDImp, setNeedsDImp] = usePageState("needsDImp", false);

  const options = useQuery({ queryKey: ["options"], queryFn: async () => unwrap(await api.GET("/api/v1/options")) });
  const bourneOptions = useQuery({
    queryKey: ["bourne-options"],
    queryFn: async () => unwrap(await api.GET("/api/v1/bourne/options")),
    staleTime: Infinity,
  });
  const columns = (n: TestNo) => bourneOptions.data?.kpi_columns[String(n)] ?? DEFAULT_COLUMNS[n];
  const metrics = bourneOptions.data?.response_metrics ?? [];
  const units = bourneOptions.data?.units ?? [];

  // ``imported`` (a case file's inputs) is applied together with the vessel's volume range, so
  // the fader does not clamp it to the previously selected vessel's range.
  const begin = useSequence();
  async function loadReactor(name: string, imported?: Inputs) {
    const current = begin("reactor");
    const d = unwrap(await api.GET("/api/v1/bourne/defaults/{name}", { params: { path: { name } } }));
    if (!current()) return;
    setLimits(d.reactor_limits);
    setVRange([d.V_L_range[0], d.V_L_range[1]]);
    setNeedsDImp(d.D_imp_m == null);
    if (imported) setInputs(imported);
    else set({ reactor: name, V_L: String(round3(d.V_L)), rpmCentre: String(d.centre_rpm), dImp: "" });
  }

  /** Restores a case: the system, the project and the KPI responses (verdicts are re-assessed). */
  async function importCase(file: CaseFile) {
    const next = mergeKnown(INITIAL, file.inputs);
    next.volumes = next.volumes.filter((v) => typeof v === "string");
    setProject((p) => mergeKnown(p, file.project));
    const saved = file.kpis as Partial<Record<string, unknown>> | undefined;
    const rows = (n: TestNo): KpiRow[] => {
      const list = Array.isArray(saved?.[n]) ? (saved[n] as unknown[]) : [];
      const merged = list.map((r) => mergeKnown(blankKpi(), r));
      return merged.length ? merged : [seedKpi()];
    };
    setKpis({ 1: rows(1), 2: rows(2), 3: rows(3) });
    setResults({});
    setPlanRun(null);
    setStarted(false);
    initialised.current = true;
    if (!next.reactor) {
      setInputs(next);
      return;
    }
    try {
      await loadReactor(next.reactor, next);
    } catch (e) {
      setInputs(next);
      throw e;
    }
    if (file.kpis)
      return "Its KPI responses were restored: click Start Protocol, then Assess for each test, to see the verdicts again.";
  }
  const report = (p: Promise<unknown>) => void p.catch((e: Error) => setNotice({ kind: "error", text: e.message }));

  const initialised = usePageRef("initialised", false);
  useEffect(() => {
    const o = options.data;
    if (!o || initialised.current) return;
    initialised.current = true;
    const reactors = [...o.reactors].sort();
    set({ fluid: o.fluids.includes("Water") ? "Water" : (o.fluids[0] ?? "Water") });
    report(loadReactor(reactors.includes("TMA EasyMax-102") ? "TMA EasyMax-102" : (reactors[0] ?? "")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.data]);

  const media = useQuery({
    queryKey: ["vessel-media", inputs.reactor],
    queryFn: async () => {
      const res = await api.GET("/api/v1/media/vessels/{name}", { params: { path: { name: inputs.reactor } } });
      if (res.response.status === 404) return null;
      return unwrap(res) as unknown as VesselMedia;
    },
    enabled: !!inputs.reactor,
  });

  // --- plan tables (both tabs): calculated only when the user asks ---------------
  const built = useMemo(() => buildPlan(inputs, needsDImp), [inputs, needsDImp]);
  const body = "body" in built ? built.body : null;
  type Plan = { key: string; tables: Schemas["BournePlanTables"]; chart: Schemas["ChartResult"]["figures"][string] | null };
  const [planRun, setPlanRun] = usePageState<Plan | null>("plan", null);
  const calcPlan = useMutation({
    mutationFn: async (request: PlanBody): Promise<Plan> => {
      const tables = unwrap(await api.POST("/api/v1/bourne/plan/tables", { body: request }));
      const chart = tables.has_speed_plan
        ? unwrap(
            await api.POST("/api/v1/charts/{kind}", { params: { path: { kind: "bourne-speed-plan" } }, body: request }),
          ).figures.speed_plan
        : null;
      return { key: JSON.stringify(request), tables, chart };
    },
    onSuccess: (plan) => {
      setPlanRun(plan);
      setNotice({ kind: "success", text: "Test conditions calculated for the current inputs." });
    },
    onError: (e: Error) => setNotice({ kind: "error", text: e.message }),
  });
  const tables = planRun?.tables;
  // The conditions on screen belong to the inputs of the last calculation, not to later edits.
  const planStale = !!planRun && planRun.key !== (body ? JSON.stringify(body) : null);

  // --- assessments ---------------------------------------------------------------
  function valid(n: TestNo): Assessed | null {
    const r = results[n];
    if (!r || !body || r.key !== testKey(body, kpis, n)) return null;
    if (n > 1) {
      const prev = valid((n - 1) as TestNo);
      if (!prev?.out.tests.find((t) => t.test === n - 1)?.run_next_test) return null;
    }
    return r;
  }
  const outOf = (n: TestNo) => valid(n)?.out.tests.find((t) => t.test === n) ?? null;
  const show = (n: TestNo) => (n === 1 ? started : !!outOf((n - 1) as TestNo)?.run_next_test);
  const latest = [...TESTS].reverse().map(valid).find((r) => r) ?? null;
  const systemChanged = !!results[1] && !!body && results[1].scope !== JSON.stringify(testScope(body, 1));
  const status = !started ? NOT_STARTED : systemChanged ? INVALIDATED : STARTED;

  const assess = useMutation({
    mutationFn: async (n: TestNo) => {
      if (!body) throw new Error("error" in built ? built.error : "Check the inputs.");
      const request: AssessBody = { ...body, test1: [] };
      let warning: string | null = null;
      for (const t of TESTS.filter((t) => t <= n)) {
        const c = completeKpis(kpis[t], columns(t));
        if (t === n) {
          const w = kpiWarning(c);
          if (w?.block) throw new Error(w.text);
          warning = w?.text ?? null;
        }
        request[`test${t}`] = c.kpis;
      }
      const key = testKey(body, kpis, n);
      const scope = JSON.stringify(testScope(body, 1));
      const out = unwrap(await api.POST("/api/v1/bourne/assess", { body: request }));
      return { n, warning, assessed: { key, scope, out, request } };
    },
  });

  function onAssess(n: TestNo) {
    assess
      .mutateAsync(n)
      .then(({ warning, assessed }) => {
        setResults((r) => ({ ...r, [n]: assessed }));
        const t = assessed.out.tests.find((x) => x.test === n);
        if (t?.run_next_test && n < 3) {
          const next = (n + 1) as TestNo;
          setKpis((k) => ({ ...k, [next]: mirrorKpis(k[n], k[next]) }));
        }
        setNotice(warning ? { kind: "warning", text: warning } : { kind: "success", text: `Test ${n} assessed.` });
      })
      .catch((e: Error) => setNotice({ kind: "warning", text: e.message }));
  }

  const projectInfo = {
    project_name: project.projectName,
    step_number: project.step,
    unit_operation: project.unitOperation,
    process_version: project.processVersion,
  };
  const download = useMutation({
    mutationFn: async (kind: "pdf" | "csv") => {
      if (!latest) throw new Error("Assess at least Test 1 before exporting.");
      const url = kind === "pdf" ? "/api/v1/reports/bourne" : "/api/v1/bourne/sensitivity-csv";
      return postForFile(url, { ...latest.request, project: projectInfo });
    },
    onSuccess: ({ blob, filename }) => downloadBlob(blob, filename),
    onError: (e: Error) => setNotice({ kind: "error", text: e.message }),
  });

  // --- shared input blocks ------------------------------------------------------
  const vesselSelect = (
    <SelectField
      label="Vessel"
      value={inputs.reactor}
      options={[...(options.data?.reactors ?? [])].sort()}
      onChange={(v) => report(loadReactor(v))}
    />
  );
  const fluidSelect = (
    <SelectField label="Fluid" value={inputs.fluid} options={options.data?.fluids ?? []} onChange={(fluid) => set({ fluid })} />
  );
  const tField = <Setpoint label="Temperature" value={inputs.T} onChange={(T) => set({ T })} unit="°C" />;
  const pField = <Setpoint label="Pressure" value={inputs.P} onChange={(P) => set({ P })} unit="atm" step={0.1} min={0} />;
  const vField =
    vRange && vRange[1] > vRange[0] ? (
      <Fader
        label="Working volume"
        value={inputs.V_L}
        onChange={(V_L) => set({ V_L })}
        min={vRange[0]}
        max={vRange[1]}
        step={sliderStep(vRange[1] - vRange[0])}
        unit="L"
      />
    ) : (
      <NumberField label="Working volume (L)" value={inputs.V_L} rule="positive" onChange={(V_L) => set({ V_L })} />
    );
  const operatingPanel = (
    <InstrumentPanel title="Operating point">
      {vField}
      {tField}
      {pField}
    </InstrumentPanel>
  );
  const centreFields = (
    <div className="prop-narrow">
      <PropertyTable
        groups={[
          {
            title: "Centre point",
            rows: [
              {
                label: "Method",
                value: inputs.centreMode,
                options: CENTRE_MODES,
                onChange: (m) => set({ centreMode: m as Inputs["centreMode"] }),
              },
              {
                label: "Centre EDR ε̄",
                unit: "W/kg",
                value: inputs.pmCentre,
                positive: true,
                disabled: inputs.centreMode !== "custom_pm",
                onChange: (pmCentre) => set({ pmCentre }),
              },
              {
                label: "Centre stir speed",
                unit: "RPM",
                value: inputs.rpmCentre,
                positive: true,
                disabled: inputs.centreMode !== "custom_rpm",
                onChange: (rpmCentre) => set({ rpmCentre }),
              },
            ],
          },
        ]}
      />
    </div>
  );
  const feedFields = (
    <div className="prop-narrow">
      <PropertyTable
        groups={[
          {
            title: "Feed",
            rows: [
              { label: "Total feed volume", unit: "mL", value: inputs.feedVolume, positive: true, onChange: (feedVolume) => set({ feedVolume }) },
              {
                label: "Define by",
                value: inputs.feedBasis,
                options: FEED_BASES,
                onChange: (b) => set({ feedBasis: b as Inputs["feedBasis"] }),
              },
              {
                label: "Feed rate",
                unit: "mL/min",
                value: inputs.feedRate,
                positive: true,
                disabled: inputs.feedBasis !== "rate",
                onChange: (feedRate) => set({ feedRate }),
              },
              {
                label: "Feed time",
                unit: "min",
                value: inputs.feedTime,
                positive: true,
                disabled: inputs.feedBasis !== "time",
                onChange: (feedTime) => set({ feedTime }),
              },
            ],
          },
        ]}
      />
    </div>
  );
  const ratioFields = (
    <div className="prop-narrow">
      <PropertyTable
        groups={[
          {
            title: "Local dissipation ratio ε_loc/ε_avg",
            rows: [
              { label: "Surface", unit: "–", value: inputs.surface, positive: true, onChange: (surface) => set({ surface }) },
              { label: "Mid", unit: "–", value: inputs.mid, positive: true, onChange: (mid) => set({ mid }) },
              { label: "Impeller", unit: "–", value: inputs.impeller, positive: true, onChange: (impeller) => set({ impeller }) },
            ],
          },
        ]}
      />
    </div>
  );
  const inputError = (
    <>
      {needsDImp && (
        <NumberField
          label="Impeller diameter D_imp (m) — not recorded for this vessel"
          value={inputs.dImp}
          rule="positive"
          onChange={(dImp) => set({ dImp })}
        />
      )}
    </>
  );
  const planStatus =
    "error" in built ? (
      <p className="stale-note">⚠️ {built.error}</p>
    ) : calcPlan.isError ? (
      <ErrorNote error={calcPlan.error} />
    ) : planStale ? (
      <p className="stale-note">
        ⚠️ Inputs changed — the test conditions shown are for the previous inputs. Click <em>Update test conditions</em>.
      </p>
    ) : null;
  /** The button that (re)calculates the test conditions; ``start`` also opens the protocol. */
  const planBar = (start = false) => {
    const opening = start && !started;
    return (
      <div className="run-bar">
        <button
          type="button"
          className={`compute-btn ${opening || !planRun || planStale ? "primary" : "done"}`}
          disabled={!body || calcPlan.isPending}
          onClick={() => {
            if (!body) return;
            if (opening) setStarted(true);
            // Starting with conditions that are already current (from the Plan tab) needs no recalculation.
            if (!opening || !planRun || planStale) calcPlan.mutate(body);
            else setNotice({ kind: "success", text: "Protocol started." });
          }}
        >
          {calcPlan.isPending ? "Calculating…" : opening ? "Start Protocol" : planRun ? "Update test conditions" : "Calculate test conditions"}
        </button>
        {planStatus}
      </div>
    );
  };
  // Beside each test's own inputs: only when there is something to (re)calculate or fix.
  const planUpdate = !planRun || planStale || "error" in built ? planBar() : null;
  const conditions = (rows: Schemas["BournePlanTables"]["test1"] | undefined, csvName: string) =>
    rows ? <ResultTable rows={rows} csvName={csvName} stale={planStale} /> : calcPlan.isPending ? <p className="muted">Calculating…</p> : null;
  const test1Conditions = (
    <>
      {tables?.test1_speed_warning && (
        <VerdictBanner tone="warning" title="Stir-speed limit reached">
          <Markdown>{tables.test1_speed_warning}</Markdown>
        </VerdictBanner>
      )}
      {conditions(tables?.test1_summary, "bourne_test_1_conditions.csv")}
      {tables && (
        <details>
          <summary>All hydrodynamic parameters</summary>
          <ResultTable rows={tables.test1_detail} csvName="bourne_test_1_conditions_detail.csv" stale={planStale} />
        </details>
      )}
    </>
  );

  function kpiSection(n: TestNo) {
    const out = outOf(n);
    return (
      <>
        <KpiEditor test={n} rows={kpis[n]} columns={columns(n)} metrics={metrics} units={units} onChange={(rows) => setKpis((k) => ({ ...k, [n]: rows }))} />
        <p>
          <button
            type="button"
            className="primary"
            disabled={assess.isPending || !planRun || planStale}
            title={!planRun || planStale ? "Update the test conditions for the current inputs first" : undefined}
            onClick={() => onAssess(n)}
          >
            Assess Test {n}
          </button>
        </p>
        {out && <TestResult n={n} out={out} columns={columns(n)} />}
      </>
    );
  }

  return (
    <>
      <PageTitle pageKey="Bourne_Protocol">Bourne Protocol</PageTitle>
      <CaseBar
        page="bourne-protocol"
        label={project.projectName || inputs.reactor}
        inputs={inputs}
        extra={{ project, kpis }}
        onImport={importCase}
        onMessage={setNotice}
      />
      {(options.isError || bourneOptions.isError) && <ErrorNote error={options.error ?? bourneOptions.error} />}
      <Segmented
        label="View"
        value={tab}
        options={[
          { code: "Protocol", label: "Protocol" },
          { code: "Plan", label: "Plan" },
        ]}
        onChange={(t) => setTab(t as "Protocol" | "Plan")}
      />

      {tab === "Protocol" ? (
        <>
          <p className={systemChanged ? "stale-note" : "muted"}>{status}</p>
          <p>
            Three tests show whether mixing matters and, if so, which scale controls it: <strong>micro</strong>,{" "}
            <strong>meso</strong> or <strong>macro</strong> (Bourne, 2003).
          </p>
          <details>
            <summary>Decision-tree flowsheet</summary>
            <img className="decision-tree" src="/vimages/general/bourne_protocol_decision_tree.png" alt="Bourne Protocol decision tree" />
          </details>

          <Card title="Project Information">
            <div className="prop-narrow">
              <PropertyTable
                groups={[
                  {
                    title: "Project",
                    rows: [
                      {
                        label: "Project name",
                        text: true,
                        value: project.projectName,
                        onChange: (projectName) => setProject({ ...project, projectName }),
                      },
                      { label: "Step", text: true, value: project.step, onChange: (step) => setProject({ ...project, step }) },
                      {
                        label: "Unit operation",
                        value: project.unitOperation,
                        options: [
                          { code: "", label: "- select -" },
                          ...(bourneOptions.data?.unit_operations ?? []).map((u) => ({ code: u, label: u })),
                        ],
                        onChange: (unitOperation) => setProject({ ...project, unitOperation }),
                      },
                      {
                        label: "Process version",
                        text: true,
                        value: project.processVersion,
                        onChange: (processVersion) => setProject({ ...project, processVersion }),
                      },
                    ],
                  },
                ]}
              />
            </div>
          </Card>

          <Card title="System Definition">
            <div className="grid-2 va-top">
              <div>
                {vesselSelect}
                <div className="form-row">{fluidSelect}</div>
                {operatingPanel}
                {inputError}
                {limits && (
                  <details>
                    <summary>Reactor limits</summary>
                    <ResultTable rows={limits} />
                  </details>
                )}
                {planBar(true)}
              </div>
              <div className="media-box">
                {media.data ? (
                  <VesselViewer media={media.data} name={inputs.reactor} />
                ) : media.isSuccess ? (
                  <p className="muted placeholder">No image or 3D model available for this vessel.</p>
                ) : null}
              </div>
            </div>
          </Card>

          {show(1) && (
            <Card title="Test 1 — Impeller Speed">
              <p>
                Vary the <strong>energy dissipation rate ε̄</strong> (EDR) 100× (0.1× to 10× the centre) at fixed volume. No change in the response means mixing is
                not limiting.
              </p>
              <section className="sub-section">
                <h3>
                  <span className="sub-step">1.1</span> Centre point &amp; test conditions
                </h3>
                {centreFields}
                {planUpdate}
                {tables && <Markdown>{tables.centre_info}</Markdown>}
                {test1Conditions}
              </section>

              <section className="sub-section">
                <h3>
                  <span className="sub-step">1.2</span> Fed-batch speed steps (optional)
                </h3>
              <Switch
                label="Fed-batch speed adjustments"
                checked={inputs.fedBatch}
                onChange={(on) =>
                  set({
                    fedBatch: on,
                    volumes: on && !inputs.volumes.length ? [String(round3(parse(inputs.V_L) * 2))] : inputs.volumes,
                  })
                }
              />
              {inputs.fedBatch && (
                <div className="grid-2 va-top">
                  <div>
                    <p className="muted">One row per milestone volume; speeds hold EDR ε̄ constant as the volume grows.</p>
                    <table className="data-table kpi-editor" aria-label="Milestone volumes">
                      <thead>
                        <tr>
                          <th>Volume (L)</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {inputs.volumes.map((v, k) => (
                          <tr key={k}>
                            <td>
                              <input
                                aria-label="Volume (L)"
                                type="number"
                                step="any"
                                value={v}
                                onChange={(e) => set({ volumes: inputs.volumes.map((x, j) => (j === k ? e.target.value : x)) })}
                              />
                            </td>
                            <td>
                              <button type="button" className="icon-btn" title="Delete row" onClick={() => set({ volumes: inputs.volumes.filter((_, j) => j !== k) })}>
                                ✕
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <button type="button" onClick={() => set({ volumes: [...inputs.volumes, nextVolume(inputs.volumes, parse(inputs.V_L))] })}>
                      Add volume
                    </button>
                  </div>
                  <div>
                    {planUpdate}
                    {tables && <ResultTable rows={tables.setpoints} csvName="bourne_test_1_speed_adjustments.csv" stale={planStale} />}
                    {tables?.setpoints_caption && <Markdown>{tables.setpoints_caption}</Markdown>}
                  </div>
                </div>
              )}
              </section>

              <section className="sub-section">
                <h3>
                  <span className="sub-step">1.3</span> Impeller speed vs fill volume
                </h3>
              {tables && !tables.has_speed_plan ? (
                <p className="muted">Single working volume - no speed-vs-volume plot.</p>
              ) : (
                <>
                  <p className="muted">
                    Lines hold each condition&apos;s EDR ε̄ as the fill changes. Black dot: centre point; diamonds: fed-batch steps;
                    dashed: RPM limits.
                  </p>
                  <div className="chart-narrow">
                    <Chart figure={planRun?.chart ?? undefined} height={380} />
                  </div>
                </>
              )}
              </section>

              <section className="sub-section">
                <h3>
                  <span className="sub-step">1.4</span> Measured responses
                </h3>
                <p>Add a row per KPI and enter the response at each condition.</p>
                <details>
                  <summary>How KPIs are judged</summary>
                  <ul>
                    <li>
                      A KPI is <strong>sensitive</strong> if it changes from the centre by more than its threshold (5% for yield,
                      conversion, purity, selectivity; 10% for impurities and particle size) and by more than twice the noise
                      (optional Std dev).
                    </li>
                    <li>
                      The test is <em>sensitive</em> if any critical KPI (impurity, selectivity) or every KPI is sensitive,{" "}
                      <em>not sensitive</em> if none is, otherwise <em>inconclusive</em>.
                    </li>
                  </ul>
                </details>
              {kpiSection(1)}
              </section>
            </Card>
          )}

          {show(2) && (
            <Card title="Test 2 — Feed Rate / Time">
              <p>
                Keep EDR ε̄ at the centre and vary the <strong>feed rate</strong> 9×. No change means <strong>micromixing</strong>{" "}
                controls; a change points to mesomixing.
              </p>
              <section className="sub-section">
                <h3>
                  <span className="sub-step">2.1</span> Feed definition &amp; test conditions
                </h3>
                {feedFields}
                {planUpdate}
                {conditions(tables?.test2, "bourne_test_2_conditions.csv")}
              </section>
              <section className="sub-section">
                <h3>
                  <span className="sub-step">2.2</span> Measured responses
                </h3>
                <p className="muted">KPIs carry over from Test 1.</p>
                {kpiSection(2)}
              </section>
            </Card>
          )}

          {show(3) && (
            <Card title="Test 3 — Feed Location">
              <p>
                Keep EDR ε̄ and feed rate; move the feed point between low- and high-turbulence zones. No change means{" "}
                <strong>macromixing</strong> controls; a change means mesomixing.
              </p>
              <section className="sub-section">
                <h3>
                  <span className="sub-step">3.1</span> Feed locations &amp; test conditions
                </h3>
                <p className="muted">
                  Default dissipation ratios are illustrative - use measured or CFD values if you have them.
                </p>
                {ratioFields}
                {planUpdate}
                {conditions(tables?.test3, "bourne_test_3_conditions.csv")}
              </section>
              <section className="sub-section">
                <h3>
                  <span className="sub-step">3.2</span> Measured responses
                </h3>
                <p className="muted">KPIs carry over from Test 2.</p>
                {kpiSection(3)}
              </section>
            </Card>
          )}

          {latest && (
            <Card title="Summary">
              <OutcomeDashboard out={latest.out} />
              <h3>Export</h3>
              <p className="muted">
                The PDF records the system, tests and conclusion. The CSV feeds Step 1 of the Reaction Sensitivity Protocol.
              </p>
              <p className="button-row">
                <button type="button" className="primary" disabled={download.isPending} onClick={() => download.mutate("pdf")}>
                  Download PDF report
                </button>{" "}
                <button type="button" className="primary" disabled={download.isPending} onClick={() => download.mutate("csv")}>
                  Download Sensitivity CSV
                </button>
              </p>
            </Card>
          )}
        </>
      ) : (
        <>
          <h2>Experimental plan</h2>
          <p>
            Conditions for all three tests. No need to start the protocol; inputs are shared with the Protocol tab. Set the
            inputs, then calculate the conditions.
          </p>
          <Card title="System">
            <div className="form-row">
              {vesselSelect}
              {fluidSelect}
            </div>
            {operatingPanel}
            {inputError}
            {limits && <ResultTable rows={limits} />}
          </Card>
          <Card title="Test 1: impeller speed">
            {centreFields}
            {planBar()}
            {tables && <Markdown>{tables.centre_info}</Markdown>}
            {test1Conditions}
          </Card>
          <Card title="Test 2: feed rate / time">
            {feedFields}
            {planUpdate}
            {conditions(tables?.test2, "bourne_test_2_conditions.csv")}
          </Card>
          <Card title="Test 3: feed location">
            <p className="muted">
              Centre speed and feed rate stay fixed. Default dissipation ratios are illustrative - use measured or CFD values if you
              have them.
            </p>
            {ratioFields}
            {planUpdate}
            {conditions(tables?.test3, "bourne_test_3_conditions.csv")}
          </Card>
        </>
      )}
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
    </>
  );
}
