import type { Row } from "../api/tables";
import { csvBlob, downloadBlob } from "../pages/assessment/model";
import { CopyTableButton } from "./CopyButton";
import { sym } from "./Sym";
import { Pill, STATUS_ICON, stripIcon, toneOf } from "./Tone";

const NUMERIC = /^[+\-−]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][+\-−]?\d+)?\s?%?$/;
const BLANK = /^[—–-]?$/;
const STALE_TITLE = "The results are being updated — available again when the new values arrive.";

/** True for text that is a plain number: optional sign, thousands separators, decimals, exponent and a
 * trailing %. Ranges, values with units, status text and dashes are not. */
export function isNumericText(text: string): boolean {
  return NUMERIC.test(text.trim());
}

const textOf = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());

/** Columns whose filled cells are mostly plain numbers: their header is right-aligned with the figures. */
export function numericColumns(rows: Row[]): Set<string> {
  const out = new Set<string>();
  for (const c of Object.keys(rows[0] ?? {})) {
    const filled = rows.map((r) => textOf(r[c])).filter((t) => !BLANK.test(t));
    if (filled.filter(isNumericText).length > filled.length / 2) out.add(c);
  }
  return out;
}

function Cell({ value, symbol = false }: { value: unknown; symbol?: boolean }) {
  if (value === null || value === undefined) return <>—</>;
  const text = String(value);
  if (symbol) return <>{sym(text)}</>;
  return STATUS_ICON.test(text) ? <Pill tone={toneOf(text)}>{stripIcon(text)}</Pill> : <>{text}</>;
}

/** Pre-formatted result rows (server strings) with "Copy table" and an optional CSV download. */
export function ResultTable({ rows, csvName, stale = false }: { rows: Row[]; csvName?: string; stale?: boolean }) {
  const cols = Object.keys(rows[0] ?? {});
  const numeric = numericColumns(rows);
  const title = stale ? STALE_TITLE : undefined;
  return (
    <>
      <div className="table-scroll">
        <table className="results num-align">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c} className={numeric.has(c) ? "num" : undefined}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c} className={c !== "Symbol" && isNumericText(textOf(r[c])) ? "num" : undefined}>
                    <Cell value={r[c]} symbol={c === "Symbol"} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-actions">
        {csvName && (
          <button
            type="button"
            className="link-btn"
            disabled={stale}
            title={title}
            onClick={() => downloadBlob(csvBlob(rows), csvName)}
          >
            Download CSV
          </button>
        )}
        <CopyTableButton rows={rows} disabled={stale || !rows.length} title={title} />
      </div>
    </>
  );
}
