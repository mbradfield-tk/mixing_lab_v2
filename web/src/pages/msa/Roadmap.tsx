import { useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import type { MsaResult } from "./model";

export interface RoadNode {
  id: string;
  label: string;
  subs: { id: string; label: string }[];
}

/** The panels (``Panel``) and their sub-sections (``Section``) on the page, in document order. */
export function scanSections(root: ParentNode): RoadNode[] {
  return [...root.querySelectorAll<HTMLElement>("[data-road-top]")].map((top) => ({
    id: top.id,
    label: top.dataset.roadTop ?? "",
    subs: [...top.querySelectorAll<HTMLElement>("[data-road-sub]")].map((sub) => ({
      id: sub.id,
      label: sub.dataset.roadSub ?? "",
    })),
  }));
}

/**
 * The section being read: the last one (in document order) whose top is at or above the reading
 * line, else the first one while the page is still above them all.
 */
export function currentSection(marks: { id: string; top: number }[], line: number): string | null {
  let current = marks[0]?.id ?? null;
  for (const mark of marks) if (mark.top <= line) current = mark.id;
  return current;
}

// Distance of the reading line from the top of the window (px): below the sticky bars of narrow screens.
const READING_LINE = 170;

/**
 * Height of the reading line in the window. Over the last stretch of the page it slides from
 * ``base`` to the bottom of the window, so the final sections (which cannot scroll up to ``base``)
 * still become current one after the other.
 */
export function readingLine(scrollTop: number, maxScroll: number, viewport: number, base = READING_LINE): number {
  const span = Math.max(0, viewport - base);
  const start = Math.max(0, maxScroll - span);
  if (maxScroll <= 0 || scrollTop <= start) return base;
  return base + span * Math.min(1, (scrollTop - start) / (maxScroll - start));
}
// A road-map click scrolls smoothly: the position is not re-read while that scroll runs.
const SETTLE_MS = 1000;

/** Open every collapsed block around (and of) a panel or sub-section. */
export function reveal(el: HTMLElement) {
  for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
  const own = el.firstElementChild;
  if (own instanceof HTMLDetailsElement) own.open = true;
}

const stageOf = (id: string) => /^msa-stage-(\d+)$/.exec(id)?.[1];

/**
 * Road map of the workflow: every panel with its gate status and, for the one being read, its
 * sub-sections. Shows where the reader is and jumps to a section, opening it if it is collapsed.
 * A side panel on wide screens; a drop-down under a sticky bar on narrow ones.
 */
export function Roadmap({
  content,
  stages,
}: {
  content: RefObject<HTMLElement | null>;
  stages?: MsaResult["summary"]["stages"];
}) {
  const [nodes, setNodes] = useState<RoadNode[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [listed, setListed] = useState<Record<string, boolean>>({}); // sub-lists opened or closed by hand
  const [menu, setMenu] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const settleUntil = useRef(0);
  const pinned = useRef(false); // a clicked section stays current until the reader scrolls

  // Sub-sections come and go with the answers: re-read the page after every render.
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const next = scanSections(root);
    setNodes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  });

  const locate = useCallback(() => {
    const root = content.current;
    if (!root) return;
    const marks = [...root.querySelectorAll<HTMLElement>("[data-road-top], [data-road-sub]")]
      .filter((el) => el.getClientRects().length > 0) // not inside a collapsed block
      .map((el) => ({ id: el.id, top: el.getBoundingClientRect().top }));
    const page = document.scrollingElement;
    const line = page
      ? readingLine(page.scrollTop, page.scrollHeight - page.clientHeight, page.clientHeight)
      : READING_LINE;
    setActive(currentSection(marks, line));
  }, [content]);

  useEffect(() => {
    const onScroll = () => {
      if (Date.now() < settleUntil.current) return;
      pinned.current = false;
      locate();
    };
    const onLayout = () => {
      if (!pinned.current) locate();
    };
    const root = content.current;
    // Capture: scroll events of any scroll container, and toggle events (which do not bubble).
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onLayout);
    root?.addEventListener("toggle", onLayout, true);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onLayout);
      root?.removeEventListener("toggle", onLayout, true);
    };
  }, [content, locate]);

  useEffect(() => {
    if (!pinned.current) locate();
  }, [nodes, locate]);

  function go(e: MouseEvent, id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    reveal(el);
    pinned.current = true;
    settleUntil.current = Date.now() + SETTLE_MS;
    setActive(id);
    setMenu(false);
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({ behavior: calm ? "auto" : "smooth", block: "start" });
    const block = el instanceof HTMLDetailsElement ? el : el.firstElementChild;
    (block?.firstElementChild as HTMLElement | null)?.focus?.({ preventScroll: true });
  }

  function setAll(open: boolean) {
    content.current
      ?.querySelectorAll<HTMLDetailsElement>("[data-road-top] > details, details[data-road-sub]")
      .forEach((d) => (d.open = open));
    pinned.current = false;
    locate();
  }

  const activeTop = nodes.find((n) => n.id === active || n.subs.some((s) => s.id === active));
  const activeSub = activeTop?.subs.find((s) => s.id === active);
  const here = [activeTop?.label, activeSub?.label].filter(Boolean).join(" · ");

  return (
    <nav
      className={menu ? "msa-road open" : "msa-road"}
      aria-label="Road map"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !menu) return;
        setMenu(false);
        toggle.current?.focus();
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="msa-road-toggle"
        aria-expanded={menu}
        aria-controls="msa-road-body"
        onClick={() => setMenu((m) => !m)}
      >
        <span className="msa-road-title">Road map</span>
        <span className="msa-road-here">{here}</span>
      </button>
      <div className="msa-road-body" id="msa-road-body">
        <p className="msa-road-title">Road map</p>
        <ol className="msa-road-list">
          {nodes.map((node) => {
            const n = stageOf(node.id);
            const stage = n === undefined ? undefined : stages?.find((st) => String(st.stage) === n);
            const current = node === activeTop;
            const open = node.subs.length > 0 && (listed[node.id] ?? current);
            return (
              <li key={node.id} className={[`tone-${stage?.tone ?? "info"}`, current && "current"].filter(Boolean).join(" ")}>
                <div className="msa-road-row">
                  <a
                    href={`#${node.id}`}
                    aria-current={active === node.id ? "location" : undefined}
                    onClick={(e) => go(e, node.id)}
                  >
                    <span className={n === undefined ? "msa-road-dot plain" : "msa-road-dot"}>
                      {n !== undefined && (
                        <>
                          <span className="visually-hidden">Stage </span>
                          {n}
                        </>
                      )}
                    </span>
                    <span className="msa-road-label">{node.label}</span>
                    {stage && <span className="msa-road-status">{stage.status}</span>}
                  </a>
                  {node.subs.length > 0 && (
                    <button
                      type="button"
                      className="msa-road-more"
                      aria-expanded={open}
                      aria-label={`Sections of ${node.label}`}
                      onClick={() => setListed((s) => ({ ...s, [node.id]: !open }))}
                    />
                  )}
                </div>
                {open && (
                  <ol className="msa-road-subs">
                    {node.subs.map((sub) => (
                      <li key={sub.id}>
                        <a
                          href={`#${sub.id}`}
                          aria-current={active === sub.id ? "location" : undefined}
                          onClick={(e) => go(e, sub.id)}
                        >
                          {sub.label}
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ol>
        <div className="msa-road-actions">
          <button type="button" onClick={() => setAll(true)}>
            Expand all
          </button>
          <button type="button" onClick={() => setAll(false)}>
            Collapse all
          </button>
        </div>
      </div>
    </nav>
  );
}
