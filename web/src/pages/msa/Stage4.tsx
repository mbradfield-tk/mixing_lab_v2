import { Switch } from "../../components/Form";
import { InsightCard, InsightGrid, Pill, TableDetails } from "../../components/Insights";
import { PropertyTable } from "../../components/PropertyTable";
import { ResultTable } from "../../components/ResultTable";
import { PageLink } from "../../components/ui";
import { formatSig } from "../../format";
import type { Tone } from "./model";
import {
  Blocked, GateBox, Reference, Section, StageCard, TextArea, choose, items, rowsFor,
  type StageProps,
} from "./parts";

const STATUS: Record<string, { label: string; tone: Tone }> = {
  met: { label: "Met", tone: "ok" },
  not_met: { label: "Not met", tone: "critical" },
  pending: { label: "Needs data", tone: "unknown" },
};

/** Stage 4 - Scale-up criterion: criteria, plant evaluation, worst case, fit gap and Gate 4. */
export function Stage4(p: StageProps) {
  const { i, opt, res } = p;
  const su = i.scale_up;
  const set = (patch: Partial<typeof su>) => p.update("scale_up", patch);
  const row = rowsFor(p, "scale_up");
  const s4 = res?.stage4;
  const fed = res?.stage0.fed ?? true;
  const tags = new Set(res?.stage0.tags.map((t) => t.tag) ?? []);
  const needs: Record<string, boolean> = {
    heat_removal: true,
    suspension: tags.has("SOLID_LIQUID") || tags.has("GAS_LIQUID_SOLID"),
    gas_handling: tags.has("GAS_LIQUID") || tags.has("GAS_LIQUID_SOLID"),
    shear: true,
  };

  return (
    <StageCard
      n={4}
      opt={opt}
      gate={s4?.gate}
      lead={
        <p>
          Hold constant the time scale that controls the outcome. With several mechanisms, the most restrictive criterion
          applies.
        </p>
      }
    >
      {s4 && (
        <>
          <Section id="msa-s4-criterion" title="Criterion">
            <Blocked text={s4.blocked} />
            {s4.criteria.length > 0 && (
              <>
                <InsightGrid>
                  {s4.criteria.map((c) => (
                    <InsightCard key={c.code} tone="info" title={c.scenario}>
                      <p>
                        <strong>{c.criterion}</strong>
                      </p>
                      <p>
                        <em>Secondary checks:</em> {c.secondary}
                      </p>
                      <p className="muted">Why: {c.reason}</p>
                    </InsightCard>
                  ))}
                </InsightGrid>
              </>
            )}
          </Section>
        </>
      )}

      <Section id="msa-s4-worst" title="Worst-case plant condition">
        <p className="muted">
          Enter what differs from the Stage 3 set-point; blank keeps the set-point value.
        </p>
        <div className="prop-narrow">
          <PropertyTable
            groups={[
              {
                title: "Worst case",
                rows: [
                  row.number("worst_N_rpm", "Minimum speed N", "RPM", { positive: true }),
                  row.number("worst_V_L", "Maximum fill", "L", { positive: true }),
                  row.number("worst_feed_time_min", "Shortest feed time", "min", { positive: true, hidden: !fed }),
                  row.select("worst_feed_location", "Feed location", [{ code: "", label: "As the set-point" }, ...items(opt, "locations")], { hidden: !fed }),
                  row.text("worst_notes", "Notes"),
                ],
              },
            ]}
          />
        </div>
      </Section>

      {s4 && s4.evaluation.length > 0 && (
        <Section id="msa-s4-evaluation" title="Does the plant meet the criterion?">
          <div className="table-scroll">
            <table className="results msa-evaluation">
              <thead>
                <tr>
                  <th>Mechanism</th>
                  <th>Quantity</th>
                  <th>Lab baseline</th>
                  <th>Plant set-point</th>
                  <th>Plant worst case</th>
                  <th>Requirement</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {s4.evaluation.map((e, k) => (
                  <tr key={k}>
                    <th scope="row">{e.mechanism}</th>
                    <td>{e.quantity}</td>
                    <td>{e.lab}</td>
                    <td>{e.plant}</td>
                    <td>{e.worst}</td>
                    <td>
                      {e.requirement}
                      {e.note && <div className="muted msa-run-note">{e.note}</div>}
                    </td>
                    <td>
                      <Pill tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s4.setpoints.length > 0 && (
            <>
              <h4>Set-points</h4>
              <ResultTable rows={s4.setpoints} />
            </>
          )}
        </Section>
      )}

      <Section id="msa-s4-checks" title="Secondary checks">
        <p className="muted">
          Heat removal per volume falls with scale: check it with <PageLink pageKey="Heat_Transfer" /> and{" "}
          <PageLink pageKey="Vessel_Assessment" />.
        </p>
        <div className="form-row">
          {items(opt, "secondary_checks")
            .filter((c) => needs[c.code])
            .map((c) => (
              <Switch
                key={c.code}
                label={`${c.label} checked`}
                checked={!!su.checks[c.code]}
                onChange={(on) => set({ checks: { ...su.checks, [c.code]: on } })}
              />
            ))}
        </div>
        <div className="prop-narrow">
          <PropertyTable
            groups={[
              {
                title: "Shear",
                rows: [row.select("shear_measure", "Relevant shear measure", choose(opt, "shear_measures"))],
              },
            ]}
          />
        </div>
        <TextArea label="Notes" value={su.check_notes} onChange={(check_notes) => set({ check_notes })} />
        <TextArea
          label="Justification of the criterion and set-points"
          value={su.justification}
          onChange={(justification) => set({ justification })}
        />
      </Section>

      <Section id="msa-s4-fit" title="If the fit is not acceptable">
        <p className="muted">
          Usual order at a CMO: A, C, B. Then update the plant condition (Stage 3); repeat Stage 2 for a new configuration.
        </p>
        <div className="prop-narrow">
          <PropertyTable
            groups={[
              {
                title: "Fit-gap option",
                rows: [
                  row.select("fit_gap_option", "Option", [
                    { code: "", label: "None needed" },
                    ...items(opt, "fit_gap").map((o) => ({ code: o.code, label: `${o.code}. ${o.label}` })),
                  ]),
                  row.text("change_control_ref", "Change-control reference", "", { hidden: su.fit_gap_option !== "B" }),
                ],
              },
            ]}
          />
        </div>
        {su.fit_gap_option && (
          <>
            <TextArea
              label="Options considered and reason"
              value={su.fit_gap_notes}
              onChange={(fit_gap_notes) => set({ fit_gap_notes })}
            />
            <Switch
              label="Stage 2 repeated for the new configuration"
              checked={su.rescreened}
              onChange={(rescreened) => set({ rescreened })}
            />
          </>
        )}
      </Section>

      {s4 && (
        <Section id="msa-s4-gate" title="Gate 4">
          <GateBox gate={s4.gate} />
        </Section>
      )}

      {s4 && s4.matrix.length > 0 && (
        <Reference title={`Standard scale-up rules at this scale ratio (D_plant/D_lab = ${formatSig(s4.scale_ratio ?? 0, 3)})`}>
          <p className="muted">
            Plant ÷ lab, assuming geometric similarity and turbulent flow. Stage 3 uses the actual geometry.
          </p>
          <ResultTable rows={s4.matrix} csvName="standard_scale_up_rules.csv" />
        </Reference>
      )}
      <Reference title="Standard scale-up rules for a 10× diameter ratio">
        <img className="decision-tree" src="/vimages/general/msa_scale_up_rules.png" alt="Standard scale-up rules and resulting changes in agitation, shear, mixing times, kLa and suspension" />
      </Reference>
      <Reference title="Choosing the criterion">
        <img className="decision-tree" src="/vimages/general/msa_criteria_selection.png" alt="Decision tree mapping the controlling mechanism to the scale-up criterion" />
      </Reference>
      <Reference title="Criteria by scenario" rows={opt.tables.criteria} />
      <Reference title="Fit-gap options" rows={opt.tables.fit_gap} />
      {s4 && s4.evaluation.length > 0 && (
        <TableDetails
          rows={s4.evaluation.map((e) => ({
            Mechanism: e.mechanism, Quantity: e.quantity, "Lab baseline": e.lab, "Plant set-point": e.plant,
            "Plant worst case": e.worst, Requirement: e.requirement, Status: STATUS[e.status].label, Note: e.note,
          }))}
          csvName="scale_up_criterion_evaluation.csv"
          summary="Evaluation as table"
        />
      )}
    </StageCard>
  );
}
