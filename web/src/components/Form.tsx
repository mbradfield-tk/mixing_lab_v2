import { useId, type KeyboardEvent, type ReactNode } from "react";
import { ruleError, type Rule } from "../validate";

/** Labelled number input that keeps the typed text (parsed by the caller); ``rule`` flags an unusable entry beside it. */
export function NumberField({
  label,
  value,
  onChange,
  step = "any",
  min,
  rule,
}: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  step?: string;
  min?: number;
  rule?: Rule;
}) {
  const error = rule ? ruleError(value, rule) : undefined;
  return (
    <label>
      {label}
      <input
        type="number"
        step={step}
        min={min}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: (string | { code: string; label: string })[];
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) =>
          typeof o === "string" ? (
            <option key={o}>{o}</option>
          ) : (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ),
        )}
      </select>
    </label>
  );
}

/** On/off switch (the Taipy "Off | On" toggle). */
export function Switch({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** Segmented choice between a few coded options: a radio group (one Tab stop; arrows, Home and End
 * move and select). */
export function Segmented({
  label,
  value,
  onChange,
  options,
}: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: { code: string; label: string }[];
}) {
  const labelId = useId();
  const checked = options.findIndex((o) => o.code === value);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = radios.indexOf(e.target as HTMLElement);
    const count = radios.length;
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? count - 1 : step ? (at + step + count) % count : -1;
    if (at < 0 || next < 0) return;
    e.preventDefault();
    radios[next]?.focus();
    if (next !== checked) onChange(options[next].code);
  }

  return (
    <div className="segmented-field">
      <span className="ms-label" id={labelId}>{label}</span>
      <div className="segmented" role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown}>
        {options.map((o, i) => (
          <button
            key={o.code}
            type="button"
            role="radio"
            aria-checked={value === o.code}
            tabIndex={i === Math.max(checked, 0) ? 0 : -1}
            className={value === o.code ? "active" : ""}
            onClick={() => onChange(o.code)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
