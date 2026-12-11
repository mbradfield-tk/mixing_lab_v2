import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { isNumericText, numericColumns, ResultTable } from "./ResultTable";

describe("numeric cells", () => {
  afterEach(cleanup);

  it("recognises plain numbers only", () => {
    for (const text of ["0", "22.7", "-3.5", "+12.4%", "−0.2", "1,234,567.8", "1.2e-05", "3E+10", ".5", " 42 ", "95 %"])
      expect(isNumericText(text), text).toBe(true);
    for (const text of ["", "—", "-", "1.2 – 3.4", "12 m/s", "1,23", "1e", "1.2.3", "N/A", "🟢 12", "TMA 100 L", "1.5×"])
      expect(isNumericText(text), text).toBe(false);
  });

  it("flags a column as numeric when most of its filled cells are numbers", () => {
    const rows = [
      { Name: "A", Value: "1.5", Change: "+3.0%", Mixed: "12", Mostly: "1" },
      { Name: "B", Value: null, Change: "—", Mixed: "Turbulent", Mostly: "2" },
      { Name: "C", Value: "7", Change: "-1.2%", Mixed: "n/a", Mostly: "Laminar" },
    ];
    expect([...numericColumns(rows)]).toEqual(["Value", "Change", "Mostly"]);
    expect([...numericColumns([{ Empty: null }])]).toEqual([]);
  });

  it("right-aligns numeric cells and the headers of numeric columns, leaving text, pills and dashes alone", () => {
    render(
      <ResultTable
        rows={[
          { Parameter: "Power", Value: "1,250", Status: "🔴 Mixing-limited", Note: "12" },
          { Parameter: "Regime", Value: null, Status: "🟢 OK", Note: "Turbulent" },
        ]}
      />,
    );
    const cellClass = (text: string) => screen.getByText(text).closest("td, th")?.className ?? "";
    expect(cellClass("1,250")).toBe("num");
    expect(cellClass("12")).toBe("num"); // a number in a mixed column
    for (const text of ["Power", "Turbulent", "Mixing-limited", "—"]) expect(cellClass(text)).toBe("");
    expect(cellClass("Value")).toBe("num");
    for (const text of ["Parameter", "Status", "Note"]) expect(cellClass(text)).toBe("");
  });
});
