import { useId, type ReactNode } from "react";

export interface PropertyRow {
  label: ReactNode;
  unit?: string;
  value: string;
  onChange?: (value: string) => void;
  /** Choice list for a dropdown cell; omit for a numeric cell. */
  options?: (string | { code: string; label: string })[];
  /** Free-text cell instead of a numeric one. */
  text?: boolean;
  hidden?: boolean;
  disabled?: boolean;
  /** Calculated value shown but not editable. */
  readOnly?: boolean;
  /** Numeric cell: the value must be greater than 0. */
  positive?: boolean;
  /** Numeric cell: lowest allowed value (inclusive). */
  min?: number;
  /** Numeric cell: highest allowed value (inclusive). */
  max?: number;
  /** Numeric cell that may be left blank. */
  optional?: boolean;
  /** Message to show under the cell (overrides the built-in checks). */
  error?: string;
  /** Hint shown in an empty cell, e.g. a typical value. */
  placeholder?: string;
}

/** Why a row's value is not usable, or "" when it is fine (numeric, editable rows only). */
export function rowError(r: PropertyRow): string {
  if (r.error) return r.error;
  if (r.hidden || r.disabled || r.readOnly || r.options || r.text || !r.onChange) return "";
  const text = r.value.trim();
  if (text === "") return r.optional ? "" : "Enter a number";
  const x = Number(text);
  if (!Number.isFinite(x)) return "Enter a number";
  if (r.positive && x <= 0) return "Must be greater than 0";
  if (r.min !== undefined && x < r.min) return r.min === 0 ? "Cannot be negative" : `Must be at least ${r.min}`;
  if (r.max !== undefined && x > r.max) return `Must be at most ${r.max}`;
  return "";
}

export interface PropertyGroup {
  title: string;
  rows: PropertyRow[];
}

/** Compact editable parameter sheet: one group header row, then Parameter | Value | Unit rows. */
export function PropertyTable({ groups }: { groups: PropertyGroup[] }) {
  const id = useId();
  return (
    <table className="prop-table">
      <colgroup>
        <col className="prop-label" />
        <col className="prop-value" />
        <col className="prop-unit" />
      </colgroup>
      {groups.map((g) => (
        <tbody key={g.title}>
          <tr className="prop-group">
            <th colSpan={3} scope="colgroup">
              {g.title}
            </th>
          </tr>
          {g.rows.map((r, i) => {
            if (r.hidden) return null;
            const name = `${g.title} ${typeof r.label === "string" ? r.label : i}`;
            const error = rowError(r);
            const errorId = error ? `${id}-${g.title}-${i}-error`.replace(/\s+/g, "-") : undefined;
            return (
              <tr key={i} className={error ? "prop-invalid" : undefined}>
                <th scope="row">{r.label}</th>
                <td>
                  {r.options ? (
                    <select
                      aria-label={name}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={errorId}
                      value={r.value}
                      disabled={r.disabled}
                      onChange={(e) => r.onChange?.(e.target.value)}
                    >
                      {r.options.map((o) =>
                        typeof o === "string" ? (
                          <option key={o}>{o}</option>
                        ) : (
                          <option key={o.code} value={o.code}>
                            {o.label}
                          </option>
                        ),
                      )}
                    </select>
                  ) : (
                    <input
                      aria-label={name}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={errorId}
                      className={[r.text ? "prop-text" : "", r.readOnly ? "computed" : ""].join(" ").trim() || undefined}
                      type={r.text || r.readOnly ? "text" : "number"}
                      step={r.text || r.readOnly ? undefined : "any"}
                      value={r.value}
                      placeholder={r.placeholder}
                      readOnly={r.readOnly}
                      disabled={r.disabled}
                      onChange={(e) => r.onChange?.(e.target.value)}
                    />
                  )}
                  {error && (
                    <span id={errorId} className="field-error" role="alert">
                      {error}
                    </span>
                  )}
                </td>
                <td className="muted">{r.unit}</td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
