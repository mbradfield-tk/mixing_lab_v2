import { Switch } from "../../components/Form";
import { InsightCard, InsightGrid } from "../../components/Insights";
import { MultiSelect } from "../../components/MultiSelect";
import { PropertyTable } from "../../components/PropertyTable";
import { approve, hiddenBlocks, localStamp } from "./model";
import {
  Block, Bullets, GateBox, QuestionTable, RangeRow, Reference, Section, StageCard, TextArea, choose, items, labelOf, rowsFor,
  type StageProps,
} from "./parts";

const FED = ["gradual", "dump", "unknown"];
const GAS_PHASES = ["gas_liquid", "gas_liquid_solid", "unknown"];

/** Stage 0 - Triage: the question blocks, the mechanism tags and Gate 0. */
export function Stage0(p: StageProps) {
  const { i, opt, res } = p;
  const t = i.triage;
  const set = (patch: Partial<typeof t>) => p.update("triage", patch);
  const row = rowsFor(p, "triage");
  const record = rowsFor(p, "record");
  const block = (code: string) => opt.blocks.find((b) => b.code === code)!;
  const hidden = hiddenBlocks(t.phases);
  const fed = FED.includes(t.addition_mode);
  const phaseLabels = items(opt, "phase_classes");
  const multiphase = t.phases.filter((ph) => ph !== "single_liquid" && ph !== "unknown");
  const s0 = res?.stage0;
  const stamp = (key: string) => (t.approval_times[key] ? ` — ${t.approval_times[key]}` : "");
  const findings =
    !!s0 &&
    [s0.tags, s0.notes, s0.gaps, s0.stage1_requests, s0.stage2_suggestions].some((list) => list.length > 0);

  return (
    <StageCard
      n={0}
      opt={opt}
      gate={s0?.gate}
      lead={
        <p>
          A quick, conservative screen (15–30 min): could poor mixing or phase contact <strong>plausibly</strong> change
          the outcome? “Unknown” is a gap, not a “No”.
        </p>
      }
    >
      <Section id="msa-s0-step" title="Step and response">
        <Block block={block("A")}>
          <div className="prop-narrow">
            <PropertyTable
              groups={[
                {
                  title: "Step identity",
                  rows: [
                    record.text("step_id", "Step", "e.g. Step 3 – N-acylation"),
                    row.select("operation_type", "Operation type", choose(opt, "operation_types")),
                    row.select("dev_phase", "Development phase", choose(opt, "dev_phases")),
                    row.number("scale_current_L", "Current scale", "L", { min: 0 }),
                    row.number("scale_target_L", "Target scale", "L", { min: 0 }),
                  ],
                },
              ]}
            />
          </div>
        </Block>

        <Block block={block("B")}>
          <div className="prop-narrow">
            <PropertyTable
              groups={[
                {
                  title: "Response to protect",
                  rows: [
                    row.select("primary_response", "Primary response", choose(opt, "response_types")),
                    row.text("response_name", "Response name", "e.g. Imide S (RRT 1.32)"),
                    row.text("secondary_response", "Secondary response"),
                    row.text("method", "Analytical method", "e.g. HPLC area % relative to product"),
                    row.text("unit", "Unit", "e.g. %"),
                    row.number("meaningful_change", "Meaningful change", t.unit, { min: 0 }),
                    row.text("response_rationale", "Rationale", "e.g. 20 % of the specification limit"),
                  ],
                },
              ]}
            />
          </div>
        </Block>
      </Section>

      <Section id="msa-s0-phases" title="Phases and addition">
        <Block block={block("C")}>
          <MultiSelect
            label="Phases present"
            options={phaseLabels.map((o) => o.label)}
            value={t.phases.map((code) => labelOf(opt, "phase_classes", code))}
            placeholder="Select"
            onChange={(labels) => set({ phases: phaseLabels.filter((o) => labels.includes(o.label)).map((o) => o.code) })}
          />
          {multiphase.length > 0 && (
            <div className="prop-narrow">
              <PropertyTable
                groups={[
                  {
                    title: "Role of the extra phase",
                    rows: [
                      ...multiphase.map((ph) => ({
                        label: labelOf(opt, "phase_classes", ph),
                        value: t.phase_roles[ph] ?? "",
                        options: choose(opt, "phase_roles"),
                        onChange: (v: string) => set({ phase_roles: { ...t.phase_roles, [ph]: v } }),
                      })),
                      row.text("phase_notes", "When it appears", "e.g. product precipitates during the addition"),
                    ],
                  },
                ]}
              />
            </div>
          )}
        </Block>

        <Block block={block("D")}>
          <div className="prop-narrow">
            <PropertyTable
              groups={[
                {
                  title: "Addition",
                  rows: [
                    row.select("addition_mode", "Addition mode", choose(opt, "addition_modes")),
                    row.number("feed_time_min", "Addition time", "min", { min: 0, hidden: !fed }),
                    row.select("feed_point", "Feed position", choose(opt, "feed_points"), { hidden: !fed }),
                    row.number("feed_pipe_id_mm", "Feed-pipe inner diameter", "mm", { min: 0, hidden: !fed }),
                    row.text("feed_conc", "Feed concentration", "e.g. 1.05 equiv in THF", { hidden: !fed }),
                  ],
                },
              ]}
            />
          </div>
        </Block>
      </Section>

      <Section id="msa-s0-chemistry" title="Chemistry and rate">
        <Block block={block("E")}>
          <QuestionTable p={p} block="E" />
        </Block>

        <Block block={block("F")}>
          <div className="prop-narrow">
            <PropertyTable
              groups={[
                {
                  title: "Rate",
                  rows: [
                    row.select("rate_class", "Reaction rate", choose(opt, "rate_classes")),
                    row.text("rate_data", "Rate data and source", "half-life, k, calorimetry"),
                  ],
                },
              ]}
            />
          </div>
        </Block>

        <Block block={block("G")}>
          <QuestionTable p={p} block="G" />
        </Block>
      </Section>

      <Section id="msa-s0-multiphase" title="Solids, liquid phases and gas">
        {!hidden.has("H") && (
          <Block block={block("H")}>
            <QuestionTable p={p} block="H" />
            <TextArea
              label="Solid: role, loading, density, particle size"
              value={t.solids_notes}
              onChange={(solids_notes) => set({ solids_notes })}
            />
          </Block>
        )}
        {!hidden.has("I") && (
          <Block block={block("I")}>
            <QuestionTable p={p} block="I" />
            <TextArea
              label="Phases: identity, volume ratio, continuous phase, phase-transfer catalyst"
              value={t.ll_notes}
              onChange={(ll_notes) => set({ ll_notes })}
            />
          </Block>
        )}
        {!hidden.has("J") && (
          <Block block={block("J")}>
            <QuestionTable p={p} block="J" />
            <div className="prop-narrow">
              <PropertyTable
                groups={[
                  {
                    title: "Gas supply",
                    rows: [
                      row.select("supply_mode", "Supply", choose(opt, "supply_modes")),
                      row.text("gas_notes", "Gas, role, pressure and flow"),
                    ],
                  },
                ]}
              />
            </div>
          </Block>
        )}
        {hidden.size > 0 && (
          <p className="muted">
            Block{hidden.size > 1 ? "s" : ""} {[...hidden].sort().join(", ")}: not applicable to the phases selected.
          </p>
        )}
      </Section>

      <Section id="msa-s0-equipment" title="Equipment, history and safety">
        <Block block={block("K")}>
          <div className="form-row">
            <MultiSelect
              label="What changes at the target scale?"
              options={opt.strings.vessel_changes ?? []}
              value={t.vessel_changes}
              placeholder="No change"
              onChange={(vessel_changes) => set({ vessel_changes })}
            />
            <MultiSelect
              label="Target vessel is"
              options={opt.strings.nonstandard_geometry ?? []}
              value={t.nonstandard_geometry}
              placeholder="Standard geometry"
              onChange={(nonstandard_geometry) => set({ nonstandard_geometry })}
            />
          </div>
          <Switch
            label="Plant feed nozzle is fixed"
            checked={t.fixed_feed_nozzle}
            onChange={(fixed_feed_nozzle) => set({ fixed_feed_nozzle })}
          />
          <QuestionTable p={p} block="K" />
        </Block>

        <Block block={block("L")}>
          <QuestionTable p={p} block="L" />
        </Block>

        <Block block={block("M")}>
          <QuestionTable p={p} block="M" />
          <table className="prop-table msa-ranges">
            <thead>
              <tr className="prop-group">
                <th>Safe range</th>
                <th>Minimum</th>
                <th>Maximum</th>
                <th>Unit</th>
              </tr>
            </thead>
            <tbody>
              <RangeRow label="Stirrer speed N" unit="RPM" value={t.safe_N_rpm} onChange={(safe_N_rpm) => set({ safe_N_rpm })} />
              {fed && (
                <RangeRow
                  label="Feed time"
                  unit="min"
                  value={t.safe_feed_time_min}
                  onChange={(safe_feed_time_min) => set({ safe_feed_time_min })}
                />
              )}
              <RangeRow label="Temperature" unit="°C" value={t.safe_T_C} onChange={(safe_T_C) => set({ safe_T_C })} />
              <RangeRow
                label="Pressure"
                unit="bar"
                note={t.phases.some((ph) => GAS_PHASES.includes(ph)) ? "required with a gas phase" : "optional"}
                value={t.safe_P_bar}
                onChange={(safe_P_bar) => set({ safe_P_bar })}
              />
            </tbody>
          </table>
          <div className="form-row">
            <label>
              Safety reviewer
              <input value={t.safety_reviewer} onChange={(e) => set({ safety_reviewer: e.target.value })} />
            </label>
            <Switch
              label={`Safety review signed off${stamp("safety_signed_off")}`}
              checked={t.safety_signed_off}
              onChange={(on) => set(approve(t, "safety_signed_off", on, localStamp()))}
            />
          </div>
        </Block>
      </Section>

      {s0 && (
        <>
          <Section id="msa-s0-gate" title="Gate 0">
            <GateBox gate={s0.gate} />
            {s0.underlying && (
              <p className="muted">
                Without the safety review: <strong>{s0.underlying.headline}</strong>. {s0.underlying.detail}
              </p>
            )}
            <div className="form-row">
              <Switch
                label={`Stage 0 record approved${stamp("chemist_approved")}`}
                checked={t.chemist_approved}
                onChange={(on) => set(approve(t, "chemist_approved", on, localStamp()))}
              />
              <Switch
                label={`Second-person review (for a low-risk exit)${stamp("reviewer_approved")}`}
                checked={t.reviewer_approved}
                onChange={(on) => set(approve(t, "reviewer_approved", on, localStamp()))}
              />
            </div>
          </Section>

          {findings && (
            <Section id="msa-s0-findings" title="Mechanisms, gaps and next steps">
              {s0.tags.length > 0 && (
                <>
                  <h4>Suspected mechanisms</h4>
                  <InsightGrid>
                    {s0.tags.map((tag) => (
                      <InsightCard key={tag.tag} tone="warning" title={tag.label} status="Suspected">
                        <p className="muted">{tag.tag}</p>
                        <Bullets items={tag.triggers} />
                        <p>
                          <em>Next:</em> {tag.used_for}
                        </p>
                      </InsightCard>
                    ))}
                  </InsightGrid>
                </>
              )}
              <Bullets items={s0.notes} />

              {s0.gaps.length > 0 && (
                <>
                  <h4>Gaps and safety constraints</h4>
                  <div className="table-scroll">
                    <table className="msa-questions">
                      <thead>
                        <tr>
                          <th>Block</th>
                          <th>Gap</th>
                          <th>Owner and due date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s0.gaps.map((gap) => (
                          <tr key={`${gap.code}-${gap.kind}`}>
                            <td>{gap.block}</td>
                            <th scope="row">{gap.text}</th>
                            <td>
                              <input
                                aria-label={`Owner and due date: ${gap.text}`}
                                value={t.gap_owners[gap.code] ?? ""}
                                placeholder="Name, date"
                                onChange={(e) => set({ gap_owners: { ...t.gap_owners, [gap.code]: e.target.value } })}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {(s0.stage1_requests.length > 0 || s0.stage2_suggestions.length > 0) && (
                <div className="grid-2 msa-recommend">
                  <div>
                    <h4>Stage 1 data requests</h4>
                    <Bullets items={s0.stage1_requests} />
                  </div>
                  <div>
                    <h4>Suggested Stage 2 tests</h4>
                    <Bullets items={s0.stage2_suggestions} />
                  </div>
                </div>
              )}
            </Section>
          )}
        </>
      )}
      <Reference title="Mechanism tags" rows={opt.tables.tags} />
    </StageCard>
  );
}
