import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Column, Row } from "../api/tables";
import { formatG } from "../format";
import { CopyTableButton } from "./CopyButton";

type SortDir = "asc" | "desc";
/** Grid position of a focusable cell: row 0 is the header, rows 1… are the rows of the current page. */
type CellPos = { r: number; c: number };

export interface DataTableProps {
  rows: Row[];
  columns: Column[];
  /** Column holding the row's unique name (used as the React key and in prompts). */
  nameKey: string;
  editable?: boolean;
  onEdit?: (row: Row, column: string, value: unknown) => Promise<unknown>;
  onDelete?: (row: Row) => Promise<unknown>;
  pageSize?: number;
  /** Significant figures for numbers (Python `.{digits}g`). */
  digits?: number;
  /** Accessible name of the grid. */
  ariaLabel?: string;
}

const isBlank = (v: unknown) => v === null || v === undefined || v === "";

export function display(v: unknown, digits = 6): string {
  if (isBlank(v)) return "—";
  return typeof v === "number" ? formatG(v, digits) : String(v);
}

/** Text typed into a cell -> the value sent to the API (numeric columns send numbers / null). */
export function parseCell(text: string, numeric: boolean): unknown {
  const t = text.trim();
  if (!numeric) return text;
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : text; // let the server reject non-numbers with a message
}

function compare(a: unknown, b: unknown): number {
  if (isBlank(a)) return isBlank(b) ? 0 : 1;
  if (isBlank(b)) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Sortable, paged table; when `editable`, click a cell to edit it (Enter saves, Esc cancels).
 *
 * Keyboard (ARIA grid, one Tab stop): arrows / Home / End move between cells (the sort buttons are the
 * header cells), Page Up / Down change page; on an editable cell Enter or F2 edits the value and a typed
 * character replaces it. While editing, Enter saves and moves down, Tab / Shift+Tab save and move
 * right / left, Esc cancels; focus returns to the grid.
 */
export function DataTable({
  rows,
  columns,
  nameKey,
  editable = false,
  onEdit,
  onDelete,
  pageSize = 12,
  digits = 6,
  ariaLabel,
}: DataTableProps) {
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(null);
  const [page, setPage] = useState(0);
  const [editing, setEditingState] = useState<{ name: string; column: string; text: string } | null>(null);
  // Mirrors `editing` so Enter followed by the input's blur commits only once.
  const editRef = useRef(editing);
  const setEditing = (value: typeof editing) => {
    editRef.current = value;
    setEditingState(value);
  };
  const table = useRef<HTMLTableElement>(null);
  const [active, setActive] = useState<CellPos>({ r: 1, c: 0 });
  // Cell to focus once the next render is on screen (after a move, a page change or the end of an edit).
  const focusNext = useRef<CellPos | null>(null);
  const focusWithin = useRef(false);

  const numeric = useMemo(() => {
    const out = new Set<string>();
    for (const { column } of columns) {
      const values = rows.map((r) => r[column]).filter((v) => !isBlank(v));
      if (values.length && values.every((v) => typeof v === "number")) out.add(column);
    }
    return out;
  }, [rows, columns]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const factor = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const blankA = isBlank(a[sort.key]);
      const blankB = isBlank(b[sort.key]);
      if (blankA || blankB) return compare(a[sort.key], b[sort.key]); // blanks always last
      return factor * compare(a[sort.key], b[sort.key]);
    });
  }, [rows, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visible = sorted.slice(current * pageSize, (current + 1) * pageSize);

  const hasActions = editable && !!onDelete;
  const clamp = ({ r, c }: CellPos): CellPos => {
    const row = Math.max(0, Math.min(r, visible.length));
    const lastCol = columns.length - (hasActions && row > 0 ? 0 : 1);
    return { r: row, c: Math.max(0, Math.min(c, lastCol)) };
  };
  // Roving tabindex: the only cell in the Tab order.
  const tabStop = clamp(active);
  const cellProps = (r: number, c: number) => ({
    "data-cell": `${r}:${c}`,
    tabIndex: tabStop.r === r && tabStop.c === c ? 0 : -1,
    onFocus: () => {
      if (tabStop.r !== r || tabStop.c !== c) setActive({ r, c });
    },
  });

  function focusCell(pos: CellPos) {
    focusNext.current = pos;
    setActive(pos);
  }

  useEffect(() => {
    if (editRef.current) return;
    // The focused cell can disappear when the rows change (delete, re-sort, rename): keep focus in the grid.
    const lost = focusWithin.current && (!document.activeElement || document.activeElement === document.body);
    const next = focusNext.current ?? (lost ? tabStop : null);
    focusNext.current = null;
    if (!next) return;
    const { r, c } = clamp(next);
    table.current?.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`)?.focus();
  });

  function startEdit(row: Row, column: string, text = isBlank(row[column]) ? "" : String(row[column])) {
    setEditing({ name: String(row[nameKey]), column, text });
  }

  function toggleSort(key: string) {
    setSort((s) =>
      s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null,
    );
  }

  async function commit() {
    const edit = editRef.current;
    if (!edit) return;
    const { name, column, text } = edit;
    setEditing(null);
    const row = rows.find((r) => String(r[nameKey]) === name);
    if (!row || !onEdit) return;
    const value = parseCell(text, numeric.has(column));
    const unchanged = isBlank(row[column]) ? isBlank(value) : row[column] === value;
    if (!unchanged) await onEdit(row, column, value).catch(() => undefined);
  }

  function onGridKey(e: KeyboardEvent<HTMLTableElement>) {
    const cell = (e.target as HTMLElement).dataset.cell;
    if (cell === undefined || e.altKey) return; // typing in the cell editor, or a browser shortcut
    const [r, c] = cell.split(":").map(Number);
    const ctrl = e.ctrlKey || e.metaKey;
    const moves: Record<string, CellPos> = {
      ArrowUp: { r: r - 1, c },
      ArrowDown: { r: r + 1, c },
      ArrowLeft: { r, c: c - 1 },
      ArrowRight: { r, c: c + 1 },
      Home: { r: ctrl ? 0 : r, c: 0 },
      End: { r: ctrl ? visible.length : r, c: columns.length },
    };
    const turn = e.key === "PageDown" ? 1 : e.key === "PageUp" ? -1 : 0;
    const row = r > 0 ? visible[r - 1] : undefined;
    const column = columns[c]?.column;
    if (Object.hasOwn(moves, e.key)) {
      focusCell(clamp(moves[e.key]));
    } else if (turn && current + turn >= 0 && current + turn < pages) {
      setPage(current + turn);
      focusCell({ r, c });
    } else if (editable && row && column && (e.key === "Enter" || e.key === "F2")) {
      startEdit(row, column);
    } else if (editable && row && column && e.key.length === 1 && !ctrl) {
      startEdit(row, column, e.key);
    } else {
      return;
    }
    e.preventDefault();
  }

  /** Next / previous editable cell in reading order (wraps between rows; stays put at either end). */
  function tabFrom({ r, c }: CellPos, step: 1 | -1): CellPos {
    const i = (r - 1) * columns.length + c + step;
    if (i < 0 || i >= visible.length * columns.length) return { r, c };
    return { r: Math.floor(i / columns.length) + 1, c: i % columns.length };
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>, pos: CellPos) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      void commit();
      focusCell({ r: pos.r + 1, c: pos.c });
    } else if (e.key === "Tab") {
      e.preventDefault();
      void commit();
      focusCell(tabFrom(pos, e.shiftKey ? -1 : 1));
    } else if (e.key === "Escape") {
      e.stopPropagation(); // do not also close a surrounding dialog
      setEditing(null);
      focusCell(pos);
    }
  }

  const copyRows = () => {
    const heads = columns.map(({ column, label }, i) =>
      columns.findIndex((other) => other.label === label) === i ? label : `${label} (${column})`,
    );
    return sorted.map((row) => Object.fromEntries(columns.map(({ column }, i) => [heads[i], row[column]])));
  };

  return (
    <div className="data-table">
      <div className="table-scroll">
        <table
          ref={table}
          className="num-align"
          role="grid"
          aria-label={ariaLabel}
          aria-rowcount={sorted.length + 1}
          onKeyDown={onGridKey}
          onFocus={() => (focusWithin.current = true)}
          onBlur={() => (focusWithin.current = false)}
        >
          <thead>
            <tr role="row" aria-rowindex={1}>
              {columns.map(({ column, label }, c) => (
                <th
                  key={column}
                  role="columnheader"
                  className={numeric.has(column) ? "num" : undefined}
                  aria-sort={sort?.key === column ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                >
                  <button type="button" className="th-sort" {...cellProps(0, c)} onClick={() => toggleSort(column)}>
                    {label}
                    <span className="sort-mark">
                      {sort?.key === column ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
                    </span>
                  </button>
                </th>
              ))}
              {hasActions && <th role="columnheader" aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => {
              const name = String(row[nameKey]);
              return (
                <tr key={`${current * pageSize + i}:${name}`} role="row" aria-rowindex={current * pageSize + i + 2}>
                  {columns.map(({ column, label }, c) => {
                    const isEditing = editing?.name === name && editing.column === column;
                    const text = display(row[column], digits);
                    return (
                      <td
                        key={column}
                        role="gridcell"
                        aria-readonly={!editable}
                        {...cellProps(i + 1, c)}
                        className={`${numeric.has(column) ? "num" : ""} ${editable ? "editable" : ""}`}
                        title={editable ? `${text} — click or press Enter to edit` : text}
                        onClick={editable && !isEditing ? () => startEdit(row, column) : undefined}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            aria-label={`${label} of ${name}`}
                            value={editing.text}
                            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                            onKeyDown={(e) => onKey(e, { r: i + 1, c })}
                            onBlur={() => void commit()}
                          />
                        ) : (
                          text
                        )}
                      </td>
                    );
                  })}
                  {hasActions && (
                    <td role="gridcell">
                      <button
                        type="button"
                        className="icon-btn"
                        title={`Delete ${name}`}
                        aria-label={`Delete ${name}`}
                        {...cellProps(i + 1, columns.length)}
                        onClick={() => {
                          if (window.confirm(`Delete '${name}'? This cannot be undone.`))
                            void onDelete(row).catch(() => undefined);
                        }}
                      >
                        🗑
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {!visible.length && (
              <tr role="row">
                <td role="gridcell" colSpan={columns.length + 1} className="empty">
                  No matching rows.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-actions">
        <CopyTableButton rows={copyRows} disabled={!sorted.length} />
      </div>
      {pages > 1 && (
        <div className="pager">
          <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>
            ‹ Prev
          </button>
          <span>
            Page {current + 1} of {pages} ({sorted.length} rows)
          </span>
          <button type="button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Next ›
          </button>
        </div>
      )}
    </div>
  );
}
