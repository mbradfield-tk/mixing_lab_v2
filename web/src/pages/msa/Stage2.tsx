import { InsightCard, InsightGrid, Pill, TableDetails } from "../../components/Insights";
import { PropertyTable } from "../../components/PropertyTable";
import { formatSig } from "../../format";
import { VARIABLE_LABEL, type ExtraRun } from "./model";
import {
  Blocked, Bullets, GateBox, Reference, Section, StageCard, TextArea, items, rowsFor,
  type StageProps,
} from "./parts";

export interface VesselInfo {
  D_imp_m: number | null;
  Np: number | null;
  N: [number, number] | null;
  V: [number, number] | null;
}

const CENTRES = [
  { code: "default", label: "Default 0.2 W/kg" },
  { code: "plant", label: "Plant P/m (Stage 3)" },
  { code: "custom_pm", label: "Custom P/m" },
  { code: "custom_rpm", label: "Custom lab speed" },
];
const fmt = (x: number | null | undefined, sig = 3) => (x === null || x === undefined ? "—" : formatSig(x, sig));
const BLANK_RUN: ExtraRun = { system: "", variable: "", level: "", response: "" };

/** Stage 2 - Screening experiments: the run table, responses and Gate 2. */
export function Stage2(p: StageProps & { onLabReactor: (name: string) => void; lab: VesselInfo | null }) {
  const { i, opt, res, db, lab } = p;
  const s = i.screen;
  const set = (patch: Partial<typeof s>) => p.update("screen", patch);
  const row = rowsFor(p, "screen");
  const s2 = res?.stage2;
  const fed = res?.stage0.fed ?? true;
  const unit = i.triage.unit.trim();
  const locations = items(opt, "locations");
  const sources = items(opt, "value_sources");
  const suggestions = s2?.phase_suggestions ?? [];
  const setRun = (k: number, patch: Partial<ExtraRun>) =>
    set({ extra_runs: s.extra_runs.map((r, j) => (j === k ? { ...r, ...patch } : r)) });

  return (
    <StageCard
      n={2}
      opt={opt}
      gate={s2?.gate}
      lead={
        <p>
          Stress-test the real process: hold the chemistry constant and vary only agitation (as{" "}
          <strong>power per mass</strong>), feed time and feed location. Runs stay inside the Stage 0 safe ranges.
        </p>
      }
    >
      <Section id="msa-s2-setup" title="Reactor and centre point">
        <div className="grid-2 prop-grid">
          <PropertyTable
            groups={[
              {
                title: "Laboratory reactor",
                rows: [
                  {
                    label: "Vessel",
                    value: s.reactor,
                    options: [{ code: "", label: "- select -" }, ...(db?.reactors ?? []).map((r) => ({ code: r, label: r }))],
                    onChange: (v) => p.onLabReactor(v),
                  },
                  row.number("V_L", "Working volume", "L", { positive: true, placeholder: lab?.V ? `${lab.V[0]}–${lab.V[1]}` : "" }),
                  row.number("D_imp_m", "Impeller diameter D", "m", { positive: true, placeholder: lab?.D_imp_m ? `${lab.D_imp_m} (record)` : "" }),
                  row.number("Np", "Power number Po", "–", { positive: true, placeholder: lab?.Np ? `${lab.Np} (record)` : "" }),
                ],
              },
              {
                title: "Centre point",
                rows: [
                  row.select("centre", "Centre point", CENTRES),
                  row.number("centre_pm_W_kg", "Centre P/m", "W/kg", { positive: true, hidden: s.centre !== "custom_pm" }),
                  row.number("centre_rpm", "Centre speed", "RPM", { positive: true, hidden: s.centre !== "custom_rpm" }),
                  row.number("feed_time_min", "Centre feed time t_f0", "min", { min: 0, hidden: !fed }),
                  row.number("feed_volume_mL", "Volume fed", "mL", { min: 0, hidden: !fed }),
                  row.number("extension_feed_time_min", "Extended feed time (if no plateau)", "min", { min: 0, hidden: !fed }),
                ],
              },
            ]}
          />
          <PropertyTable
            groups={[
              {
                title: "Physical limits",
                rows: [
                  row.number("n_low_limit_rpm", "Lowest speed", "RPM", { min: 0 }),
                  row.text("low_limit_reason", "What sets it", "e.g. just-suspended speed N_js"),
                  row.number("n_high_limit_rpm", "Highest speed", "RPM", { min: 0 }),
                  row.text("high_limit_reason", "What sets it", "e.g. onset of surface aeration"),
                ],
              },
              {
                title: "Feed location and ε_loc/ε̄",
                rows: [
                  row.select("baseline_location", "Baseline feed location", locations, { hidden: !fed }),
                  row.select("other_location", "Run 6 feed location", [{ code: "", label: "Opposite of the baseline" }, ...locations], { hidden: !fed }),
                  row.number("phi_surface", "ε_loc/ε̄ at the surface", "–", { positive: true, optional: false }),
                  row.number("phi_bulk", "ε_loc/ε̄ in the bulk", "–", { positive: true, optional: false }),
                  row.number("phi_impeller", "ε_loc/ε̄ in the impeller zone", "–", { positive: true, optional: false }),
                  row.select("phi_source", "Source", sources),
                ],
              },
            ]}
          />
        </div>
        <p className="muted">
          Rule of thumb for ε_loc/ε̄: 0.1 at the surface, 1 in the bulk, 2 at the impeller. Run agitation first, then feed
          time, then feed location.
        </p>
      </Section>

      {s2 && (
        <>
          <Section id="msa-s2-runs" title="Run table">
            <Blocked text={s2.blocked} />
            {!s2.blocked && (
              <>
                <p>
                  {s2.centre_note} {s2.window}
                </p>
                <div className="table-scroll">
                  <table className="results msa-runs">
                    <thead>
                      <tr>
                        <th>Run</th>
                        <th className="num">N (RPM)</th>
                        <th className="num">P/m (W/kg)</th>
                        {fed && <th className="num">Feed time (min)</th>}
                        {fed && <th>Feed location</th>}
                        {fed && <th className="num">ε_loc/ε̄</th>}
                        <th>Response{unit && ` (${unit})`}</th>
                        <th className="num">Δ vs baseline</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s2.runs.map((r) => (
                        <tr key={r.id}>
                          <th scope="row" title={r.purpose}>
                            {r.label}
                            {r.notes.length > 0 && <div className="muted msa-run-note">{r.notes.join("; ")}</div>}
                          </th>
                          <td className="num">{fmt(r.N_rpm, 3)}</td>
                          <td className="num">{fmt(r.pm_W_kg)}</td>
                          {fed && <td className="num">{fmt(r.feed_time_min)}</td>}
                          {fed && <td>{r.location}</td>}
                          {fed && <td className="num">{fmt(r.phi)}</td>}
                          <td>
                            <input
                              type="number"
                              step="any"
                              aria-label={`Response of run ${r.id}`}
                              value={s.responses[r.id] ?? ""}
                              placeholder={r.id === "1" && r.response !== null && r.response !== undefined ? `${fmt(r.response)} (baseline mean)` : ""}
                              onChange={(e) => set({ responses: { ...s.responses, [r.id]: e.target.value } })}
                            />
                          </td>
                          <td className="num">{r.delta === null || r.delta === undefined ? "—" : (r.delta > 0 ? "+" : "") + fmt(r.delta)}</td>
                          <td>
                            {r.id === "1" ? (
                              <Pill tone="info">Reference</Pill>
                            ) : r.significant === null || r.significant === undefined ? (
                              <Pill tone="unknown">Not yet run</Pill>
                            ) : r.significant ? (
                              <Pill tone="critical">Significant</Pill>
                            ) : (
                              <Pill tone="ok">Within noise</Pill>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TableDetails rows={s2.run_table} csvName="mixing_screen_run_table.csv" summary="Full run table" />
                {s2.warnings.map((w, k) => (
                  <p key={k} className="stale-note">
                    ⚠️ {w}
                  </p>
                ))}
              </>
            )}
          </Section>

          {suggestions.length > 0 && (
            <Section id="msa-s2-phase" title="Phase-specific runs">
              {suggestions.map((sg) => (
                <p key={sg.tag}>
                  <strong>{sg.system}:</strong> {sg.variables.join("; ")}. <span className="muted">{sg.indicates}</span>
                </p>
              ))}
              <div className="table-scroll">
                <table className="msa-questions">
                  <thead>
                    <tr>
                      <th>System</th>
                      <th>Variable</th>
                      <th>Level</th>
                      <th>Response{unit && ` (${unit})`}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {s.extra_runs.map((x, k) => (
                      <tr key={k}>
                        <td>
                          <select aria-label="System" value={x.system} onChange={(e) => setRun(k, { system: e.target.value, variable: "" })}>
                            <option value="">- select -</option>
                            {suggestions.map((sg) => (
                              <option key={sg.tag} value={sg.tag}>
                                {sg.system}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            aria-label="Variable perturbed"
                            list={`msa-variables-${x.system}`}
                            value={x.variable}
                            onChange={(e) => setRun(k, { variable: e.target.value })}
                          />
                        </td>
                        <td>
                          <input aria-label="Level" value={x.level} placeholder="e.g. 0.8 N_js" onChange={(e) => setRun(k, { level: e.target.value })} />
                        </td>
                        <td>
                          <input type="number" step="any" aria-label="Response" value={x.response} onChange={(e) => setRun(k, { response: e.target.value })} />
                        </td>
                        <td>
                          <button type="button" onClick={() => set({ extra_runs: s.extra_runs.filter((_, j) => j !== k) })}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {suggestions.map((sg) => (
                <datalist key={sg.tag} id={`msa-variables-${sg.tag}`}>
                  {sg.variables.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              ))}
              <button
                type="button"
                onClick={() => set({ extra_runs: [...s.extra_runs, { ...BLANK_RUN, system: suggestions[0]?.tag ?? "" }] })}
              >
                Add run
              </button>
            </Section>
          )}

          <Section id="msa-s2-results" title="Results">
            {s2.variables.length > 0 && (
              <>
                <h4>Result per variable</h4>
                <InsightGrid>
                  {s2.variables.map((v) => (
                    <InsightCard key={v.variable} tone={v.kind} title={v.variable} status={VARIABLE_LABEL[v.status]}>
                      <p>{v.detail}</p>
                    </InsightCard>
                  ))}
                </InsightGrid>
              </>
            )}
            {(s2.interpretation || s2.tf_crit) && (
              <div className="result-box">
                {s2.candidates.length > 0 && (
                  <p>
                    <strong>Candidate mechanism:</strong> {s2.candidates.join(", ")}
                  </p>
                )}
                {s2.interpretation && <p>{s2.interpretation}</p>}
                {s2.tf_crit && (
                  <p>
                    <strong>Critical feed time.</strong> {s2.tf_crit}
                  </p>
                )}
              </div>
            )}
            <TextArea
              label="Test reaction (optional, e.g. Villermaux–Dushman)"
              value={s.test_reaction}
              onChange={(test_reaction) => set({ test_reaction })}
              placeholder="Useful when kinetics are unavailable"
            />
          </Section>
          <Section id="msa-s2-gate" title="Gate 2">
            <GateBox gate={s2.gate} />
          </Section>
        </>
      )}
      <Reference title="What each mechanism responds to" rows={opt.tables.mechanism_variables}>
        <Bullets
          items={[
            "No significant change in any run → likely insensitive (confirm in Stage 3).",
            "Follows N and feed location, not t_f → micromixing.",
            "Improves with longer t_f up to a plateau → mesomixing; the plateau gives t_f,crit.",
            "Depends on t_f near θ95 and on feed position → macromixing.",
          ]}
        />
      </Reference>
      <Reference title="Phase-specific runs" rows={opt.tables.phase_screen} />
    </StageCard>
  );
}
