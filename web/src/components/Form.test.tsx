import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Segmented } from "./Form";

const OPTIONS = [
  { code: "a", label: "Alpha" },
  { code: "b", label: "Beta" },
  { code: "c", label: "Gamma" },
];

function Harness({ initial = "b" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <Segmented label="Mode" value={value} onChange={setValue} options={OPTIONS} />;
}

describe("Segmented", () => {
  afterEach(cleanup);

  const radios = () => screen.getAllByRole("radio");
  const state = () => radios().map((r) => `${r.getAttribute("aria-checked")}:${r.tabIndex}`);

  it("is a named radio group with a single Tab stop on the checked option", () => {
    render(<Harness />);
    expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy();
    expect(state()).toEqual(["false:-1", "true:0", "false:-1"]);
    cleanup();
    render(<Harness initial="none" />);
    expect(state()).toEqual(["false:0", "false:-1", "false:-1"]); // still reachable when nothing is checked
  });

  it("moves and selects with the arrow keys (wrapping), Home and End", () => {
    render(<Harness />);
    const press = (key: string) => fireEvent.keyDown(document.activeElement as HTMLElement, { key });
    const checked = () => screen.getByRole("radio", { checked: true });
    radios()[1].focus();
    for (const [key, name] of [
      ["ArrowRight", "Gamma"],
      ["ArrowDown", "Alpha"],
      ["ArrowLeft", "Gamma"],
      ["ArrowUp", "Beta"],
      ["Home", "Alpha"],
      ["End", "Gamma"],
    ]) {
      press(key);
      expect(checked().textContent, key).toBe(name);
      expect(document.activeElement, key).toBe(checked());
    }
    expect(state()).toEqual(["false:-1", "false:-1", "true:0"]);
  });
});
