import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, unwrap } from "../api/client";
import { Card } from "../components/ui";
import { logoUrl, menuIcon, navItem } from "../nav";

/** The pages of the app by group, each with the short description shown on its tile. */
export const HOME_SECTIONS: { title: string; pages: { key: string; text: string }[] }[] = [
  {
    title: "Databases",
    pages: [
      {
        key: "Vessel_Database",
        text: "Library of vessel geometries (tank, impeller, jacket, materials, operating ranges) used by all assessment tools.",
      },
      {
        key: "Materials",
        text: "Fluid (solvent) and solid-particle property databases, with solvent temperature correlations and a miscibility screen.",
      },
      { key: "Reaction_Database", text: "Reaction kinetics, schemes, heats of reaction and operating conditions." },
    ],
  },
  {
    title: "Assessment tools",
    pages: [
      {
        key: "Vessel_Assessment",
        text: "Full single-vessel analysis: hydrodynamics, Damköhler numbers, mass transfer, solid suspension, heat balance, operating envelope and 3D response surfaces, with PDF export.",
      },
      {
        key: "Vessel_Comparison",
        text: "Side-by-side envelopes for several vessels plus scale-up matching between scales.",
      },
      {
        key: "Bourne_Protocol",
        text: "Experimental screen for mixing sensitivity: impeller speed, feed rate and feed location tests.",
      },
      {
        key: "Mixing_Sensitivity",
        text: "Step-by-step decision tree combining kinetics, phases and heat effects into a mixing-sensitivity verdict.",
      },
      {
        key: "Mixing_Sensitivity_Analysis",
        text: "Staged workflow with a gate after each stage, from triage and screening experiments to scale-up criterion and confirmation: is the reaction mixing-sensitive, and can the chosen reactor run it?",
      },
      {
        key: "Crystallization_Sensitivity",
        text: "Mixing-sensitivity workflow for crystallization process development (work in progress).",
      },
    ],
  },
  {
    title: "Utilities",
    pages: [
      {
        key: "Heat_Transfer",
        text: "Batch heating / cooling temperature and duty profiles, and heat-transfer-coefficient estimation.",
      },
      {
        key: "Recorded_Results",
        text: "View, filter and export the case results saved from the analysis pages during this browser session.",
      },
      { key: "Unit_Converter", text: "Engineering unit conversions (pressure, viscosity, energy, agitation, and more)." },
      {
        key: "Equations_Reference",
        text: "Every correlation used in the app, with symbols, units and literature references.",
      },
    ],
  },
];

/** One page as a tile: the whole tile is the link, named by the page and described by its text. */
export function PageTile({ pageKey, children }: { pageKey: string; children: string }) {
  const item = navItem(pageKey);
  const id = `page-tile-${pageKey}`;
  return (
    <Link to={item.path} className="page-tile" aria-labelledby={id} aria-describedby={`${id}-text`}>
      <img className="page-tile-icon" src={menuIcon(pageKey)} alt="" />
      <h3 id={id}>{item.label}</h3>
      <p id={`${id}-text`}>{children}</p>
    </Link>
  );
}

export function Home() {
  const version = useQuery({
    queryKey: ["version"],
    queryFn: async () => unwrap(await api.GET("/api/v1/version")),
  });

  return (
    <>
      <div className="home-logo">
        <img src={logoUrl(360)} alt="Mixing Lab" />
      </div>
      <h1 className="centered">Welcome to Mixing Lab</h1>

      <Card title="About this app">
        <p>
          <strong>Mixing Lab</strong> helps you check whether a reaction is sensitive to mixing, assess and compare agitated
          vessels, plan scale-up, and export the results as PDF reports.
        </p>
        <p>Open a page from its tile below, or from the menu.</p>
      </Card>

      {HOME_SECTIONS.map((section) => (
        <Card key={section.title} title={section.title}>
          <div className="page-tiles">
            {section.pages.map((page) => (
              <PageTile key={page.key} pageKey={page.key}>
                {page.text}
              </PageTile>
            ))}
          </div>
        </Card>
      ))}

      <Card title="Version">
        <ul>
          <li>
            <strong>Version:</strong> {version.data?.version ?? "…"}
          </li>
          <li>
            <strong>Released:</strong> {version.data?.release_date ?? "…"}
          </li>
          <li>
            <strong>Framework:</strong> React + FastAPI (Python 3.12)
          </li>
        </ul>
        <p>For questions, feedback or new-feature requests, contact Michael Bradfield.</p>
      </Card>
    </>
  );
}
