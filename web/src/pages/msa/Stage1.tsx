import { Switch } from "../../components/Form";
import { StatGrid } from "../../components/Insights";
import { MultiSelect } from "../../components/MultiSelect";
import { PropertyTable } from "../../components/PropertyTable";
import { formatSig } from "../../format";
import {
  GateBox, Reference, Section, StageCard, TextArea, choose, items, labelOf, rowsFor,
  type StageProps,
} from "./parts";

const NONE = "(none)";
const fmt = (x: number | null | undefined) => (x === null || x === undefined ? "—" : formatSig(x, 3));

/** Stage 1 - Chemistry characterisation: pathway, measurable response, reaction time and Gate 1. */
export function Stage1(p: StageProps & { onReaction: (name: string) => void }) {
  const { i, opt, res, db } = p;
  const c = i.chemistry;
  const t = i.triage;
  const set = (patch: Partial<typeof c>) => p.update("chemistry", patch);
  const row = rowsFor(p, "chemistry");
  const system = rowsFor(p, "system");
  const triage = rowsFor(p, "triage");
  const s1 = res?.stage1;
  const unit = t.unit.trim();
  const source = c.tr_source;
  const reactions = [NONE, ...(db?.reactions_measured ?? []), ...(db?.reaction_classes ?? [])];
  const defaultDirection = opt.response_directions[t.primary_response] ?? "either";
  const safe = (label: string, r: { min: string; max: string }, u: string) =>
    r.min.trim() && r.max.trim() ? `${label} ${r.min}–${r.max} ${u}` : `${label} not recorded`;

  return (
    <StageCard
      n={1}
      opt={opt}
      gate={s1?.gate}
      lead={
        <p>
          Define <strong>what goes wrong before the added reagent is mixed in</strong>, how it is measured, what change
          matters and how fast the chemistry is. A full kinetic model is not needed.
        </p>
      }
    >
      <Section id="msa-s1-chemistry" title="Chemistry and recipe">
        <div className="grid-2 prop-grid">
          <div>
            <TextArea label="Reaction scheme" value={c.reaction_scheme} onChange={(reaction_scheme) => set({ reaction_scheme })} placeholder="A + B → R" />
            <TextArea label="Side reactions" value={c.side_reactions} onChange={(side_reactions) => set({ side_reactions })} placeholder="R + B → S; degradation; hydrolysis" />
            <TextArea
              label="Mixing-sensitive pathway: what forms where reagent is locally in excess"
              value={c.pathway}
              onChange={(pathway) => set({ pathway })}
            />
          </div>
          <PropertyTable
            groups={[
              {
                title: "Baseline recipe",
                rows: [
                  row.select("step_type", "Type of step", choose(opt, "step_types")),
                  {
                    label: "Reaction (database)",
                    value: i.system.reaction_name || NONE,
                    options: reactions,
                    onChange: (v) => p.onReaction(v === NONE ? "" : v),
                  },
                  system.select("fluid", "Solvent / fluid", db?.fluids ?? [i.system.fluid]),
                  system.number("T_C", "Temperature", "°C", { optional: false }),
                  system.number("rho", "Density override", "kg/m³", { positive: true, placeholder: "library" }),
                  system.number("mu", "Viscosity override", "Pa·s", { positive: true, placeholder: "library" }),
                ],
              },
            ]}
          />
        </div>
        {s1?.typical_response && (
          <p className="muted">
            Typical response: {s1.typical_response} ({s1.typical_measurement}).
          </p>
        )}
      </Section>

      <Section id="msa-s1-response" title="Measurable response">
        <p>
          <strong>{t.response_name || "Response not named (Stage 0, block B)"}</strong>
          {t.method && <> · {t.method}</>}
          {unit && <> · {unit}</>}
        </p>
        <div className="grid-2 prop-grid">
          <PropertyTable
            groups={[
              {
                title: "Definition",
                rows: [
                  row.text("sampling_point", "Sampling point", "e.g. 5 min after end of addition"),
                  row.text("quench", "Quench", "e.g. into methanol"),
                  row.number("loq", "Method LOQ", unit, { min: 0 }),
                  row.select("direction", "When mixing is poor, the response", [
                    { code: "", label: `From the response type (${labelOf(opt, "directions", defaultDirection).toLowerCase()})` },
                    ...items(opt, "directions"),
                  ]),
                  row.text("secondary_responses", "Secondary responses", "yield, conversion, heat flow, particle size"),
                ],
              },
            ]}
          />
          <PropertyTable
            groups={[
              {
                title: "Variability and meaningful change",
                rows: [
                  row.text("baseline_runs", "Baseline runs", "e.g. 0.21, 0.19, 0.23"),
                  row.number("spec_limit", "Specification limit", unit, { min: 0 }),
                  row.number("spec_fraction_pct", "Fraction of the limit", "%", { min: 0 }),
                  triage.number("meaningful_change", "Meaningful change", unit, { min: 0 }),
                ],
              },
            ]}
          />
        </div>
        {s1 && (
          <>
            <StatGrid
              size="sm"
              stats={[
                { label: "Baseline runs n", value: String(s1.n), tone: s1.n >= 3 ? "ok" : s1.n === 2 ? "caution" : "unknown", hint: "≥ 2, preferably 3" },
                { label: "Baseline mean", value: fmt(s1.mean), unit },
                { label: "Run-to-run s", value: fmt(s1.s), unit },
                { label: "3s", value: fmt(s1.three_s), unit, hint: "detection floor" },
                { label: "Fraction of limit", value: fmt(s1.spec_part), unit },
                {
                  label: "Meaningful change", value: fmt(s1.meaningful_change), unit,
                  tone: s1.detectable === null || s1.detectable === undefined ? "unknown" : s1.detectable ? "ok" : "critical",
                  hint: s1.detectable === false ? "below 3s" : "used in Stages 2–5",
                },
              ]}
            />
            {s1.recommended_change !== null && s1.recommended_change !== undefined && (
              <p className="muted">
                Recommended (larger of 3s and the fraction of the limit): {fmt(s1.recommended_change)} {unit}.{" "}
                <button type="button" onClick={() => p.update("triage", { meaningful_change: String(Number(s1.recommended_change!.toPrecision(3))) })}>
                  Use
                </button>
              </p>
            )}
          </>
        )}
      </Section>

      <Section id="msa-s1-kinetics" title="Reaction time t_R">
        <div className="grid-2 prop-grid">
          <PropertyTable
            groups={[
              {
                title: "Kinetic information",
                rows: [
                  row.select("tr_source", "Data available", items(opt, "tr_sources")),
                  row.select("order", "Reaction order", opt.strings.reaction_orders ?? [], { hidden: source !== "rate_constant" }),
                  row.number("k", "Rate constant k", "1/s or L/(mol·s)", { min: 0, hidden: source !== "rate_constant" }),
                  row.number("c_a0_mol_L", "Concentration c_A0", "mol/L", { min: 0, hidden: source !== "rate_constant" }),
                  row.number("half_life_s", "Half-life t½", "s", { min: 0, hidden: source !== "half_life" }),
                  row.number("t_r_s", source === "direct" ? "Reaction time t_R" : "Upper bound of t_R", "s", {
                    min: 0, hidden: !["direct", "calorimetry", "qualitative"].includes(source),
                    placeholder: source === "qualitative" ? "1" : source === "calorimetry" ? "0.1–1" : "",
                  }),
                  row.number("t_r_low_s", "Lower bound of t_R", "s", { min: 0, hidden: source === "none" }),
                ],
              },
            ]}
          />
          <div>
            {s1 && (
              <StatGrid
                size="sm"
                stats={[
                  { label: "Reaction time t_R", value: s1.t_R.text, tone: s1.t_R.t_R_s ? "info" : "unknown", wide: true, hint: s1.t_R.basis },
                  { label: "Confidence", value: s1.t_R.confidence || "—", tone: s1.t_R.confidence === "High" ? "ok" : s1.t_R.confidence ? "caution" : "unknown" },
                ]}
              />
            )}
            {s1?.t_R.bound === "upper" && (
              <p className="muted">
                t_R is an upper bound, so every Da is a lower bound (“≥”). Enter a lower bound of t_R to close the range.
              </p>
            )}
            {source === "none" && (
              <Switch
                label="Run a scouting screen in parallel while rate data are collected"
                checked={c.scouting_screen}
                onChange={(scouting_screen) => set({ scouting_screen })}
              />
            )}
            <p className="muted">Rates measured in a stirred vessel may reflect mixing, not chemistry.</p>
          </div>
        </div>
      </Section>

      <Section id="msa-s1-conditions" title="Conditions and safe ranges">
        <div className="form-row">
          <MultiSelect
            label="Held constant"
            options={opt.strings.held_constant ?? []}
            value={c.held_constant}
            placeholder="None"
            onChange={(held_constant) => set({ held_constant })}
          />
          <label>
            Other
            <input value={c.held_constant_other} onChange={(e) => set({ held_constant_other: e.target.value })} />
          </label>
        </div>
        <p className="muted">
          Safe ranges (Stage 0, block M): {safe("N", t.safe_N_rpm, "RPM")}; {safe("feed time", t.safe_feed_time_min, "min")};{" "}
          {safe("T", t.safe_T_C, "°C")}.
        </p>
        <Switch
          label="Safe ranges agreed with process safety"
          checked={c.safe_ranges_agreed}
          onChange={(safe_ranges_agreed) => set({ safe_ranges_agreed })}
        />
      </Section>

      {s1 && (
        <>
          <Section id="msa-s1-gate" title="Gate 1">
            {(s1.definition || s1.hypothesis || s1.dosing_note) && (
              <div className="result-box">
                {s1.definition && (
                  <p>
                    <strong>Response definition.</strong> {s1.definition}
                  </p>
                )}
                {s1.hypothesis && (
                  <p>
                    <strong>Hypothesis.</strong> {s1.hypothesis}
                  </p>
                )}
                {s1.dosing_note && <p>{s1.dosing_note}</p>}
              </div>
            )}
            <GateBox gate={s1.gate} />
          </Section>
        </>
      )}
      <Reference title="How to define the response">
        <ol>
          {(opt.strings.response_steps ?? []).map((text, k) => (
            <li key={k}>{text}</li>
          ))}
        </ol>
      </Reference>
      <Reference title="Typical responses by step type" rows={opt.tables.step_types} />
      <Reference title="Ways to obtain t_R" rows={opt.tables.tr_sources} />
    </StageCard>
  );
}
