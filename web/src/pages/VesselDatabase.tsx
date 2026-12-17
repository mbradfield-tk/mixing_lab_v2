import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError, unwrap, uploadFile } from "../api/client";
import { tableUrl, useTable, type Row } from "../api/tables";
import { AdminPanel, useIsAdmin } from "../components/Admin";
import { AddForm, DatabaseTable, type Field } from "../components/Database";
import { Switch } from "../components/Form";
import { Fader, InstrumentPanel, Knob } from "../components/Instrument";
import { Modal } from "../components/Modal";
import { MultiSelect } from "../components/MultiSelect";
import { NoticeBar, useNotice, type Notice } from "../components/Notice";
import { Card, ErrorNote, PageTitle } from "../components/ui";
import { VesselViewer, type VesselMedia } from "../components/VesselViewer";
import { VesselSchematic, type Drawing } from "../components/VesselSchematic";
import { formatG } from "../format";
import { useDebounced } from "../hooks";
import { sliderStep } from "./assessment/model";

type Run = ReturnType<typeof useNotice>["run"];

// CSV columns (plus the derived D/T and H/T) shown by default; the spec sheet orders them by SPEC_GROUPS.
const DEFAULT_COLUMNS = [
  "reactor_id", "owner", "location", "scale",
  "D_tank_m", "L_tan_tan_m", "H_bot_dish_m", "H/T", "bottom_dish", "baffles",
  "V_L_min", "V_L_max", "N_rpm_min", "N_rpm_max",
  "impeller_count", "impeller_type", "D_imp_m", "D/T", "Np", "imp1_clearance_m",
  "shell_material", "lining",
];

// Spec-sheet groups: columns (plus D/T and H/T) in display order. Columns not listed go under "Other".
const SPEC_GROUPS: [string, string[]][] = [
  ["Identity", ["reactor_id", "reactor_name", "owner", "location", "tag", "scale", "type", "manufacturer",
    "manufacturer_model", "search_name"]],
  ["Geometry", ["D_tank_m", "L_tan_tan_m", "H_bot_dish_m", "H_bottom_dish_m", "H/T", "H_max_m", "H_m", "bottom_dish",
    "top_dish", "baffles", "OD_m", "wall_thickness_mm", "knuckle_radius_m", "D_feed_pipe_m", "no_ports",
    "discharge_location"]],
  ["Operating range", ["V_L_min", "V_L_max", "V_L", "N_rpm_min", "N_rpm_max", "T_max_C", "P_max_atm",
    "motor_power_kW"]],
  ["Impellers", ["impeller_count", "impeller_type", "impeller_flow", "impeller_model", "D_imp_m", "D/T", "Np", "Nq",
    "imp1_clearance_m", "imp1_height_m", "Zwietering_S", "GMB_z"]],
  ["Impeller 2", ["impeller_type2", "impeller_flow2", "impeller_model2", "D_imp2_m", "Np2", "imp2_clearance_m",
    "imp2_height_m"]],
  ["Impeller 3", ["impeller_type3", "impeller_flow3", "impeller_model3", "D_imp3_m", "Np3", "imp3_clearance_m",
    "imp3_height_m"]],
  ["Construction", ["shell_material", "lining", "lining_material", "insulated"]],
  ["Utilities", ["heating_cooling", "heat_transfer_medium", "heat_exchanger", "gas_addition", "gas_feed_control",
    "aux_units", "cip"]],
  ["Instruments", ["instrumentation", "probes", "notes"]],
];

/** Default property names under the server's current column labels. */
export function defaultProps(labels: Map<string, string>): string[] {
  return DEFAULT_COLUMNS.map((c) => splitLabel(labels.get(c) ?? c)[0]);
}

/** Bottom-dish height (m), as ``core.records.bottom_dish_height``: measured, else H_max - L_tan_tan, else 0. */
function bottomDishHeight(row: Row): number {
  for (const key of ["H_bot_dish_m", "H_bottom_dish_m"]) {
    const h = num(row[key]);
    if (h > 0) return h;
  }
  const hMax = num(row.H_max_m);
  const ltt = num(row.L_tan_tan_m);
  return hMax > 0 && ltt > 0 && hMax > ltt ? hMax - ltt : 0;
}

/** Geometry ratios derived from the vessel row (not stored in the CSV). */
export function vesselRatios(row: Row): { prop: string; value: string; unit: string; note: string }[] {
  const t = num(row.D_tank_m);
  const ratio = (x: number) => (t > 0 && x > 0 ? formatG(x / t, 3) : null);
  const ltt = num(row.L_tan_tan_m);
  const out = [
    { prop: "D/T", value: ratio(num(row.D_imp_m)), note: "Impeller 1 diameter / tank diameter" },
    {
      prop: "H/T",
      value: ltt > 0 ? ratio(bottomDishHeight(row) + ltt) : null,
      note: "(Bottom dish height + tan-tan length) / tank internal diameter",
    },
  ];
  return out.filter((r): r is { prop: string; value: string; note: string } => r.value !== null).map((r) => ({ ...r, unit: "–" }));
}

const ADD_FIELDS: Field[] = [
  { key: "reactor_name", label: "Vessel name *", initial: "" },
  { key: "owner", label: "Owner", initial: "" },
  { key: "scale", label: "Scale", initial: "" },
  { key: "D_tank_m", label: "Tank diameter (m)", type: "number", initial: "" },
  { key: "D_imp_m", label: "Impeller diameter (m)", type: "number", initial: "" },
  { key: "Np", label: "Power number Np", type: "number", initial: "" },
  { key: "V_L_min", label: "Min volume (L)", type: "number", initial: "" },
  { key: "V_L_max", label: "Max volume (L)", type: "number", initial: "" },
  { key: "N_rpm_min", label: "Min speed (rpm)", type: "number", initial: "" },
  { key: "N_rpm_max", label: "Max speed (rpm)", type: "number", initial: "" },
];

export interface Vortex {
  rpm: number;
  regime: "full" | "partial" | "none" | "unknown";
  baffle_note: string;
  centre_mm: number;
  wall_mm: number;
  depth_mm: number;
  critical_radius_mm: number;
  Re: number;
  Fr: number;
  warnings: string[];
  low_re: boolean;
}

export interface Fill {
  total_L: number;
  level_mm: number | null;
  fill_pct: number | null;
  contact_area_m2: number | null;
  warnings: string[];
  level_warning_kind: "red" | "yellow" | null;
  other_level_warning: string;
  vortex?: Vortex | null;
}

/** Agitation slider span: the vessel's rated speed range, else 0-1000 rpm. */
export function rpmSliderRange(row: Row): [number, number] {
  const lo = num(row.N_rpm_min);
  const hi = num(row.N_rpm_max);
  const max = hi > 0 ? hi : 1000;
  const min = lo > 0 && lo < max ? lo : 0;
  return [min, max];
}

/** Default agitation: middle of the rated range. */
export function defaultRpm(row: Row): number {
  const [lo, hi] = rpmSliderRange(row);
  return Math.round((lo + hi) / 2);
}

/** "Name [unit]" -> [name, unit] (core.tables.split_label). */
export function splitLabel(label: string): [string, string] {
  const m = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(label);
  return m ? [m[1].trim(), m[2].trim()] : [label, ""];
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? Number.NaN : Number(v));
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const fixed = (v: number, d: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export const NO_GROUP = "Unspecified";

/** A vessel's "Owner - Location" heading: whichever part exists when the other is blank. */
export function groupLabel(row: Row): string {
  return [text(row.owner), text(row.location)].filter(Boolean).join(" - ") || NO_GROUP;
}

/** Named vessels grouped by owner and location (A-Z, vessels with neither last), each group sorted by name. */
export function groupVessels(records: Row[]): { group: string; vessels: Row[] }[] {
  const groups = new Map<string, Row[]>();
  for (const row of records) {
    if (!text(row.reactor_name)) continue;
    const group = groupLabel(row);
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }
  return [...groups]
    .map(([group, vessels]) => ({
      group,
      vessels: vessels.sort((a, b) => byText(text(a.reactor_name), text(b.reactor_name))),
    }))
    .sort((a, b) => Number(a.group === NO_GROUP) - Number(b.group === NO_GROUP) || byText(a.group, b.group));
}

export interface SpecItem {
  key: string;
  prop: string;
  value: string;
  unit: string;
  note: string;
}

/**
 * The spec sheet: a vessel's non-blank properties (and the derived ratios) in SPEC_GROUPS order, limited to
 * the picked property names (none picked = all). Empty groups are dropped.
 */
export function specGroups(
  row: Row,
  labels: Map<string, string>,
  props: string[],
): { group: string; items: SpecItem[] }[] {
  const items = new Map<string, SpecItem>();
  for (const [col, v] of Object.entries(row)) {
    if (!text(v)) continue;
    const [prop, unit] = splitLabel(labels.get(col) ?? col);
    items.set(col, { key: col, prop, value: String(v), unit, note: "" });
  }
  for (const r of vesselRatios(row)) items.set(r.prop, { key: r.prop, prop: r.prop, value: r.value, unit: "", note: r.note });
  const shown = (i: SpecItem) => props.length === 0 || props.includes(i.prop);
  const take = (col: string) => {
    const item = items.get(col);
    items.delete(col);
    return item && shown(item) ? [item] : [];
  };
  const groups = SPEC_GROUPS.map(([group, cols]) => ({ group, items: cols.flatMap(take) }));
  groups.push({ group: "Other", items: [...items.values()].filter(shown) });
  return groups.filter((g) => g.items.length > 0);
}

/** Max volume, falling back to the working volume V_L when blank (as core.records.reactor_row). */
export function maxVolume(row: Row): number {
  const max = num(row.V_L_max);
  return max > 0 ? max : num(row.V_L);
}

/** Headline facts on a vessel card; "–" where the database has no value. */
export function cardFacts(row: Row): { label: string; value: string }[] {
  const vMax = maxVolume(row);
  const impellers = num(row.impeller_count);
  return [
    { label: "Max volume", value: vMax > 0 ? `${formatG(vMax, 6, true)} L` : "–" },
    { label: "Impellers", value: impellers > 0 ? String(Math.round(impellers)) : "–" },
    { label: "Scale", value: text(row.scale) || "–" },
  ];
}

const SCALE_ORDER = ["Lab", "Kilo", "Pilot", "Manufacturing"];

/** Headline facts on an owner-location tile: span of the vessels' max volumes and their scales, smallest first. */
export function groupFacts(vessels: Row[]): { label: string; value: string }[] {
  const volumes = vessels.map(maxVolume).filter((v) => v > 0);
  const litres = (v: number) => formatG(v, 6, true);
  const lo = Math.min(...volumes);
  const hi = Math.max(...volumes);
  const rank = (s: string) => (SCALE_ORDER.indexOf(s) + 1 || SCALE_ORDER.length + 1);
  const scales = [...new Set(vessels.map((r) => text(r.scale)).filter(Boolean))].sort(
    (a, b) => rank(a) - rank(b) || byText(a, b),
  );
  return [
    {
      label: "Max volume",
      value: volumes.length === 0 ? "–" : lo === hi ? `${litres(lo)} L` : `${litres(lo)} – ${litres(hi)} L`,
    },
    { label: "Scale", value: scales.join(", ") || "–" },
  ];
}

// Columns the Database Explorer search looks in.
const SEARCH_COLUMNS = ["reactor_name", "tag", "reactor_id", "owner", "location"];

/**
 * Named vessels whose name, tag, reactor ID, owner or location contain every word of the query
 * (any order, case-insensitive), sorted by name. A blank query matches nothing.
 */
export function searchVessels(records: Row[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return records
    .filter((row) => {
      if (!text(row.reactor_name)) return false;
      const hay = SEARCH_COLUMNS.map((c) => text(row[c]).toLowerCase()).join("\n");
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => byText(text(a.reactor_name), text(b.reactor_name)));
}

/** Mid working volume, else 70 % of brim-full (pages/vessel_database._default_fill_L). */
export function defaultFill(row: Row, totalL: number): number {
  const lo = num(row.V_L_min);
  const hi = maxVolume(row);
  const value = lo > 0 && hi > 0 ? (lo + hi) / 2 : totalL * 0.7;
  return Math.round(value * 100) / 100;
}

/** Fill slider span: the vessel's min-max volume (0 / brim-full when missing); null without a usable span. */
export function fillSliderRange(row: Row, totalL: number): [number, number] | null {
  const lo = num(row.V_L_min);
  const hi = maxVolume(row);
  const min = lo > 0 ? lo : 0;
  const max = hi > 0 ? hi : totalL;
  return max > min ? [min, max] : null;
}

/** One status line: volume band first, then the liquid-level / impeller warning. */
export function fillStatus(row: Row, fillL: number, res: Fill): string {
  const lo = num(row.V_L_min);
  const hi = maxVolume(row);
  if (lo > 0 && fillL < lo) return `🔴 Below Min Volume (${formatG(lo)} L)`;
  if (hi > 0 && fillL > hi) return `🔴 Above Max Volume (${formatG(hi)} L)`;
  if (res.level_warning_kind === "red") return "🔴 Liquid level is below the lowest impeller";
  if (res.level_warning_kind === "yellow") return "🟡 Liquid level is at the lowest impeller";
  return res.other_level_warning ? `🟡 ${res.other_level_warning}` : "";
}

function FillCaption({ res }: { res: Fill }) {
  return (
    <>
      {res.level_mm === null || res.fill_pct === null ? (
        <p>Brim-full working volume ≈ {fixed(res.total_L, 1)} L.</p>
      ) : (
        <p>
          Liquid surface at{" "}
          <strong>
            {res.level_mm >= 0 ? "+" : ""}
            {res.level_mm.toFixed(0)} mm
          </strong>{" "}
          relative to the bottom tangent line ({res.fill_pct.toFixed(0)}% of the {fixed(res.total_L, 1)} L
          brim-full volume).
          {res.contact_area_m2 !== null && (
            <>
              {" "}
              Wetted contact area ≈ <strong>{fixed(res.contact_area_m2, 3)} m²</strong>.
            </>
          )}
        </p>
      )}
      {res.warnings.length > 0 && (
        <p>
          ⚠️ <strong>Impeller–wall interference:</strong> {res.warnings.join(" ")}
        </p>
      )}
    </>
  );
}

function VortexCaption({ v }: { v: Vortex }) {
  const mm = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(0)} mm`;
  return (
    <div className="vortex-caption">
      {v.regime === "full" ? (
        <p>At {v.rpm.toFixed(0)} rpm: {v.baffle_note}</p>
      ) : (
        <p>
          At <strong>{v.rpm.toFixed(0)} rpm</strong> the predicted vortex is{" "}
          <strong>{v.depth_mm.toFixed(0)} mm</strong> deep: surface at {mm(v.centre_mm)} on the shaft and{" "}
          {mm(v.wall_mm)} at the wall (relative to the bottom tangent line; the dashed line is the level at rest).{" "}
          {v.baffle_note}
        </p>
      )}
      {v.warnings.map((w) => (
        <p key={w}>⚠️ {w}</p>
      ))}
      <p className="muted">
        Nagata combined (Rankine) vortex: solid-body rotation at the impeller speed inside the impeller radius (
        {v.critical_radius_mm.toFixed(0)} mm), free vortex outside, with the liquid volume conserved. Water properties,
        Re = {formatG(v.Re, 3)}, Fr = {formatG(v.Fr, 3)}. The core is assumed to rotate at the full impeller speed, so
        the depth is an upper-bound estimate (real liquid lags the impeller, typically giving a shallower vortex)
        {v.low_re ? "; below Re ≈ 10⁴ the flow is not fully turbulent and the estimate is less reliable" : ""}.
      </p>
    </div>
  );
}

const EXPLORER_ID = "vessel-explorer";

function VesselCard({
  row,
  media,
  mediaKnown,
  selected,
  showGroup = false,
  onSelect,
}: {
  row: Row;
  media?: VesselMedia;
  mediaKnown: boolean;
  selected: boolean;
  showGroup?: boolean;
  onSelect: (name: string) => void;
}) {
  const name = text(row.reactor_name);
  const pressedAt = useRef<[number, number] | null>(null);
  return (
    <article
      className={selected ? "vessel-card selected" : "vessel-card"}
      title="Show in Vessel Explorer"
      onPointerDown={(e) => {
        pressedAt.current = [e.clientX, e.clientY];
      }}
      onClick={(e) => {
        const at = pressedAt.current;
        pressedAt.current = null;
        // Dragging the 3D model to rotate it also ends in a click; keyboard clicks have detail 0.
        if (e.detail > 0 && at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 5) return;
        onSelect(name);
      }}
    >
      <div className="vessel-card-media">
        {media ? (
          <VesselViewer media={media} name={name} compact />
        ) : mediaKnown ? (
          <p className="muted placeholder">No image or 3D model</p>
        ) : null}
      </div>
      <h3>
        {/* The card's click handler selects; the button makes that reachable by keyboard. */}
        <button type="button" className="vessel-name" aria-current={selected ? "true" : undefined}>
          {name}
        </button>
      </h3>
      {showGroup && <p className="vessel-card-group">{groupLabel(row)}</p>}
      <dl>
        {cardFacts(row).map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

/** The Database Explorer's place in the URL: ``?group=`` is the open owner-location, ``?vessel=`` the explored vessel. */
function groupSearch(params: URLSearchParams, group: string): string {
  const next = new URLSearchParams(params);
  if (group) next.set("group", group);
  else next.delete("group");
  const query = next.toString();
  return query ? `?${query}` : "";
}

/**
 * Tiles in two levels: one per owner-location, each opening that group's vessels. A search replaces
 * either level with the matching vessels from the whole database.
 */
function DatabaseExplorer({
  records,
  vessel,
  onSelect,
}: {
  records: Row[];
  vessel: string;
  onSelect: (name: string) => void;
}) {
  const [params] = useSearchParams();
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupVessels(records), [records]);
  const open = groups.find((g) => g.group === params.get("group"));
  const searching = query.trim() !== "";
  const results = useMemo(() => searchVessels(records, query), [records, query]);
  // Under the vessels table key, so edits and imports refresh it with the records.
  const media = useQuery({
    queryKey: ["table", "vessels", "media"],
    queryFn: async () => unwrap(await api.GET("/api/v1/media/vessels")) as unknown as Record<string, VesselMedia>,
  });

  // Opening or leaving a group replaces the tiles: put keyboard focus on the new level's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const shownGroup = useRef(open?.group);
  useEffect(() => {
    if (shownGroup.current === open?.group) return;
    shownGroup.current = open?.group;
    heading.current?.focus({ preventScroll: true });
  }, [open?.group]);

  const cards = (vessels: Row[], showGroup: boolean) => (
    <div className="vessel-cards">
      {vessels.map((row) => {
        const name = text(row.reactor_name);
        return (
          <VesselCard
            key={name}
            row={row}
            media={media.data?.[name]}
            mediaKnown={!media.isPending}
            selected={name === vessel}
            showGroup={showGroup}
            onSelect={onSelect}
          />
        );
      })}
    </div>
  );
  const count = (n: number) => `${n} vessel${n === 1 ? "" : "s"}`;

  return (
    <Card title="Database Explorer">
      <label className="explorer-search">
        Search all vessels
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Owner, location, vessel name, tag or ID"
        />
      </label>
      {media.isError && <ErrorNote error={media.error} />}
      {searching ? (
        <>
          <h3 className="explorer-level" aria-live="polite">
            {results.length === 0 ? "No vessel matches" : `${count(results.length)} match`} “{query.trim()}”
          </h3>
          {results.length === 0 ? (
            <p className="muted">The search covers owner, location, vessel name, tag and reactor ID.</p>
          ) : (
            cards(results, true)
          )}
        </>
      ) : open ? (
        <>
          <nav className="explorer-crumbs" aria-label="Breadcrumb">
            <Link to={{ search: groupSearch(params, "") }}>← All owners and locations</Link>
          </nav>
          <h3 className="explorer-level" ref={heading} tabIndex={-1}>
            {open.group} <span className="group-count">({count(open.vessels.length)})</span>
          </h3>
          <p className="muted">Click a vessel to open it in the Vessel Explorer; drag a 3D model to rotate it.</p>
          {cards(open.vessels, false)}
        </>
      ) : (
        <>
          <h3 className="explorer-level" ref={heading} tabIndex={-1}>
            Owners and locations
          </h3>
          <p className="muted">Pick an owner and location to see its vessels.</p>
          <div className="site-tiles">
            {groups.map((g) => (
              <Link key={g.group} className="site-tile" to={{ search: groupSearch(params, g.group) }}>
                <h4>{g.group}</h4>
                <p className="site-tile-count">{count(g.vessels.length)}</p>
                <dl>
                  {groupFacts(g.vessels).map((f) => (
                    <div key={f.label}>
                      <dt>{f.label}</dt>
                      <dd>{f.value}</dd>
                    </div>
                  ))}
                </dl>
              </Link>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

function VesselExplorer({
  names,
  labels,
  vessel,
  onSelect,
  onClose,
}: {
  names: string[];
  labels: Map<string, string>;
  vessel: string;
  onSelect: (name: string) => void;
  onClose: () => void;
}) {
  const [picked, setProps] = useState<string[] | null>(null);
  const defaults = useMemo(() => defaultProps(labels), [labels]);
  const props = picked ?? defaults;
  const [fillText, setFillText] = useState("");
  const [showVortex, setShowVortex] = useState(false);
  const [rpmText, setRpmText] = useState("");
  const defaultedFor = useRef("");

  const row = useQuery({
    queryKey: ["table", "vessels", "row", vessel],
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/vessels/{name}", { params: { path: { name: vessel } } })) as Row,
    enabled: !!vessel,
  });
  const media = useQuery({
    queryKey: ["vessel-media", vessel],
    queryFn: async () => {
      const res = await api.GET("/api/v1/media/vessels/{name}", { params: { path: { name: vessel } } });
      if (res.response.status === 404) return null;
      return unwrap(res) as unknown as VesselMedia;
    },
    enabled: !!vessel,
  });
  const brim = useQuery({
    queryKey: ["vessel-fill", vessel, null],
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/media/vessels/{name}/fill", { params: { path: { name: vessel } } })) as unknown as Fill,
    enabled: !!vessel,
  });

  useEffect(() => {
    if (row.data && brim.data && defaultedFor.current !== vessel) {
      defaultedFor.current = vessel;
      setFillText(String(defaultFill(row.data, brim.data.total_L)));
      setRpmText(String(defaultRpm(row.data)));
    }
  }, [row.data, brim.data, vessel]);

  const total = brim.data?.total_L ?? 0;
  const maxFill = total > 0 ? Math.round(total * 100) / 100 : Infinity;
  const typed = Number(fillText);
  const fillL = fillText === "" || !Number.isFinite(typed) ? null : Math.min(Math.max(0, typed), maxFill);
  const debouncedFill = useDebounced(fillL, 300);
  const typedRpm = Number(rpmText);
  const rpm = showVortex && rpmText !== "" && Number.isFinite(typedRpm) && typedRpm > 0 ? typedRpm : null;
  const debouncedRpm = useDebounced(rpm, 300);
  const fill = useQuery({
    queryKey: ["vessel-fill", vessel, debouncedFill, debouncedRpm],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/media/vessels/{name}/fill", {
          params: { path: { name: vessel }, query: { fill_L: debouncedFill, rpm: debouncedRpm } },
        }),
      ) as unknown as Fill,
    enabled: !!vessel && debouncedFill !== null && defaultedFor.current === vessel,
  });
  const drawing = useQuery({
    queryKey: ["vessel-drawing", vessel, debouncedFill, debouncedRpm],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/media/vessels/{name}/drawing", {
          params: { path: { name: vessel }, query: { fill_L: debouncedFill, rpm: debouncedRpm } },
        }),
      ) as unknown as Drawing,
    enabled: !!vessel,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === vessel ? prev : undefined),
  });

  const allProps = useMemo(() => {
    const out: string[] = [];
    for (const label of labels.values()) {
      const [prop] = splitLabel(label);
      if (prop && !out.includes(prop)) out.push(prop);
    }
    return [...out, "D/T", "H/T"];
  }, [labels]);

  const groups = row.data ? specGroups(row.data, labels, props) : [];
  const hasDerived = groups.some((g) => g.items.some((d) => d.note));

  const status = row.data && fill.data && fillL !== null ? fillStatus(row.data, fillL, fill.data) : "";
  const fillRange = row.data ? fillSliderRange(row.data, total) : null;
  const rpmRange = row.data ? rpmSliderRange(row.data) : null;

  return (
    <Card title="Vessel Explorer" id={EXPLORER_ID}>
      <div className="explore-bar">
        <label>
          Select vessel
          <select value={vessel} onChange={(e) => onSelect(e.target.value)}>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <MultiSelect label="Properties to show" options={allProps} value={props} onChange={setProps} />
        <button type="button" className="explore-close" onClick={onClose}>
          Close
        </button>
      </div>
      {row.isError && <ErrorNote error={row.error} />}
      <div className="explore-top">
        <figure className="viewer-panel">
          {media.data ? (
            <VesselViewer media={media.data} name={vessel} />
          ) : media.isSuccess ? (
            <p className="muted placeholder">No image or 3D model available for this vessel.</p>
          ) : null}
        </figure>
        <section className="spec-panel" aria-label={`Properties of ${vessel}`}>
          <header>
            <h3>{vessel}</h3>
          </header>
          {groups.map((g) => (
            <section key={g.group} className="spec-group">
              <h4>{g.group}</h4>
              <dl>
                {g.items.map((d) => (
                  <div
                    key={d.key}
                    className={[d.note && "derived", d.value.length > 40 && "wide"].filter(Boolean).join(" ") || undefined}
                    title={d.note || undefined}
                  >
                    <dt>{d.prop}</dt>
                    <dd>
                      {d.value}
                      {d.unit && <span className="spec-unit"> {d.unit}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          {hasDerived && (
            <p className="muted spec-note">
              Calculated: D/T = impeller 1 diameter / tank diameter; H/T = (bottom dish height + tan-tan length) / tank
              diameter — the aspect ratio of the liquid-holding volume.
            </p>
          )}
        </section>
      </div>

      <h3>Cross-Section, Liquid Level &amp; Vortex</h3>
      <div className="grid-2 explore">
        <div className="media-box">
          {drawing.isError && <ErrorNote error={drawing.error} />}
          {drawing.data && (
            <VesselSchematic
              data={drawing.data}
              fillL={fillL}
              rpm={rpm}
              fillRange={fillRange}
              onFill={(v) => setFillText(String(v))}
              name={vessel}
            />
          )}
        </div>
        <div>
          <p>Set the fill with the fader or drag inside the drawing; hover for the volume at any height.</p>
          {fillRange ? (
            <InstrumentPanel>
              <Fader
                label="Liquid fill volume"
                value={fillText}
                onChange={setFillText}
                min={fillRange[0]}
                max={fillRange[1]}
                step={sliderStep(fillRange[1] - fillRange[0])}
                unit="L"
              />
              {showVortex && rpmRange && (
                <Knob
                  label="Agitation rate"
                  value={rpmText}
                  onChange={setRpmText}
                  min={rpmRange[0]}
                  max={rpmRange[1]}
                  step={sliderStep(rpmRange[1] - rpmRange[0])}
                  unit="rpm"
                />
              )}
            </InstrumentPanel>
          ) : (
            <div className="form-row">
              <label>
                Liquid fill volume (L)
                <input
                  type="number"
                  step="any"
                  min="0"
                  max={total > 0 ? maxFill : undefined}
                  value={fillText}
                  onChange={(e) => setFillText(e.target.value)}
                  onBlur={() => fillL !== null && setFillText(String(fillL))}
                />
              </label>
            </div>
          )}
          <p className="fill-status">{status}</p>
          {fill.isError && <ErrorNote error={fill.error} />}
          {fill.data && <FillCaption res={fill.data} />}
          <Switch label="Show vortex at an agitation rate" checked={showVortex} onChange={setShowVortex} />
          {showVortex && !fillRange && rpmRange && (
            <InstrumentPanel>
              <Knob
                label="Agitation rate"
                value={rpmText}
                onChange={setRpmText}
                min={rpmRange[0]}
                max={rpmRange[1]}
                step={sliderStep(rpmRange[1] - rpmRange[0])}
                unit="rpm"
              />
            </InstrumentPanel>
          )}
          {showVortex && fill.data?.vortex && <VortexCaption v={fill.data.vortex} />}
        </div>
      </div>
    </Card>
  );
}

interface ImportChange {
  id: number;
  desc: string;
}

interface ImportResult {
  applied: number;
  skipped: number;
  new_reactor_ids: number;
  count: number;
}

/** Admin tool: merge an uploaded CSV, reviewing each change (approve / skip / accept all / cancel). */
function VesselImport({ run, notify }: { run: Run; notify: (n: Notice) => void }) {
  const isAdmin = useIsAdmin();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<{ file: File; changes: ImportChange[]; index: number; accepted: number[] } | null>(null);
  const [busy, setBusy] = useState(false);

  async function preview(file: File | undefined) {
    if (input.current) input.current.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const changes = await run(
        uploadFile<ImportChange[]>(`${tableUrl("vessels")}/import/preview`, file, "POST"),
        (c) => (c.length ? `${c.length} change(s) to review.` : "No differences found — database is already up to date."),
      );
      if (changes.length) setReview({ file, changes, index: 0, accepted: [] });
    } catch {
      // reported by run()
    } finally {
      setBusy(false);
    }
  }

  async function finish(file: File, accepted: number[]) {
    setBusy(true);
    try {
      await run(
        uploadFile<ImportResult>(`${tableUrl("vessels")}/import/apply`, file, "POST", {
          accept: JSON.stringify(accepted),
        }),
        (r) =>
          `Import complete — ${r.applied} change(s) applied, ${r.skipped} skipped.` +
          (r.new_reactor_ids ? ` Assigned ${r.new_reactor_ids} new reactor ID(s).` : ""),
      );
      setReview(null);
      await qc.invalidateQueries({ queryKey: ["table", "vessels"] });
      for (const key of ["vessel-drawing", "vessel-fill", "vessel-media"]) void qc.invalidateQueries({ queryKey: [key] });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 422)) setReview(null);
    } finally {
      setBusy(false);
    }
  }

  function step(approve: boolean) {
    if (!review) return;
    const accepted = approve ? [...review.accepted, review.changes[review.index].id] : review.accepted;
    if (review.index + 1 >= review.changes.length) void finish(review.file, accepted);
    else setReview({ ...review, index: review.index + 1, accepted });
  }

  function acceptAll() {
    if (!review) return;
    const rest = review.changes.slice(review.index).map((c) => c.id);
    void finish(review.file, [...review.accepted, ...rest]);
  }

  function cancel() {
    if (busy) return;
    setReview(null);
    notify({ kind: "info", text: "Import cancelled — no changes applied." });
  }

  // The file input that opened the review is disabled while it is open or a request runs, so the
  // dialog cannot hand focus back itself: return it once the input is usable again.
  const reviewed = useRef(false);
  useEffect(() => {
    if (review) reviewed.current = true;
    else if (reviewed.current && !busy) {
      reviewed.current = false;
      if (!document.activeElement || document.activeElement === document.body) input.current?.focus();
    }
  }, [review, busy]);

  return (
    <>
      <h3>Import vessels (CSV)</h3>
      <p>
        Importing <strong>merges</strong> an uploaded CSV into the current database: matching vessels
        (by ID, then name) are updated and new vessels are added. Review each change individually, or
        use <strong>Accept all remaining</strong> to apply everything at once. Missing reactor IDs and
        search names are filled in automatically.
      </p>
      <div className="form-row">
        <label>
          Import CSV (merge &amp; review changes)
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            disabled={!isAdmin || busy || !!review}
            onChange={(e) => void preview(e.target.files?.[0])}
          />
        </label>
      </div>

      {review && (
        <Modal labelledBy="import-title" onClose={cancel}>
          <h2 id="import-title">Review Import Changes</h2>
          <p className="muted" aria-live="polite">
            Change {review.index + 1} of {review.changes.length}
          </p>
          <div className="change-desc">
            <ReactMarkdown>{review.changes[review.index].desc}</ReactMarkdown>
          </div>
          <div className="modal-actions">
            <button type="button" className="primary" disabled={busy} onClick={() => step(true)}>
              ✅ Approve
            </button>
            <button type="button" disabled={busy} onClick={() => step(false)}>
              ⏭️ Skip
            </button>
            <button type="button" disabled={busy} onClick={acceptAll}>
              ⏩ Accept all remaining
            </button>
            <button type="button" disabled={busy} onClick={cancel}>
              ✖️ Cancel import
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function VesselDatabase() {
  const { notice, setNotice, run } = useNotice();
  const { list, columns } = useTable("vessels");
  const records = useMemo(() => list.data?.records ?? [], [list.data]);
  const names = useMemo(
    () => [...new Set(records.map((r) => String(r.reactor_name ?? "")).filter(Boolean))].sort(),
    [records],
  );
  const labels = useMemo(() => new Map((columns.data ?? []).map((c) => [c.column, c.label])), [columns.data]);
  // The explored vessel lives in the URL (?vessel=): none until a vessel is picked, so the Vessel Explorer stays hidden.
  const [params, setParams] = useSearchParams();
  const vessel = names.includes(params.get("vessel") ?? "") ? (params.get("vessel") as string) : "";
  const select = (name: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (name) next.set("vessel", name);
        else next.delete("vessel");
        return next;
      },
      { replace: true },
    );
  // A click on a card may be what mounts the Vessel Explorer (the URL updates in a later render): scroll
  // to it once that vessel is on the page.
  const scrollPending = useRef(false);
  const scrollToExplorer = () =>
    document.getElementById(EXPLORER_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const openInExplorer = (name: string) => {
    if (name === vessel) return scrollToExplorer();
    scrollPending.current = true;
    select(name);
  };
  useEffect(() => {
    if (!vessel || !scrollPending.current) return;
    scrollPending.current = false;
    scrollToExplorer();
  }, [vessel]);

  return (
    <>
      <PageTitle pageKey="Vessel_Database">Vessel Database</PageTitle>
      <p>{list.data ? `${list.data.count} vessels in database.` : "…"}</p>
      {list.isError && <ErrorNote error={list.error} />}

      <DatabaseExplorer records={records} vessel={vessel} onSelect={openInExplorer} />

      {vessel && (
        <VesselExplorer names={names} labels={labels} vessel={vessel} onSelect={select} onClose={() => select("")} />
      )}

      <Card title="Database">
        <p>
          Editing is enabled only when unlocked in the <strong>Admin</strong> panel at the bottom of the
          page. Choose a single column and a comparison to filter numerically — for example, set{" "}
          <strong>Column</strong> to Max Volume, <strong>Match</strong> to &gt; and search for 100.
        </p>
        <details>
          <summary>Vessel database</summary>
          <DatabaseTable table="vessels" nameKey="reactor_name" run={run} searchLabel="Search vessels" />
        </details>
        <p>
          <a className="button" href={`${tableUrl("vessels")}/export`} download>
            Download vessel database (CSV)
          </a>
        </p>
      </Card>

      <AdminPanel locked="🔒 Locked. Unlock with admin credentials to edit the table, add vessels or import a CSV.">
        <h3>Add vessel</h3>
        <p className="muted">
          Enter the core geometry here; every other column can then be filled in by editing the table.
          A reactor ID and search name are assigned automatically.
        </p>
        <AddForm table="vessels" fields={ADD_FIELDS} nameKey="reactor_name" noun="vessel" run={run} submitLabel="Add vessel" />
        <VesselImport run={run} notify={setNotice} />
      </AdminPanel>
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
    </>
  );
}
