import { Segmented, Switch } from "../../components/Form";
import { InsightCard, InsightGrid, LogScale, StatGrid, TableDetails, VerdictBanner } from "../../components/Insights";
import { PropertyTable, type PropertyGroup } from "../../components/PropertyTable";
import { ResultTable } from "../../components/ResultTable";
import { formatSig } from "../../format";
import { DA_ZONES, type CatalystRun, type Tone } from "./model";
import {
  Blocked, Bullets, GateBox, Reference, Section, StageCard, TextArea, items, rowsFor,
  type StageProps,
} from "./parts";
import type { VesselInfo } from "./Stage2";

const MODES = [
  { code: "provisional", label: "Not selected (defaults)" },
  { code: "vessel", label: "Selected vessel" },
];
const TREND_TONE: Record<string, Tone> = { consistent: "ok", discrepancy: "critical", pending: "unknown" };
const TREND_LABEL: Record<string, string> = { consistent: "Consistent", discrepancy: "Discrepancy", pending: "Not yet run" };
const CLASS_TONE: Record<string, Tone> = { sensitive: "critical", insensitive: "ok", inconclusive: "warning", pending: "unknown" };
const fmt = (x: number | null | undefined, sig = 3) => (x === null || x === undefined ? "—" : formatSig(x, sig));

/** Stage 3 - Time scales and Damköhler numbers, multiphase analysis, CFD decision and Gate 3. */
export function Stage3(
  p: StageProps & { onPlantReactor: (name: string) => void; onParticle: (name: string) => void; plant: VesselInfo | null },
) {
  const { i, opt, res, db, plant } = p;
  const ts = i.timescales;
  const set = (patch: Partial<typeof ts>) => p.update("timescales", patch);
  const row = rowsFor(p, "timescales");
  const s3 = res?.stage3;
  const tags = new Set(res?.stage0.tags.map((t) => t.tag) ?? []);
  const fed = res?.stage0.fed ?? true;
  const provisional = ts.plant_mode === "provisional";
  const sources = items(opt, "value_sources");
  const locations = items(opt, "locations");
  const solids = tags.has("SOLID_LIQUID") || tags.has("GAS_LIQUID_SOLID");
  const gas = tags.has("GAS_LIQUID") || tags.has("GAS_LIQUID_SOLID");
  const gls = tags.has("GAS_LIQUID_SOLID");
  const ll = tags.has("LIQUID_LIQUID");
  const setTest = (k: number, patch: Partial<CatalystRun>) =>
    set({ catalyst_test: ts.catalyst_test.map((r, j) => (j === k ? { ...r, ...patch } : r)) });

  const multiphase: PropertyGroup[] = [
    ...(solids
      ? [
          {
            title: "Solids",
            rows: [
              { label: "Particle (database)", value: ts.particle, options: ["", ...(db?.particles ?? [])], onChange: (v: string) => p.onParticle(v) },
              row.number("rho_p", "Particle density ρ_s", "kg/m³", { positive: true }),
              row.number("d50", "Particle size d_p", "µm", { positive: true }),
              row.number("loading", "Solids loading X", "g / 100 g liquid", { min: 0 }),
              row.number("zwietering_S", "Zwietering S", "–", { positive: true }),
              row.number("gmb_z", "GMB z", "–", { positive: true }),
            ],
          },
        ]
      : []),
    ...(gas
      ? [
          {
            title: "Gas",
            rows: [
              row.number("lab_vvm", "Lab gas rate (blank = headspace)", "vvm", { min: 0 }),
              row.number("plant_vvm", "Plant gas rate (blank = headspace)", "vvm", { min: 0 }),
              row.number("lab_kla_1_s", "Measured k_La, lab", "1/s", { positive: true, placeholder: "correlation" }),
              row.number("plant_kla_1_s", "k_La, plant", "1/s", { positive: true, placeholder: "correlation" }),
              row.select("plant_kla_source", "Source of the plant k_La", sources, { hidden: !ts.plant_kla_1_s.trim() }),
              ...(gls ? [row.number("njsg_slope", "Rise of N_js with gas rate (N_jsg)", "1/s per vvm", { min: 0 })] : []),
            ],
          },
        ]
      : []),
    ...(ll
      ? [
          {
            title: "Liquid–liquid",
            rows: [
              row.number("phi_d", "Dispersed-phase volume fraction φ", "–", { min: 0, max: 0.99 }),
              row.number("rho_d_kg_m3", "Dispersed-phase density", "kg/m³", { min: 0 }),
              row.number("sigma_N_m", "Interfacial tension σ", "N/m", { min: 0 }),
            ],
          },
        ]
      : []),
    ...(solids || gas || ll
      ? [
          {
            title: "Interphase reaction",
            rows: [
              row.number("c_star_mol_L", "Equilibrium concentration c*", "mol/L", { min: 0 }),
              row.number("r_max_mol_L_s", "Maximum intrinsic rate r_max", "mol/(L·s)", { min: 0 }),
              ...(gls
                ? [
                    row.number("catalyst_w_kg_m3", "Catalyst loading w", "kg/m³", { min: 0 }),
                    row.number("eta_kr_m3_kg_s", "η·k_r", "m³/(kg·s)", { min: 0 }),
                  ]
                : []),
              ...(gas || ll
                ? [
                    row.number("k2_L_mol_s", "Film reaction k₂", "L/(mol·s)", { min: 0 }),
                    row.number("c_B_mol_L", "Liquid reactant c_B", "mol/L", { min: 0 }),
                    row.number("D_A_m2_s", "Diffusivity D_A", "m²/s", { min: 0, placeholder: "fluid value" }),
                  ]
                : []),
            ],
          },
        ]
      : []),
  ];

  return (
    <StageCard
      n={3}
      opt={opt}
      gate={s3?.gate}
      lead={
        <p>
          <strong>Da = mixing time / reaction time</strong>, for every screening run and for the plant. The experiment is
          the evidence; the calculation explains it and extends it to plant scale. Plant data are needed from here on.
        </p>
      }
    >
      <Section id="msa-s3-plant" title="Plant condition">
        <Segmented label="Plant vessel" value={ts.plant_mode} onChange={(v) => set({ plant_mode: v as typeof ts.plant_mode })} options={MODES} />
        <div className="grid-2 prop-grid">
          <PropertyTable
            groups={[
              {
                title: provisional ? "Provisional plant vessel (standard geometry, H = T)" : "Plant vessel",
                rows: [
                  {
                    label: "Vessel",
                    value: ts.plant_reactor,
                    hidden: provisional,
                    options: [{ code: "", label: "- select -" }, ...(db?.reactors ?? []).map((r) => ({ code: r, label: r }))],
                    onChange: (v) => p.onPlantReactor(v),
                  },
                  row.number("plant_N_rpm", "Speed N", "RPM", {
                    positive: true, hidden: provisional, placeholder: plant?.N ? `${plant.N[0]}–${plant.N[1]}` : "",
                  }),
                  row.number("plant_V_L", "Fill volume", "L", {
                    positive: true,
                    placeholder: provisional ? `${i.triage.scale_target_L || "target scale"} (Stage 0)` : plant?.V ? `${plant.V[0]}–${plant.V[1]}` : "",
                  }),
                  row.number("plant_pm_W_kg", "Mean ε̄ = P/m", "W/kg", { positive: true, hidden: !provisional }),
                  row.number("plant_d_over_t", "D/T", "–", { positive: true, max: 0.99, hidden: !provisional }),
                  row.number("plant_Po", "Power number Po", "–", { positive: true, hidden: !provisional }),
                ],
              },
              {
                title: "Plant feed",
                rows: fed
                  ? [
                      row.select("plant_feed_location", "Feed location", locations),
                      row.number("plant_feed_time_min", "Feed time t_f", "min", { min: 0 }),
                      row.number("plant_feed_volume_L", "Volume fed", "L", { min: 0 }),
                      row.number("plant_feed_pipe_id_mm", "Feed-pipe inner diameter", "mm", { min: 0 }),
                    ]
                  : [{ label: "Feed", value: "Not fed (batch)", readOnly: true }],
              },
            ]}
          />
          <PropertyTable
            groups={[
              {
                title: "Local values from CFD or measurement (blank = correlation)",
                rows: [
                  row.number("plant_phi", "ε_loc/ε̄ at the feed point", "–", { positive: true, placeholder: "rule of thumb", hidden: !fed }),
                  row.select("plant_phi_source", "Source", sources, { hidden: !fed || !ts.plant_phi.trim() }),
                  row.number("plant_u_m_s", "Local velocity u at the feed point", "m/s", { positive: true, placeholder: "u/u_tip estimate", hidden: !fed }),
                  row.select("plant_u_source", "Source", sources, { hidden: !fed || !ts.plant_u_m_s.trim() }),
                  row.number("plant_theta95_s", "Blend time θ95", "s", { positive: true, placeholder: "Grenville correlation" }),
                  row.select("plant_theta95_source", "Source", sources, { hidden: !ts.plant_theta95_s.trim() }),
                ],
              },
              ...(fed
                ? [
                    {
                      title: "Estimates used at both scales",
                      rows: [
                        row.number("lab_feed_pipe_id_mm", "Lab feed-pipe inner diameter", "mm", { min: 0, placeholder: i.triage.feed_pipe_id_mm || "Stage 0" }),
                        row.number("meso_A", "Mesomixing constant A (1–2)", "–", { positive: true, optional: false }),
                        row.number("u_ratio_surface", "u / u_tip at the surface", "–", { positive: true, optional: false }),
                        row.number("u_ratio_bulk", "u / u_tip in the bulk", "–", { positive: true, optional: false }),
                        row.number("u_ratio_impeller", "u / u_tip in the impeller zone", "–", { positive: true, optional: false }),
                        row.number("L_ratio", "Integral scale L / D", "–", { positive: true, optional: false }),
                      ],
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </Section>

      {multiphase.length > 0 && (
        <Section id="msa-s3-multiphase" title="Multiphase data">
          <p className="muted">
            Prerequisites (suspension, dispersion, gas handling) are checked first. With c* and r_max the reaction time
            is c*/r_max; otherwise t_R from Stage 1.
          </p>
          <div className="grid-2 prop-grid">
            <PropertyTable groups={multiphase.filter((_, k) => k % 2 === 0)} />
            <PropertyTable groups={multiphase.filter((_, k) => k % 2 === 1)} />
          </div>
          {gas && (
            <div className="form-row">
              <Switch label="Coalescing (water-like) medium" checked={ts.coalescing} onChange={(coalescing) => set({ coalescing })} />
              <Switch
                label="No flooding at the required speed and gas rate"
                checked={ts.gas_flooding_checked}
                onChange={(gas_flooding_checked) => set({ gas_flooding_checked })}
              />
            </div>
          )}
          {gls && (
            <>
              <h4>Catalyst-loading test (≥ 3 loadings)</h4>
              <div className="table-scroll">
                <table className="msa-questions msa-compact">
                  <thead>
                    <tr>
                      <th>Catalyst loading w (kg/m³)</th>
                      <th>Observed rate R_obs (mol/(L·s))</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {ts.catalyst_test.map((r, k) => (
                      <tr key={k}>
                        <td>
                          <input type="number" step="any" aria-label="Catalyst loading" value={r.w} onChange={(e) => setTest(k, { w: e.target.value })} />
                        </td>
                        <td>
                          <input type="number" step="any" aria-label="Observed rate" value={r.rObs} onChange={(e) => setTest(k, { rObs: e.target.value })} />
                        </td>
                        <td>
                          <button type="button" onClick={() => set({ catalyst_test: ts.catalyst_test.filter((_, j) => j !== k) })}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button type="button" onClick={() => set({ catalyst_test: [...ts.catalyst_test, { w: "", rObs: "" }] })}>
                Add a loading
              </button>
              {s3?.catalyst_test && (
                <div className="result-box">
                  <p>
                    c*/R_obs = {fmt(s3.catalyst_test.intercept)} + {fmt(s3.catalyst_test.slope)} / w (R² ={" "}
                    {fmt(s3.catalyst_test.r2)}, n = {s3.catalyst_test.n}); intercept = 1/k_La → k_La ={" "}
                    {fmt(s3.catalyst_test.kla_1_s)} 1/s in the slurry.
                  </p>
                  <p>{s3.catalyst_test.text}</p>
                </div>
              )}
            </>
          )}
        </Section>
      )}

      {s3 && (
        <>
          <Section id="msa-s3-da" title="Damköhler numbers">
            <Blocked text={s3.blocked} />
            {s3.plant_note && <p className={s3.provisional ? "stale-note" : "muted"}>{s3.provisional ? "⚠️ " : ""}{s3.plant_note}</p>}
            {s3.plant.length > 0 && (
              <>
                <h4>Plant Da</h4>
                <StatGrid
                  size="sm"
                  stats={s3.plant.map((d) => ({
                    label: `${d.symbol} · ${d.mechanism}`,
                    value: d.text,
                    tone: d.kind,
                    hint: `${d.classification}${d.near_threshold ? " · within 3× of a threshold" : ""} · ${d.source}`,
                  }))}
                />
                <LogScale
                  min={1e-3}
                  max={1000}
                  zones={DA_ZONES}
                  markers={s3.plant.filter((d) => d.da !== null && d.da !== undefined).map((d) => ({ label: d.symbol, value: d.da as number }))}
                />
              </>
            )}
            {s3.da_table.length > 0 && (
              <>
                <h4>Da table</h4>
                <ResultTable rows={s3.da_table} csvName="damkohler_table.csv" />
                <TableDetails rows={s3.time_table} csvName="time_scales.csv" summary="Time scales" />
              </>
            )}
            {s3.prerequisites.length > 0 && (
              <>
                <h4>Prerequisites</h4>
                <ResultTable rows={s3.prerequisites} />
              </>
            )}
            <Bullets items={s3.notes} />
          </Section>

          {s3.trends.length > 0 && (
            <Section id="msa-s3-trends" title="Screen vs calculation">
              <InsightGrid>
                {s3.trends.map((tr) => (
                  <InsightCard key={tr.pattern} tone={TREND_TONE[tr.status]} title={tr.pattern} status={TREND_LABEL[tr.status]}>
                    <p>
                      <em>Observed:</em> {tr.observed}
                    </p>
                    <p>
                      <em>Calculated:</em> {tr.check}
                    </p>
                    <p>{tr.interpretation}</p>
                  </InsightCard>
                ))}
              </InsightGrid>
              <TextArea
                label="Explanation of any discrepancy"
                value={ts.discrepancy_explanation}
                onChange={(discrepancy_explanation) => set({ discrepancy_explanation })}
                placeholder="e.g. checked t_R, local ε, feed location, correlation validity"
              />
            </Section>
          )}

          <Section id="msa-s3-classification" title="Classification">
            <VerdictBanner tone={CLASS_TONE[s3.classification]} eyebrow="Classification" title={s3.headline}>
              <p>{s3.detail}</p>
            </VerdictBanner>
          </Section>

          {s3.cfd.length > 0 && (
            <Section id="msa-s3-cfd" title="Correlations or CFD?">
              <InsightGrid>
                {s3.cfd.map((c) => (
                  <InsightCard key={c.situation} tone={c.cfd ? "warning" : "ok"} title={c.situation} status={c.decision}>
                    <p>{c.reason}</p>
                  </InsightCard>
                ))}
              </InsightGrid>
              <TextArea
                label="Supporting CFD or experiment (reference)"
                value={ts.support_evidence}
                onChange={(support_evidence) => set({ support_evidence })}
                placeholder="Needed when a plant Da is within ~3× of a threshold"
              />
            </Section>
          )}
          <Section id="msa-s3-gate" title="Gate 3">
            <GateBox gate={s3.gate} />
          </Section>
        </>
      )}
      <Reference title="Da thresholds" rows={opt.tables.da_thresholds} />
      <Reference title="If CFD is used">
        <Bullets items={opt.strings.cfd_requirements ?? []} />
      </Reference>
    </StageCard>
  );
}
