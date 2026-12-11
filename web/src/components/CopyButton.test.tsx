import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyTableButton } from "./CopyButton";
import { ResultTable } from "./ResultTable";

const ROWS = [
  { Parameter: "Tip speed", Value: "1,234.5", Units: "m/s" },
  { Parameter: "Regime", Value: "🟢 Turbulent", Units: null },
];
const TSV = "Parameter\tValue\tUnits\nTip speed\t1,234.5\tm/s\nRegime\t🟢 Turbulent\t";

/** A secure context with a Clipboard API (jsdom has neither). */
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}

describe("Copy table", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Reflect.deleteProperty(window, "isSecureContext");
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(document, "execCommand");
  });

  it("copies a result table as tab-separated text and confirms briefly", async () => {
    const writeText = mockClipboard();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ResultTable rows={ROWS} csvName="t.csv" />);
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy table" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(TSV);
    expect(screen.getByRole("status").textContent).toMatch(/copied/i);
    vi.advanceTimersByTime(2500);
    expect(await screen.findByRole("button", { name: "Copy table" })).toBeTruthy();
  });

  it("falls back to execCommand when the Clipboard API is unavailable", async () => {
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    render(<CopyTableButton rows={() => ROWS} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy table" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("reports a failed copy instead of throwing", async () => {
    render(<CopyTableButton rows={ROWS} />); // no Clipboard API and no execCommand
    fireEvent.click(screen.getByRole("button", { name: "Copy table" }));
    const button = await screen.findByRole("button", { name: "Copy failed" });
    expect(button.title).not.toBe("");
  });

  it("keeps the CSV and Copy buttons visible but disabled while the results are stale", () => {
    const writeText = mockClipboard();
    render(<ResultTable rows={ROWS} csvName="t.csv" stale />);
    for (const name of ["Download CSV", "Copy table"]) {
      const button = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.title).toMatch(/being updated/);
      fireEvent.click(button);
    }
    expect(writeText).not.toHaveBeenCalled();
  });
});
