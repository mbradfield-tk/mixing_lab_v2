import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { MultiSelect } from "./MultiSelect";

function Harness() {
  const [value, setValue] = useState<string[]>([]);
  return (
    <>
      <MultiSelect label="Vessels" options={["R-101", "R-102", "R-103"]} value={value} onChange={setValue} />
      <button type="button">After</button>
    </>
  );
}

describe("MultiSelect", () => {
  afterEach(cleanup);

  it("is a labelled disclosure button over a group of labelled checkboxes", () => {
    render(<Harness />);
    const button = screen.getByRole("button", { name: /^Vessels All/ });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox")).toBeNull();

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const popup = document.getElementById(button.getAttribute("aria-controls") ?? "");
    expect(popup?.getAttribute("role")).toBe(button.getAttribute("aria-haspopup"));
    expect(popup?.contains(screen.getByRole("group", { name: "Vessels" }))).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "R-102" }));
    expect(screen.getByRole("button", { name: /^Vessels R-102/ })).toBe(button);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("moves between options with the arrow keys, Home and End; Escape closes and refocuses the button", () => {
    render(<Harness />);
    const button = screen.getByRole("button", { name: /^Vessels/ });
    const focused = () => document.activeElement as HTMLElement;
    button.focus();
    fireEvent.keyDown(button, { key: "ArrowDown" }); // opens on the first option
    const boxes = screen.getAllByRole("checkbox");
    expect(focused()).toBe(boxes[0]);
    fireEvent.keyDown(focused(), { key: "ArrowDown" });
    expect(focused()).toBe(boxes[1]);
    fireEvent.keyDown(focused(), { key: "End" });
    fireEvent.keyDown(focused(), { key: "ArrowDown" }); // stays on the last option
    expect(focused()).toBe(boxes[2]);
    fireEvent.keyDown(focused(), { key: "ArrowUp" });
    expect(focused()).toBe(boxes[1]);
    fireEvent.keyDown(focused(), { key: "Home" });
    expect(focused()).toBe(boxes[0]);

    fireEvent.keyDown(focused(), { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(focused()).toBe(button);
  });

  it("closes when focus moves to another control or on a click outside", () => {
    render(<Harness />);
    const button = screen.getByRole("button", { name: /^Vessels/ });
    const after = screen.getByRole("button", { name: "After" });
    fireEvent.click(button);
    fireEvent.blur(screen.getAllByRole("checkbox")[2], { relatedTarget: after });
    expect(button.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(button);
    fireEvent.blur(button, { relatedTarget: null }); // e.g. pressing on an option's label
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.mouseDown(after);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
