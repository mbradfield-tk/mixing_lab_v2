import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Fader } from "./Instrument";

afterEach(cleanup);

function Volume() {
  const [v, setV] = useState("1");
  return <Fader label="Liquid volume" value={v} onChange={setV} min={0.5} max={2} step={0.1} unit="L" />;
}

describe("instrument readout", () => {
  it("says so when a typed value is limited to the range, and clears the note on the next change", () => {
    render(<Volume />);
    const readout = screen.getByRole("spinbutton", { name: "Liquid volume" });
    fireEvent.change(readout, { target: { value: "5" } });
    fireEvent.blur(readout);
    expect((readout as HTMLInputElement).value).toBe("2");
    expect(screen.getByRole("status").textContent).toBe("5 is outside 0.5–2 L: set to 2");

    fireEvent.change(readout, { target: { value: "1.5" } });
    fireEvent.blur(readout);
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.change(readout, { target: { value: "" } });
    fireEvent.blur(readout);
    expect(screen.getByRole("status").textContent).toMatch(/previous value was kept/);
    expect((readout as HTMLInputElement).value).toBe("1.5");
  });
});
