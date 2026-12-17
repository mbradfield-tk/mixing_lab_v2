import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api/client";
import { clearToken, setToken } from "../api/token";
import { VesselDatabase } from "./VesselDatabase";

const VESSELS = [
  { reactor_name: "Cambrex R-B01", tag: "R-B01", reactor_id: "RX-004", owner: "Cambrex", location: "High Point", V_L_max: 1932 },
  { reactor_name: "Cambrex R-101", tag: "R-101", reactor_id: "RX-020", owner: "Cambrex", location: "Milan", V_L_max: 800 },
  { reactor_name: "TMA EasyMax-102", tag: "", reactor_id: "RX-015", owner: "Takeda", location: "TMA", V_L_max: 0.1 },
];
const FILL = {
  total_L: 10, level_mm: null, fill_pct: null, contact_area_m2: null, warnings: [], level_warning_kind: null,
  other_level_warning: "",
};

const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } });
const missing = { error: { detail: "Not found" }, response: { ok: false, status: 404, statusText: "Not Found" } };

function respond(path: string, init?: { params?: { path?: { name?: string } } }) {
  const name = init?.params?.path?.name;
  switch (path) {
    case "/api/v1/vessels":
      return ok({ records: VESSELS, count: VESSELS.length, status: "" });
    case "/api/v1/vessels/columns":
      return ok([{ column: "reactor_name", label: "Vessel Name" }]);
    case "/api/v1/media/vessels":
      return ok({});
    case "/api/v1/vessels/{name}":
      return ok(VESSELS.find((v) => v.reactor_name === name));
    case "/api/v1/media/vessels/{name}/fill":
      return ok(FILL);
    default:
      return missing; // no media or drawing for these vessels
  }
}

function renderPage(url = "/vessels") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <VesselDatabase />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const heading = (name: string | RegExp) => screen.queryByRole("heading", { name });
const vesselNames = () => screen.queryAllByRole("button", { name: /^(Cambrex|TMA) / }).map((b) => b.textContent);

describe("Vessel Database page", () => {
  beforeEach(() => {
    vi.spyOn(api, "GET").mockImplementation((async (path: string, init?: object) => respond(path, init)) as never);
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    cleanup();
    clearToken();
    vi.restoreAllMocks();
  });

  it("starts with one tile per owner-location, which opens that group's vessels as a sub-page", async () => {
    renderPage();
    const tile = await screen.findByRole("link", { name: /Cambrex - Milan/ });
    expect(screen.getAllByRole("link", { name: / - / }).map((a) => a.querySelector("h4")?.textContent)).toEqual([
      "Cambrex - High Point", "Cambrex - Milan", "Takeda - TMA",
    ]);
    expect(vesselNames()).toEqual([]);

    fireEvent.click(tile);
    expect(heading(/^Cambrex - Milan \(1 vessel\)$/)).not.toBeNull();
    expect(vesselNames()).toEqual(["Cambrex R-101"]);
    expect(screen.queryByRole("link", { name: /Takeda - TMA/ })).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: /All owners and locations/ }));
    expect(screen.getByRole("link", { name: /Takeda - TMA/ })).toBeTruthy();
    expect(vesselNames()).toEqual([]);
  });

  it("searches every group and shows the matching vessels as tiles with their owner-location", async () => {
    renderPage("/vessels?group=Takeda%20-%20TMA");
    const search = await screen.findByRole("searchbox", { name: "Search all vessels" });
    await screen.findByRole("button", { name: "TMA EasyMax-102" });

    fireEvent.change(search, { target: { value: "cambrex r-" } });
    expect(heading("2 vessels match “cambrex r-”")).not.toBeNull();
    expect(vesselNames()).toEqual(["Cambrex R-101", "Cambrex R-B01"]);
    expect(screen.getByText("Cambrex - Milan")).toBeTruthy();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(heading("No vessel matches “zzz”")).not.toBeNull();

    fireEvent.change(search, { target: { value: "" } });
    expect(vesselNames()).toEqual(["TMA EasyMax-102"]); // back in the open group
  });

  it("shows the Vessel Explorer only for a picked vessel, and hides it again on Close", async () => {
    renderPage("/vessels?group=Cambrex%20-%20Milan");
    const card = await screen.findByRole("button", { name: "Cambrex R-101" });
    expect(heading("Vessel Explorer")).toBeNull();

    fireEvent.click(card);
    const explorer = (await screen.findByRole("heading", { name: "Vessel Explorer" })).closest("section")!;
    expect(within(explorer).getByRole("heading", { name: "Cambrex R-101" })).toBeTruthy();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cambrex R-101" }).getAttribute("aria-current")).toBe("true");

    fireEvent.click(within(explorer).getByRole("button", { name: "Close" }));
    expect(heading("Vessel Explorer")).toBeNull();
    expect(heading(/^Cambrex - Milan/)).not.toBeNull(); // still in the group
  });

  it("keeps the add and import tools inside the Admin section until it is unlocked", async () => {
    renderPage();
    await screen.findByRole("link", { name: /Cambrex - Milan/ });
    const admin = screen.getByRole("heading", { name: "Admin" }).closest("section")!;
    expect(within(admin).getByLabelText("Admin password")).toBeTruthy();
    expect(heading("Add vessel")).toBeNull();
    expect(screen.queryByLabelText(/Import CSV/)).toBeNull();

    setToken("token", 3600);
    expect(await within(admin).findByRole("heading", { name: "Add vessel" })).toBeTruthy();
    expect(within(admin).getByRole("button", { name: "Add vessel" })).toBeTruthy();
    expect((within(admin).getByLabelText(/Import CSV/) as HTMLInputElement).disabled).toBe(false);
  });
});
