import type { ReactNode } from "react";
import type { Schemas } from "../../api/client";
import type { Row } from "../../api/tables";
import { Pill, VerdictBanner } from "../../components/Insights";
import type { PropertyRow } from "../../components/PropertyTable";
import { ResultTable } from "../../components/ResultTable";
import {
  BLANK_ANSWER, checkLabel, checkTone, gateClosed, gateLabel, gateStatusTone, gateTone, type AnswerInput, type Inputs, type MsaGate, type MsaOptions,
  type MsaResult, type RangeInput,
} from "./model";

export interface StageProps {
  i: Inputs;
  update: <K extends keyof Inputs>(section: K, patch: Partial<Inputs[K]>) => void;
  res: MsaResult | undefined;
  opt: MsaOptions;
  db: Schemas["OptionsResult"] | undefined;
}

export const SELECT = { code: "", label: "- select -" };
export const items = (opt: MsaOptions, name: string) => opt.lists[name] ?? [];
export const choose = (opt: MsaOptions, name: string) => [SELECT, ...items(opt, name)];
export const labelOf = (opt: MsaOptions, name: string, code: string) =>
  items(opt, name).find((o) => o.code === code)?.label ?? code;

/** Property-table rows bound to one section of the inputs. */
export function rowsFor<K extends keyof Inputs>(p: StageProps, section: K) {
  type Key = keyof Inputs[K] & string;
  const bind = (key: Key) => ({
    value: String(p.i[section][key] ?? ""),
    onChange: (v: string) => p.update(section, { [key]: v } as unknown as Partial<Inputs[K]>),
  });
  return {
    /** Numeric cell; blank is allowed unless ``extra.optional`` is set to false. */
    number: (key: Key, label: ReactNode, unit = "", extra: Partial<PropertyRow> = {}): PropertyRow => ({
      label, unit, optional: true, ...bind(key), ...extra,
    }),
    text: (key: Key, label: ReactNode, placeholder = "", extra: Partial<PropertyRow> = {}): PropertyRow => ({
      label, text: true, placeholder, ...bind(key), ...extra,
    }),
    select: (key: Key, label: ReactNode, options: PropertyRow["options"], extra: Partial<PropertyRow> = {}): PropertyRow => ({
      label, options, ...bind(key), ...extra,
    }),
  };
}

export function TextArea({
  label, value, onChange, rows = 2, placeholder,
}: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  return (
    <label className="msa-textarea">
      {label}
      <textarea rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function Bullets({ items: list }: { items: string[] }) {
  if (!list.length) return null;
  return (
    <ul className="msa-bullets">
      {list.map((text, k) => (
        <li key={k}>{text}</li>
      ))}
    </ul>
  );
}

/** A collapsed reference table. */
export function Reference({ title, rows, children }: { title: string; rows?: Row[]; children?: ReactNode }) {
  return (
    <details className="msa-reference">
      <summary>{title}</summary>
      {rows && rows.length > 0 && <ResultTable rows={rows} />}
      {children}
    </details>
  );
}

export function Checklist({ checks }: { checks: MsaGate["checklist"] }) {
  if (!checks?.length) return null;
  return (
    <ul className="msa-checklist">
      {checks.map((c, k) => (
        <li key={k} className={`tone-${checkTone(c.status)}`}>
          <Pill tone={checkTone(c.status)}>{checkLabel(c.status)}</Pill>
          <span>
            {c.text}
            {c.note && <span className="muted"> — {c.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Gate result: banner, checklist of what must be true and the actions that close it. */
export function GateBox({ gate, children }: { gate: MsaGate; children?: ReactNode }) {
  return (
    <div className="msa-gate">
      <VerdictBanner tone={gateTone(gate)} eyebrow={`Gate ${gate.gate} · ${gateLabel(gate.status)}`} title={gate.headline}>
        {gate.detail && <p>{gate.detail}</p>}
        {children}
      </VerdictBanner>
      <Checklist checks={gate.checklist} />
      {(gate.actions?.length ?? 0) > 0 && (
        <>
          <h4>{gateClosed(gate) ? "Next" : "To close this gate"}</h4>
          <Bullets items={gate.actions ?? []} />
        </>
      )}
    </div>
  );
}

/**
 * A top-level card of the workflow (record, stage, summary) that can be collapsed. The road map
 * lists it under ``label`` and opens it when it is navigated to.
 */
export function Panel({
  id, label, title, children,
}: {
  id: string;
  label: string;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card msa-panel" id={id} data-road-top={label}>
      <details open>
        <summary>
          <h2>{title}</h2>
        </summary>
        {children}
      </details>
    </section>
  );
}

/** A collapsible sub-section of a panel, listed in the road map under its title. */
export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <details className="msa-section" id={id} data-road-sub={title} open>
      <summary>
        <h3>{title}</h3>
      </summary>
      {children}
    </details>
  );
}

/** One stage: title with its gate status, the "at a glance" summary, then the content. */
export function StageCard({
  n, opt, gate, lead, children,
}: {
  n: number;
  opt: MsaOptions;
  gate?: MsaGate;
  lead?: ReactNode;
  children: ReactNode;
}) {
  const info = opt.stages.find((st) => st.stage === n);
  return (
    <Panel
      id={`msa-stage-${n}`}
      label={info?.title ?? `Stage ${n}`}
      title={
        <>
          Stage {n} – {info?.title}{" "}
          {gate && <Pill tone={gateStatusTone(gate.status)}>{gateLabel(gate.status)}</Pill>}
        </>
      }
    >
      {lead}
      {info && (
        <details className="msa-glance">
          <summary>At a glance</summary>
          <dl>
            <dt>Goal</dt>
            <dd>{info.goal}</dd>
            <dt>Inputs</dt>
            <dd>{info.inputs}</dd>
            <dt>Outputs</dt>
            <dd>{info.outputs}</dd>
            <dt>Gate</dt>
            <dd>{info.gate}</dd>
            <dt>Plant data</dt>
            <dd>{info.plant_data}</dd>
          </dl>
        </details>
      )}
      {children}
    </Panel>
  );
}

/** A block of the triage form: optional prompt, the inputs, and what the answers lead to. */
export function Block({ block, children }: { block: MsaOptions["blocks"][number]; children: ReactNode }) {
  return (
    <fieldset className="msa-block">
      <legend>
        {block.code} · {block.title}
      </legend>
      {block.question && <p className="msa-ask">{block.question}</p>}
      {children}
      {block.triggers && <p className="muted msa-triggers">{block.triggers}</p>}
    </fieldset>
  );
}

const CLOSURE = ["E", "G", "H", "I", "J", "L"];

/** The closure questions of a block: answer, confidence, detail, rationale and evidence reference. */
export function QuestionTable({ p, block }: { p: StageProps; block: string }) {
  const questions = p.opt.questions.filter(
    (q) => q.block === block && (q.code !== "change_affects_response" || p.i.triage.vessel_changes.length > 0),
  );
  if (!questions.length) return null;
  const set = (code: string, patch: Partial<AnswerInput>) =>
    p.update("triage", {
      answers: { ...p.i.triage.answers, [code]: { ...(p.i.triage.answers[code] ?? BLANK_ANSWER), ...patch } },
    });
  return (
    <div className="table-scroll">
      <table className="msa-questions msa-answers">
        <thead>
          <tr>
            <th>Question</th>
            <th>Answer</th>
            <th>Confidence</th>
            <th>Detail</th>
            <th>Rationale</th>
            <th>Evidence</th>
          </tr>
        </thead>
        <tbody>
          {questions.map((q) => {
            const a = p.i.triage.answers[q.code] ?? BLANK_ANSWER;
            const unsupported = CLOSURE.includes(block) && a.answer === "no" && !a.rationale.trim() && !a.evidence.trim();
            return (
              <tr key={q.code}>
                <th scope="row">{q.text}</th>
                <td>
                  <select
                    aria-label={`${q.text} answer`}
                    value={a.answer}
                    onChange={(e) => set(q.code, { answer: e.target.value as AnswerInput["answer"] })}
                  >
                    <option value="">- select -</option>
                    {q.answers.map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    aria-label={`${q.text} confidence`}
                    value={a.confidence}
                    onChange={(e) => set(q.code, { confidence: e.target.value as AnswerInput["confidence"] })}
                  >
                    <option value="">-</option>
                    {items(p.opt, "confidence").map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    aria-label={`${q.text} detail`}
                    value={a.detail}
                    placeholder={q.detail}
                    onChange={(e) => set(q.code, { detail: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`${q.text} rationale`}
                    value={a.rationale}
                    aria-invalid={unsupported || undefined}
                    placeholder={unsupported ? "Needed for a “No”" : ""}
                    onChange={(e) => set(q.code, { rationale: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`${q.text} evidence reference`}
                    value={a.evidence}
                    placeholder="Experiment ID, report"
                    onChange={(e) => set(q.code, { evidence: e.target.value })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Min / max entry of a safe range. */
export function RangeRow({
  label, unit, value, onChange, note,
}: {
  label: string;
  unit: string;
  value: RangeInput;
  onChange: (value: RangeInput) => void;
  note?: string;
}) {
  return (
    <tr>
      <th scope="row">
        {label}
        {note && <span className="muted"> ({note})</span>}
      </th>
      <td>
        <input
          type="number"
          step="any"
          aria-label={`${label} minimum`}
          value={value.min}
          onChange={(e) => onChange({ ...value, min: e.target.value })}
        />
      </td>
      <td>
        <input
          type="number"
          step="any"
          aria-label={`${label} maximum`}
          value={value.max}
          onChange={(e) => onChange({ ...value, max: e.target.value })}
        />
      </td>
      <td className="muted">{unit}</td>
    </tr>
  );
}

/** Shown in place of a stage's results until its inputs allow a calculation. */
export function Blocked({ text }: { text: string }) {
  return text ? <p className="stale-note">⚠️ {text}</p> : null;
}
