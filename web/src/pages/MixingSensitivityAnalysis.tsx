import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { api, postForFile, unwrap } from "../api/client";
import { CaseBar } from "../components/CaseBar";
import { ActionList, Pill, VerdictBanner } from "../components/Insights";
import { NoticeBar, useNotice } from "../components/Notice";
import { PropertyTable } from "../components/PropertyTable";
import { ResultTable } from "../components/ResultTable";
import { ComputeStatus, ErrorNote, PageLink, PageTitle } from "../components/ui";
import { useAutoCompute } from "../hooks";
import { usePageState, type CaseFile } from "../state/pageState";
import { downloadBlob } from "./assessment/model";
import {
  INITIAL, buildRequest, localDate, mergeDeep, nextVersion, workedExample, type Inputs, type MsaResult,
} from "./msa/model";
import { Bullets, Panel, Reference, rowsFor, type StageProps } from "./msa/parts";
import { Roadmap, reveal } from "./msa/Roadmap";
import { Stage0 } from "./msa/Stage0";
import { Stage1 } from "./msa/Stage1";
import { Stage2, type VesselInfo } from "./msa/Stage2";
import { Stage3 } from "./msa/Stage3";
import { Stage4 } from "./msa/Stage4";
import { Stage5 } from "./msa/Stage5";

const EXAMPLE_VESSEL = "TSHO Optimax-1001";

const pair = (r: number[]): [number, number] | null => (r.length >= 2 ? [r[0], r[1]] : null);
const vesselInfo = (
  v: { D_imp_m?: number | null; Np: number; N_rpm_range: number[]; V_L_range: number[] } | undefined,
): VesselInfo | null => (v ? { D_imp_m: v.D_imp_m ?? null, Np: v.Np, N: pair(v.N_rpm_range), V: pair(v.V_L_range) } : null);

/** Stage tracker: one tile per stage with its gate status; each links to the stage (opening it if collapsed). */
function Tracker({ stages }: { stages: MsaResult["summary"]["stages"] }) {
  return (
    <ol className="stages msa-tracker">
      {stages.map((st) => (
        <li key={st.stage} className={`stage tone-${st.tone}`}>
          <a
            href={`#msa-stage-${st.stage}`}
            className="msa-tracker-link"
            onClick={() => {
              const panel = document.getElementById(`msa-stage-${st.stage}`);
              if (panel) reveal(panel);
            }}
          >
            <span className="stage-dot">{st.stage}</span>
            <span className="stage-label">{st.label.replace(/^Stage \d · /, "")}</span>
          </a>
          <Pill tone={st.tone}>{st.status}</Pill>
          <div className="stage-detail">{st.detail}</div>
        </li>
      ))}
    </ol>
  );
}

// Development lock: change the password here. Unlocking lasts for the browser session (survives refreshes).
const DEV_PASSWORD = "mixing-dev";
const UNLOCK_KEY = "msa-dev-unlocked";

export function MixingSensitivityAnalysis() {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(UNLOCK_KEY) === "1");
  const [attempt, setAttempt] = useState("");
  const [wrong, setWrong] = useState(false);

  if (unlocked) return <MixingSensitivityAnalysisContent />;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (attempt === DEV_PASSWORD) {
      sessionStorage.setItem(UNLOCK_KEY, "1");
      setUnlocked(true);
    } else {
      setWrong(true);
    }
  }

  return (
    <>
      <PageTitle pageKey="Mixing_Sensitivity_Analysis">Mixing Sensitivity Analysis</PageTitle>
      <p>This page is under development. Enter the password to continue.</p>
      <form className="run-bar" onSubmit={submit}>
        <input
          type="password"
          autoFocus
          aria-label="Password"
          value={attempt}
          onChange={(e) => {
            setAttempt(e.target.value);
            setWrong(false);
          }}
        />
        <button type="submit" className="primary">
          Unlock
        </button>
        {wrong && <span className="muted">Incorrect password.</span>}
      </form>
    </>
  );
}

function MixingSensitivityAnalysisContent() {
  const { notice, setNotice } = useNotice();
  const qc = useQueryClient();
  const [inputs, setInputs] = usePageState<Inputs>("inputs", INITIAL);
  const [last, setLast] = usePageState<{ key: string; res: MsaResult } | null>("result", null);
  const content = useRef<HTMLDivElement>(null); // the panels the road map lists

  const db = useQuery({ queryKey: ["options"], queryFn: async () => unwrap(await api.GET("/api/v1/options")) });
  const opt = useQuery({
    queryKey: ["msa-options"],
    queryFn: async () => unwrap(await api.GET("/api/v1/msa/options")),
    staleTime: Infinity,
  });
  const vesselQuery = (name: string) => ({
    queryKey: ["vessel-defaults", name],
    queryFn: async () => unwrap(await api.GET("/api/v1/assessment/vessel-defaults/{name}", { params: { path: { name } } })),
    staleTime: 60_000,
  });
  const labVessel = useQuery({ ...vesselQuery(inputs.screen.reactor), enabled: !!inputs.screen.reactor });
  const plantVessel = useQuery({ ...vesselQuery(inputs.timescales.plant_reactor), enabled: !!inputs.timescales.plant_reactor });

  const update: StageProps["update"] = (section, patch) =>
    setInputs((i) => ({ ...i, [section]: { ...i[section], ...patch } }));
  const report = (p: Promise<unknown>) => void p.catch((e: Error) => setNotice({ kind: "error", text: e.message }));

  async function onReaction(name: string) {
    update("system", { reaction_name: name });
    if (!name) return;
    const d = unwrap(await api.GET("/api/v1/kinetics/defaults", { params: { query: { reaction: name } } }));
    setInputs((i) => ({
      ...i,
      system: { ...i.system, reaction_name: name, T_C: String(d.T_C), fluid: d.fluid ?? i.system.fluid },
      chemistry:
        d.k > 0
          ? { ...i.chemistry, tr_source: "rate_constant", order: d.order, k: String(d.k), c_a0_mol_L: String(d.C0_mol_L) }
          : d.t_rxn_s > 0
            ? { ...i.chemistry, tr_source: "direct", t_r_s: String(d.t_rxn_s) }
            : i.chemistry,
    }));
  }
  async function onLabReactor(name: string) {
    update("screen", { reactor: name });
    if (!name) return;
    const v = await qc.fetchQuery(vesselQuery(name));
    update("screen", { reactor: name, V_L: String(v.V_L), D_imp_m: "", Np: "" });
  }
  async function onPlantReactor(name: string) {
    update("timescales", { plant_reactor: name });
    if (!name) return;
    const v = await qc.fetchQuery(vesselQuery(name));
    update("timescales", { plant_reactor: name, plant_N_rpm: String(v.N_rpm), plant_V_L: String(v.V_L) });
  }
  async function onParticle(name: string) {
    update("timescales", { particle: name });
    if (!name) return;
    const part = unwrap(await api.GET("/api/v1/particles/{name}", { params: { path: { name } } })) as Record<string, unknown>;
    const positive = (v: unknown) => (Number(v) > 0 ? String(Number(v)) : undefined);
    setInputs((i) => ({
      ...i,
      timescales: {
        ...i.timescales, particle: name,
        rho_p: positive(part.rho_p_kg_m3) ?? i.timescales.rho_p,
        d50: positive(part.d50_um) ?? i.timescales.d50,
        loading: i.timescales.loading || "5",
      },
    }));
  }

  // --- assessment: follows the inputs --------------------------------------------------
  const body = useMemo(() => buildRequest(inputs), [inputs]);
  const key = useMemo(() => JSON.stringify(body), [body]);
  const auto = useAutoCompute({
    requestKey: key,
    resultKey: last?.key ?? null,
    run: async () => unwrap(await api.POST("/api/v1/msa/assess", { body })),
    onResult: (res, resultKey) => setLast({ key: resultKey, res }),
  });
  const res = last?.res;
  const stale = !!last && last.key !== key;

  const pdf = useMutation({
    mutationFn: () => postForFile("/api/v1/reports/msa", { assessment: body }),
    onSuccess: ({ blob, filename }) => downloadBlob(blob, filename),
    onError: (e: Error) => setNotice({ kind: "error", text: e.message }),
  });

  function importCase(file: CaseFile) {
    setInputs(mergeDeep(INITIAL, file.inputs));
  }
  function loadExample() {
    const reactors = db.data?.reactors ?? [];
    setInputs(workedExample(reactors.includes(EXAMPLE_VESSEL) ? EXAMPLE_VESSEL : (reactors[0] ?? "")));
    setNotice({ kind: "info", text: "Worked example loaded (hypothetical values)." });
  }
  function newVersion() {
    setInputs((i) => nextVersion(i, localDate()));
    setNotice({ kind: "info", text: "New version started; approvals cleared." });
  }

  if (!opt.data) return opt.isError ? <ErrorNote error={opt.error} /> : <p>Loading…</p>;
  const p: StageProps = { i: inputs, update, res, opt: opt.data, db: db.data };
  const record = rowsFor(p, "record");
  const lowRisk = res?.stage0.low_risk ?? false;
  const insensitive = res?.stage3.classification === "insensitive";

  return (
    <>
      <PageTitle pageKey="Mixing_Sensitivity_Analysis">Mixing Sensitivity Analysis</PageTitle>
      <CaseBar
        page="mixing-sensitivity-analysis"
        label={[inputs.record.project_name, inputs.record.step_id, `v${inputs.record.record_version}`].filter(Boolean).join("_")}
        inputs={inputs}
        onImport={importCase}
        onMessage={setNotice}
      />
      {db.isError && <ErrorNote error={db.error} />}
      <p>
        Find out <strong>whether a reaction step is sensitive to mixing</strong>, by which mechanism, and{" "}
        <strong>whether the chosen reactor can run it</strong>. Work through the stages; each ends at a gate, and the
        page updates as you type. For a quick check use <PageLink pageKey="Mixing_Sensitivity" />; for the screen alone,{" "}
        <PageLink pageKey="Bourne_Protocol" />.
      </p>
      <div className="run-bar">
        <button type="button" onClick={loadExample} disabled={!db.data}>
          Load example
        </button>
        <button type="button" onClick={newVersion} title="Repeat the assessment as a new version linked to this one">
          New version
        </button>
        <ComputeStatus pending={auto.pending} error={auto.error} onRetry={auto.retry} />
      </div>
      <details>
        <summary>Workflow diagram</summary>
        <img className="decision-tree msa-figure" src="/vimages/general/msa_workflow.png" alt="Mixing sensitivity workflow: Stages 0 to 5 with Gates 0 to 5" />
      </details>
      <details>
        <summary>Overall scale-up workflow</summary>
        <img className="decision-tree msa-figure-tall" src="/vimages/general/msa_scale_up_workflow.png" alt="Overall scale-up workflow: activities 1 to 6, decision gates and fit-gap options" />
      </details>

      {res && (
        <div className={stale ? "is-stale-block" : undefined}>
          <VerdictBanner tone={res.summary.verdict.kind} eyebrow="Assessment status" title={res.summary.verdict.headline}>
            {res.summary.verdict.detail && <p>{res.summary.verdict.detail}</p>}
          </VerdictBanner>
          <Tracker stages={res.summary.stages} />
        </div>
      )}

      <div className="msa-layout">
        <Roadmap content={content} stages={res?.summary.stages} />
        <div className="msa-content" ref={content}>
          <Panel id="msa-record" label="Assessment record" title="Assessment record">
            <div className="grid-2 prop-grid">
              <PropertyTable
                groups={[
                  {
                    title: "Record",
                    rows: [
                      record.text("project_name", "Project name"),
                      record.text("process_version", "Process version"),
                      record.text("assessor", "Assessor"),
                    ],
                  },
                ]}
              />
              <PropertyTable
                groups={[
                  {
                    title: "Version",
                    rows: [
                      record.text("record_version", "Record version"),
                      record.text("previous_version", "Previous version"),
                      record.text("date", "Date", localDate()),
                    ],
                  },
                ]}
              />
            </div>
            <Reference title="When to repeat the assessment">
              <Bullets items={opt.data.strings.triggers ?? []} />
              <p className="muted">Export the inputs and the PDF report before starting a new version.</p>
            </Reference>
          </Panel>

          <Stage0 {...p} />
          {lowRisk ? (
            <Panel id="msa-stages-skipped" label="Stages 1–5" title="Stages 1–5">
              <p>
                Not required: Gate 0 gives a <strong>low triage risk</strong>, so standard scale-up applies.
              </p>
            </Panel>
          ) : (
            <>
              <Stage1 {...p} onReaction={(name) => report(onReaction(name))} />
              <Stage2 {...p} onLabReactor={(name) => report(onLabReactor(name))} lab={vesselInfo(labVessel.data)} />
              <Stage3
                {...p}
                onPlantReactor={(name) => report(onPlantReactor(name))}
                onParticle={(name) => report(onParticle(name))}
                plant={vesselInfo(plantVessel.data)}
              />
              <Stage4 {...p} />
              {!insensitive && <Stage5 {...p} />}
            </>
          )}

          <Panel id="msa-summary" label="Summary and report" title="Summary and report">
            {res ? (
              <div className={stale ? "is-stale-block" : undefined}>
                <VerdictBanner tone={res.summary.verdict.kind} eyebrow="Overall result" title={res.summary.verdict.headline}>
                  {res.summary.verdict.detail && <p>{res.summary.verdict.detail}</p>}
                </VerdictBanner>
                {res.summary.actions.length > 0 && (
                  <>
                    <h3>Next actions</h3>
                    <ActionList items={res.summary.actions} />
                  </>
                )}
                <h3>Scale-up decisions</h3>
                <ResultTable rows={res.summary.scale_up_path} />
              </div>
            ) : (
              <p className="muted">The result appears once Stage 0 has answers.</p>
            )}
            <h3>Report</h3>
            <p>PDF of the full record: inputs, results and every gate checklist.</p>
            <button type="button" className="primary" disabled={pdf.isPending || stale || auto.pending} onClick={() => pdf.mutate()}>
              {pdf.isPending ? "Building the report…" : "Download PDF report"}
            </button>
            <Reference title="Report contents">
              <ol>
                {(opt.data.strings.report_template ?? []).map((text, k) => (
                  <li key={k}>{text}</li>
                ))}
              </ol>
            </Reference>
            <Reference title="Limitations">
              <p>{opt.data.limitations}</p>
            </Reference>
          </Panel>
        </div>
      </div>
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
    </>
  );
}
