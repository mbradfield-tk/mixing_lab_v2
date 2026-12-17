import { useEffect, useRef, useState, type FocusEvent } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { MENU, logoUrl, menuIcon } from "../nav";
import { ErrorBoundary } from "./ErrorBoundary";
import { setTheme, useTheme } from "../theme";

function ThemeToggle() {
  const dark = useTheme() === "dark";
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-pressed={dark}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      <span className="theme-icon" aria-hidden>{dark ? "☀️" : "🌙"}</span>
      <span>{dark ? "Light mode" : "Dark mode"}</span>
    </button>
  );
}

export function Layout() {
  const { pathname } = useLocation();
  // Narrow screens (styles.css): the sidebar is a drawer opened from the top bar's menu button.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // Tabbing past the end of the drawer would reach the page hidden behind it: close instead.
  function onNavBlur(e: FocusEvent<HTMLElement>) {
    const next = e.relatedTarget;
    if (menuOpen && next instanceof Node && next !== menuButton.current && !e.currentTarget.contains(next))
      setMenuOpen(false);
  }

  return (
    <div className="shell">
      <header className="topbar">
        <button
          ref={menuButton}
          type="button"
          className="menu-btn"
          aria-label="Navigation menu"
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
            <path d={menuOpen ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} />
          </svg>
        </button>
        <img src={logoUrl()} alt="" />
        <span>Mixing Lab</span>
      </header>
      {menuOpen && <div className="nav-backdrop" onClick={() => setMenuOpen(false)} />}
      <nav
        id="main-nav"
        className={menuOpen ? "sidebar open" : "sidebar"}
        aria-label="Main"
        onBlur={onNavBlur}
        onClick={(e) => {
          if ((e.target as Element).closest("a")) setMenuOpen(false); // also when the link is the current page
        }}
      >
        <NavLink to="/" end className="brand">
          <img src={logoUrl()} alt="" />
          <span>Mixing Lab</span>
        </NavLink>
        <ul>
          {MENU.map((item) => (
            <li key={item.key}>
              {/* Not ``end`` (except Home) so a hub stays highlighted on its sub-pages. */}
              <NavLink to={item.path} end={item.path === "/"} title={item.label}>
                <img src={item.key === "Home" ? logoUrl() : menuIcon(item.key)} alt="" />
                <span>{item.menu ?? item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <ThemeToggle />
      </nav>
      <main className="content">
        <img className="page-logo" src="/vimages/general/takeda.svg" alt="Takeda" />
        <ErrorBoundary resetKey={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  );
}
