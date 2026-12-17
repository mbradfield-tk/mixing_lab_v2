import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MsaResult } from "./model";
import { Panel, Section } from "./parts";
import { Roadmap, currentSection, readingLine } from "./Roadmap";

const STAGES = [
  { stage: 0, label: "Stage 0 · Triage", status: "Passed", code: "proceed", tone: "ok", detail: "" },
  { stage: 1, label: "Stage 1 · Chemistry", status: "Open", code: "pending", tone: "unknown", detail: "" },
] as MsaResult["summary"]["stages"];

function Page({ withRuns = true }: { withRuns?: boolean }) {
  const content = useRef<HTMLDivElement>(null);
  return (
    <>
      <Roadmap content={content} stages={STAGES} />
      <div ref={content}>
        <Panel id="msa-record" label="Assessment record" title="Assessment record">
          <p>Record</p>
        </Panel>
        <Panel id="msa-stage-0" label="Triage" title="Stage 0 – Triage">
          <Section id="msa-s0-step" title="Step and response">
            <p>Blocks A and B</p>
          </Section>
          <Section id="msa-s0-gate" title="Gate 0">
            <p>Gate</p>
          </Section>
        </Panel>
        <Panel id="msa-stage-1" label="Chemistry and kinetics" title="Stage 1 – Chemistry and kinetics">
          {withRuns && (
            <Section id="msa-s1-kinetics" title="Reaction time t_R">
              <p>t_R</p>
            </Section>
          )}
        </Panel>
      </div>
    </>
  );
}

const road = () => within(screen.getByRole("navigation", { name: "Road map" }));
const links = () => road().getAllByRole("link").map((a) => a.textContent);
const details = (id: string) => document.getElementById(id) as HTMLDetailsElement;

describe("road map helpers", () => {
  it("currentSection: the last section at or above the reading line, else the first", () => {
    const marks = [{ id: "a", top: -900 }, { id: "a1", top: -300 }, { id: "a2", top: 150 }, { id: "b", top: 700 }];
    expect(currentSection(marks, 170)).toBe("a2");
    expect(currentSection(marks, 100)).toBe("a1");
    expect(currentSection([{ id: "a", top: 400 }, { id: "b", top: 900 }], 170)).toBe("a");
    expect(currentSection([], 170)).toBeNull();
  });

  it("readingLine: slides to the bottom of the window over the last stretch of the page", () => {
    // 5000 px of scroll, 900 px window: fixed at 170 until 730 px before the end
    expect(readingLine(0, 5000, 900)).toBe(170);
    expect(readingLine(4270, 5000, 900)).toBe(170);
    expect(readingLine(4635, 5000, 900)).toBe(535);
    expect(readingLine(5000, 5000, 900)).toBe(900);
    // a page shorter than that stretch starts at the base, and one that cannot scroll stays there
    expect(readingLine(0, 300, 900)).toBe(170);
    expect(readingLine(300, 300, 900)).toBe(900);
    expect(readingLine(0, 0, 900)).toBe(170);
  });
});

describe("Roadmap", () => {
  afterEach(cleanup);

  it("lists the panels with their gate status, and a panel's sub-sections on request", () => {
    render(<Page />);
    // jsdom has no layout, so no panel is "being read": only the panels are listed
    expect(links()).toEqual(["Assessment record", "Stage 0TriagePassed", "Stage 1Chemistry and kineticsOpen"]);

    fireEvent.click(road().getByRole("button", { name: "Sections of Triage" }));
    expect(links()).toEqual([
      "Assessment record", "Stage 0TriagePassed", "Step and response", "Gate 0", "Stage 1Chemistry and kineticsOpen",
    ]);
    expect(road().getByRole("button", { name: "Sections of Triage" }).getAttribute("aria-expanded")).toBe("true");
    expect(road().queryByRole("button", { name: "Sections of Assessment record" })).toBeNull();
  });

  it("goes to a section, opening the collapsed panel and sub-section around it and marking it current", () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(<Page />);
    fireEvent.click(road().getByRole("button", { name: "Sections of Triage" }));
    const panel = document.getElementById("msa-stage-0")!.firstElementChild as HTMLDetailsElement;
    panel.open = false;
    details("msa-s0-gate").open = false;

    fireEvent.click(road().getByRole("link", { name: "Gate 0" }));
    expect(panel.open).toBe(true);
    expect(details("msa-s0-gate").open).toBe(true);
    expect(details("msa-s0-gate").scrollIntoView).toHaveBeenCalled();
    expect(road().getByRole("link", { name: "Gate 0" }).getAttribute("aria-current")).toBe("location");
    expect(road().getByRole("link", { name: "Assessment record" }).getAttribute("aria-current")).toBeNull();
    expect(document.activeElement).toBe(details("msa-s0-gate").querySelector("summary"));
  });

  it("follows the page as sub-sections appear and disappear, and collapses or expands everything", () => {
    const { rerender } = render(<Page withRuns={false} />);
    expect(road().queryByRole("button", { name: "Sections of Chemistry and kinetics" })).toBeNull();
    rerender(<Page />);
    fireEvent.click(road().getByRole("button", { name: "Sections of Chemistry and kinetics" }));
    expect(links()).toContain("Reaction time t_R");

    const all = () => [...document.querySelectorAll("details")].map((d) => d.open);
    fireEvent.click(road().getByRole("button", { name: "Collapse all" }));
    expect(all()).toEqual(Array(6).fill(false));
    fireEvent.click(road().getByRole("button", { name: "Expand all" }));
    expect(all()).toEqual(Array(6).fill(true));
  });
});
