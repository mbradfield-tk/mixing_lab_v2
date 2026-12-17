import { Switch } from "../../components/Form";
import { MultiSelect } from "../../components/MultiSelect";
import { PropertyTable } from "../../components/PropertyTable";
import { ResultTable } from "../../components/ResultTable";
import { localDate } from "./model";
import { GateBox, Section, StageCard, TextArea, items, rowsFor, type StageProps } from "./parts";

/** Stage 5 - Confirmation and scale-down: design at the plant worst case, acceptance, report and Gate 5. */
export function Stage5(p: StageProps) {
  const { i, opt, res } = p;
  const cf = i.confirmation;
  const set = (patch: Partial<typeof cf>) => p.update("confirmation", patch);
  const row = rowsFor(p, "confirmation");
  const record = rowsFor(p, "record");
  const s5 = res?.stage5;
  const fed = res?.stage0.fed ?? true;
  const unit = i.triage.unit.trim();
  const controlling = res?.stage3.controlling ?? [];

  return (
    <StageCard
      n={5}
      opt={opt}
      gate={s5?.gate}
      lead={
        <p>
          Reproduce the plant worst case in the lab by matching its <strong>limiting ratio</strong> (not speed or P/V).
          Agree the acceptance criterion first.
        </p>
      }
    >
      {s5 && !s5.required ? (
        <Section id="msa-s5-gate" title="Gate 5">
          <GateBox gate={s5.gate} />
        </Section>
      ) : (
        <>
          {s5 && s5.design.length > 0 && (
            <Section id="msa-s5-design" title="Scale-down design">
              <ResultTable rows={s5.design} csvName="scale_down_design.csv" />
              <p className="muted">
                With several mechanisms, run the most restrictive condition. A setting outside the lab limits cannot be
                reproduced in this reactor.
              </p>
            </Section>
          )}
          <Section id="msa-s5-run" title="Confirmation run">
            <div className="grid-2 prop-grid">
              <PropertyTable
                groups={[
                  {
                    title: "Acceptance criterion",
                    rows: [
                      { label: "Default", value: s5?.acceptance_text || "baseline ± meaningful change", readOnly: true },
                      row.number("acceptance_limit", "Agreed limit instead", unit),
                      row.select("limiting_mechanism", "Limiting mechanism", [
                        { code: "", label: "First controlling mechanism" },
                        ...controlling.map((code, k) => ({ code, label: res?.stage3.controlling_labels[k] ?? code })),
                      ]),
                    ],
                  },
                ]}
              />
              <PropertyTable
                groups={[
                  {
                    title: "Run as performed",
                    rows: [
                      row.number("N_rpm", "Lab speed N", "RPM", { positive: true }),
                      row.number("feed_time_min", "Feed time", "min", { positive: true, hidden: !fed }),
                      row.select("feed_location", "Feed location", [{ code: "", label: "As the screening baseline" }, ...items(opt, "locations")], { hidden: !fed }),
                      row.number("response", "Response", unit),
                    ],
                  },
                ]}
              />
            </div>
            <Switch
              label="Acceptance criterion agreed before testing"
              checked={cf.criteria_agreed}
              onChange={(criteria_agreed) => set({ criteria_agreed })}
            />
            {s5 && s5.matched.length > 0 && (
              <>
                <h4>Was the plant limiting ratio reproduced?</h4>
                <ResultTable rows={s5.matched} />
                <p className="muted">
                  The run must be at least as severe as the plant worst case for the limiting mechanism.
                </p>
              </>
            )}
            {s5?.accepted === false && (
              <TextArea
                label="Investigation of the deviation"
                value={cf.deviation_notes}
                onChange={(deviation_notes) => set({ deviation_notes })}
              />
            )}
          </Section>

          <Section id="msa-s5-control" title="Control strategy inputs">
            <MultiSelect
              label="Proposed CPPs"
              options={opt.strings.cpp_candidates ?? []}
              value={cf.cpps}
              placeholder="None"
              onChange={(cpps) => set({ cpps })}
            />
            <TextArea label="CPP set-points and limits" value={cf.cpp_notes} onChange={(cpp_notes) => set({ cpp_notes })} placeholder="e.g. agitation ≥ minimum speed, subsurface feed, feed time ≥ 3 h" />
            <TextArea label="NOR / PAR inputs" value={cf.nor_par} onChange={(nor_par) => set({ nor_par })} />
            <TextArea label="Monitoring" value={cf.monitoring} onChange={(monitoring) => set({ monitoring })} />
            <TextArea label="Open risks" value={cf.open_risks} onChange={(open_risks) => set({ open_risks })} placeholder="e.g. dip-pipe back-mixing during holds" />
          </Section>

          <Section id="msa-s5-review" title="Technical review">
            <div className="prop-narrow">
              <PropertyTable
                groups={[
                  {
                    title: "Review",
                    rows: [
                      record.text("technical_reviewer", "Technical reviewer", "not the assessor"),
                      row.text("review_date", "Review date"),
                    ],
                  },
                ]}
              />
            </div>
            <Switch
              label="Reviewer accepts the evidence, criterion and residual risk"
              checked={cf.review_accepted}
              onChange={(review_accepted) =>
                set({ review_accepted, review_date: review_accepted && !cf.review_date ? localDate() : cf.review_date })
              }
            />
          </Section>
          {s5 && (
            <Section id="msa-s5-gate" title="Gate 5">
              <GateBox gate={s5.gate} />
            </Section>
          )}
        </>
      )}
    </StageCard>
  );
}
