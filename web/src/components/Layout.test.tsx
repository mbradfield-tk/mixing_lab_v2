import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./Layout";

function renderApp() {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<button type="button">Page content</button>} />
          <Route path="/vessels" element={<h1>Vessels page</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  const button = screen.getByRole("button", { name: "Navigation menu" });
  const nav = screen.getByRole("navigation", { name: "Main" });
  return { button, nav, expanded: () => button.getAttribute("aria-expanded"), drawer: () => nav.className };
}

describe("Layout navigation drawer (narrow screens)", () => {
  afterEach(cleanup);

  it("opens from the menu button, which names and controls the navigation", () => {
    const { button, nav, expanded, drawer } = renderApp();
    expect(button.getAttribute("aria-controls")).toBe(nav.id);
    expect(expanded()).toBe("false");
    expect(drawer()).toBe("sidebar");
    fireEvent.click(button);
    expect(expanded()).toBe("true");
    expect(drawer()).toBe("sidebar open");
    expect(nav.contains(screen.getByRole("button", { name: /mode$/ }))).toBe(true); // theme toggle
    fireEvent.click(button);
    expect(expanded()).toBe("false");
  });

  it("closes on Escape (back to the button), on navigation and when focus leaves it", () => {
    const { button, nav, expanded } = renderApp();
    fireEvent.click(button);
    screen.getByRole("link", { name: "Vessels" }).focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(expanded()).toBe("false");
    expect(document.activeElement).toBe(button);

    fireEvent.click(button);
    fireEvent.blur(screen.getByRole("button", { name: /mode$/ }), { relatedTarget: screen.getByText("Page content") });
    expect(expanded()).toBe("false");

    fireEvent.click(button);
    fireEvent.blur(nav.querySelector("a") as HTMLElement, { relatedTarget: button }); // Shift+Tab to the button
    expect(expanded()).toBe("true");
    fireEvent.click(screen.getByRole("link", { name: "Vessels" }));
    expect(screen.getByText("Vessels page")).toBeTruthy();
    expect(expanded()).toBe("false");
  });
});
