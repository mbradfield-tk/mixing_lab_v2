/** Sidebar entries, in menu order. */
export interface NavItem {
  key: string;
  label: string;
  /** Shorter sidebar name; defaults to ``label`` (used in page links). */
  menu?: string;
  path: string;
  /** Hub page that tiles this page; such pages are left out of the sidebar and the Home tiles. */
  parent?: string;
}

export const NAV: NavItem[] = [
  { key: "Home", label: "Home", path: "/" },
  { key: "Vessel_Database", label: "Vessels", path: "/vessels" },
  { key: "Materials", label: "Materials", path: "/materials" },
  { key: "Fluid_Database", label: "Fluids", path: "/materials/fluids", parent: "Materials" },
  { key: "Particle_Database", label: "Particles", path: "/materials/particles", parent: "Materials" },
  { key: "Reaction_Database", label: "Reactions", path: "/reactions" },
  { key: "Bourne_Protocol", label: "Bourne Protocol", menu: "Bourne", path: "/bourne-protocol" },
  { key: "Mixing_Sensitivity", label: "Reaction Sensitivity Protocol", menu: "Reaction Sensitivity", path: "/reaction-sensitivity" },
  { key: "Mixing_Sensitivity_Analysis", label: "Mixing Sensitivity Analysis", menu: "Sensitivity Analysis", path: "/mixing-sensitivity-analysis" },
  { key: "Crystallization_Sensitivity", label: "Crystallization Sensitivity Protocol", menu: "Crystallization Sensitivity", path: "/crystallization-sensitivity" },
  { key: "Vessel_Assessment", label: "Vessel Assessment", path: "/vessel-assessment" },
  { key: "Vessel_Comparison", label: "Vessel Comparison", path: "/vessel-comparison" },
  { key: "Heat_Transfer", label: "Heat Transfer Tool", path: "/heat-transfer" },
  { key: "Recorded_Results", label: "Recorded Results", path: "/recorded-results" },
  { key: "Unit_Converter", label: "Unit Converter", path: "/unit-converter" },
  { key: "Equations_Reference", label: "Equations Reference", path: "/equations-reference" },
];

/** Pages listed in the sidebar and tiled on Home. */
export const MENU = NAV.filter((n) => !n.parent);

/** Pages tiled on the hub page ``parent``. */
export const childPages = (parent: string): NavItem[] => NAV.filter((n) => n.parent === parent);

export const navItem = (key: string): NavItem => {
  const item = NAV.find((n) => n.key === key);
  if (!item) throw new Error(`Unknown page ${key}`);
  return item;
};

export const menuIcon = (key: string, px = 96): string => `/api/v1/media/icons/${key}?px=${px}`;

export const logoUrl = (px = 96): string => menuIcon("logo", px);

