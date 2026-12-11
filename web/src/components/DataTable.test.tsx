import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToken, getToken, setToken } from "../api/token";
import { DataTable, parseCell } from "./DataTable";

const COLUMNS = [
  { column: "particle_name", label: "Particle" },
  { column: "rho_p_kg_m3", label: "Density" },
  { column: "notes", label: "Notes" },
];
const ROWS = [
  { particle_name: "B", rho_p_kg_m3: 2500, notes: "" },
  { particle_name: "A", rho_p_kg_m3: 1300.123456789, notes: "needle" },
  { particle_name: "C", rho_p_kg_m3: null, notes: "x" },
];

const names = () => screen.getAllByRole("row").slice(1).map((r) => r.querySelector("td")?.textContent);

describe("parseCell", () => {
  it("sends numbers (or null) for numeric columns and raw text otherwise", () => {
    expect(parseCell(" 12.5 ", true)).toBe(12.5);
    expect(parseCell("", true)).toBeNull();
    expect(parseCell("abc", true)).toBe("abc"); // the server reports the error
    expect(parseCell(" keep spaces ", false)).toBe(" keep spaces ");
  });
});

describe("DataTable", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("formats numbers to 6 significant figures and blanks as a dash", () => {
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" />);
    expect(screen.getByText("1300.12")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBe(2);
  });

  it("sorts by a column, numerically, with blanks last in both directions", () => {
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" />);
    fireEvent.click(screen.getByRole("button", { name: /Density/ }));
    expect(names()).toEqual(["A", "B", "C"]);
    fireEvent.click(screen.getByRole("button", { name: /Density/ }));
    expect(names()).toEqual(["B", "A", "C"]);
    fireEvent.click(screen.getByRole("button", { name: /Density/ }));
    expect(names()).toEqual(["B", "A", "C"]); // back to server order
  });

  it("pages long tables", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ particle_name: `P${i}`, rho_p_kg_m3: i, notes: "" }));
    render(<DataTable rows={rows} columns={COLUMNS} nameKey="particle_name" pageSize={12} />);
    expect(screen.getAllByRole("row").length).toBe(13);
    expect(screen.getByText(/Page 1 of 3/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(names()[0]).toBe("P12");
  });

  it("is read-only unless editable", () => {
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" />);
    fireEvent.click(screen.getByText("2500"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
  });

  it("commits an edit once (Enter then blur) with a typed value", async () => {
    const onEdit = vi.fn().mockResolvedValue({});
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" editable onEdit={onEdit} />);
    fireEvent.click(screen.getByText("2500"));
    const input = screen.getByRole("textbox", { name: "Density of B" });
    fireEvent.change(input, { target: { value: "2600" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(ROWS[0], "rho_p_kg_m3", 2600);
  });

  it("skips unchanged edits and cancels on Escape", () => {
    const onEdit = vi.fn().mockResolvedValue({});
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" editable onEdit={onEdit} />);
    fireEvent.click(screen.getByText("needle"));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    fireEvent.click(screen.getByText("2500"));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByText("2500")).toBeTruthy();
  });

  it("deletes only after confirmation", () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" editable onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete A" }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete A" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(onDelete).toHaveBeenCalledWith(ROWS[1]);
  });

  it("right-aligns the numbers of numeric columns under a right-aligned header", () => {
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" />);
    expect(screen.getByText("2500").className).toContain("num");
    expect(screen.getByRole("columnheader", { name: /Density/ }).className).toContain("num");
    expect(screen.getByRole("columnheader", { name: /Notes/ }).className).not.toContain("num");
    expect(screen.getByText("needle").className).not.toContain("num");
  });

  it("is one Tab stop whose cells are reached with the arrow keys", () => {
    const { container } = render(
      <DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" editable onDelete={vi.fn()} />,
    );
    const focused = () => document.activeElement as HTMLElement;
    const press = (key: string, init = {}) => fireEvent.keyDown(focused(), { key, ...init });
    const tabStops = () => container.querySelectorAll('table [tabindex="0"]');
    expect(screen.getByRole("grid")).toBeTruthy();
    expect([...tabStops()]).toEqual([screen.getByText("B")]);

    screen.getByText("B").focus();
    press("ArrowRight");
    expect(focused().textContent).toBe("2500");
    press("ArrowDown");
    expect(focused().textContent).toBe("1300.12");
    press("ArrowLeft");
    press("ArrowLeft"); // stays in the first column
    expect(focused().textContent).toBe("A");
    press("End");
    expect(focused()).toBe(screen.getByRole("button", { name: "Delete A" }));
    press("ArrowUp");
    press("ArrowUp"); // the header has no actions cell: lands on the last sort button
    expect(focused()).toBe(screen.getByRole("button", { name: /Notes/ }));
    press("Home", { ctrlKey: true });
    expect(focused()).toBe(screen.getByRole("button", { name: /Particle/ }));
    expect([...tabStops()]).toEqual([focused()]);
  });

  it("edits with the keyboard: Enter, F2 or typing start; Enter and Tab commit and move; Escape cancels", () => {
    const onEdit = vi.fn().mockResolvedValue({});
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" editable onEdit={onEdit} />);
    const focused = () => document.activeElement as HTMLInputElement;

    screen.getByText("2500").focus();
    fireEvent.keyDown(focused(), { key: "Enter" });
    expect(focused()).toBe(screen.getByRole("textbox", { name: "Density of B" }));
    expect(focused().value).toBe("2500");
    fireEvent.change(focused(), { target: { value: "2600" } });
    fireEvent.keyDown(focused(), { key: "Enter" });
    expect(onEdit).toHaveBeenLastCalledWith(ROWS[0], "rho_p_kg_m3", 2600);
    expect(focused().textContent).toBe("1300.12"); // the cell below

    fireEvent.keyDown(focused(), { key: "7" }); // typing replaces the value
    expect(focused()).toBe(screen.getByRole("textbox", { name: "Density of A" }));
    expect(focused().value).toBe("7");
    fireEvent.keyDown(focused(), { key: "Tab" });
    expect(onEdit).toHaveBeenLastCalledWith(ROWS[1], "rho_p_kg_m3", 7);
    expect(focused().textContent).toBe("needle"); // the cell to the right

    fireEvent.keyDown(focused(), { key: "F2" });
    fireEvent.change(focused(), { target: { value: "changed" } });
    fireEvent.keyDown(focused(), { key: "Tab", shiftKey: true });
    expect(onEdit).toHaveBeenLastCalledWith(ROWS[1], "notes", "changed");
    expect(focused().textContent).toBe("1300.12");

    fireEvent.keyDown(focused(), { key: "Enter" });
    fireEvent.change(focused(), { target: { value: "1" } });
    fireEvent.keyDown(focused(), { key: "Escape" });
    expect(onEdit).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(focused().textContent).toBe("1300.12"); // focus is back on the cell
  });

  it("marks locked cells read-only and ignores the editing keys", () => {
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" />);
    const cell = screen.getByText("2500");
    expect(cell.getAttribute("aria-readonly")).toBe("true");
    cell.focus();
    for (const key of ["Enter", "F2", "9"]) fireEvent.keyDown(cell, { key });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(cell, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("1300.12");
  });

  it("copies every row in the current sort order with full-precision values", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<DataTable rows={ROWS} columns={COLUMNS} nameKey="particle_name" pageSize={2} />);
    fireEvent.click(screen.getByRole("button", { name: /Density/ }));
    fireEvent.click(screen.getByRole("button", { name: "Copy table" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("Particle\tDensity\tNotes\nA\t1300.123456789\tneedle\nB\t2500\t\nC\t\tx");
    Reflect.deleteProperty(window, "isSecureContext");
    Reflect.deleteProperty(navigator, "clipboard");
  });
});

describe("admin token", () => {
  afterEach(() => {
    clearToken();
    vi.useRealTimers();
  });

  it("expires a minute before the server's TTL", () => {
    vi.useFakeTimers();
    setToken("t", 3600);
    expect(getToken()).toBe("t");
    vi.advanceTimersByTime(3540 * 1000);
    expect(getToken()).toBeNull();
  });
});
