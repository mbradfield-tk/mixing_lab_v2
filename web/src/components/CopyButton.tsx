import { useEffect, useRef, useState } from "react";
import { copyText, toTsv } from "../pages/assessment/model";

type Records = Record<string, unknown>[];

const FEEDBACK_MS = 2000;

/** "Copy table": puts the rows on the clipboard as tab-separated text (header + rows), which pastes
 * into Excel as a table. The label briefly reads "Copied" (or "Copy failed" when the browser refuses). */
export function CopyTableButton({
  rows,
  disabled = false,
  title,
  copy = copyText,
}: {
  /** The records, or a function building them when the button is pressed. */
  rows: Records | (() => Records);
  disabled?: boolean;
  title?: string;
  /** Writes the text; defaults to the clipboard (with its plain-HTTP fallback). */
  copy?: (text: string) => Promise<unknown>;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const [error, setError] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function onCopy() {
    let failure = "";
    try {
      await copy(toTsv(typeof rows === "function" ? rows() : rows));
    } catch (err) {
      failure = (err instanceof Error && err.message) || "Copy failed — select the table and copy it manually.";
    }
    setError(failure);
    setState(failure ? "failed" : "copied");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), FEEDBACK_MS);
  }

  const announce = state === "copied" ? "Table copied to the clipboard." : state === "failed" ? error : "";
  return (
    <>
      <button
        type="button"
        className="link-btn"
        disabled={disabled}
        title={state === "failed" ? error : title}
        onClick={() => void onCopy()}
      >
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy table"}
      </button>
      <span className="visually-hidden" role="status">
        {announce}
      </span>
    </>
  );
}
