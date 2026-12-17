import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { MENU, childPages } from "../nav";
import { HOME_SECTIONS, PageTile } from "./Home";
import { MATERIAL_PAGES } from "./Materials";

describe("Home page tiles", () => {
  afterEach(cleanup);

  it("has exactly one tile for every page in the menu", () => {
    const tiles = HOME_SECTIONS.flatMap((s) => s.pages.map((p) => p.key)).sort();
    expect(tiles).toEqual(MENU.map((n) => n.key).filter((k) => k !== "Home").sort());
  });

  it("tiles every material database on the Materials page", () => {
    expect(MATERIAL_PAGES.map((p) => p.key).sort()).toEqual(childPages("Materials").map((n) => n.key).sort());
  });

  it("makes the whole tile a link to its page, named by the page and described by its text", () => {
    render(
      <MemoryRouter>
        <PageTile pageKey="Vessel_Assessment">Full single-vessel analysis.</PageTile>
      </MemoryRouter>,
    );
    const tile = screen.getByRole("link", { name: "Vessel Assessment" });
    expect(tile.getAttribute("href")).toBe("/vessel-assessment");
    expect(tile.contains(screen.getByText("Full single-vessel analysis."))).toBe(true);
    expect(document.getElementById(tile.getAttribute("aria-describedby")!)?.textContent).toBe("Full single-vessel analysis.");
  });
});
