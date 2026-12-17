import { Card, PageTitle } from "../components/ui";
import { PageTile } from "./Home";

/** The material databases, each with the short description shown on its tile. */
export const MATERIAL_PAGES: { key: string; text: string }[] = [
  {
    key: "Fluid_Database",
    text: "Solvent physical properties with temperature correlations, custom fluids, liquid blends and a solvent-miscibility screening tool.",
  },
  { key: "Particle_Database", text: "Particle size and density data for solid-suspension calculations." },
];

export function Materials() {
  return (
    <>
      <PageTitle pageKey="Materials">Materials</PageTitle>
      <p>Physical-property databases for the liquids and solids used by the assessment tools. Open a database from its tile.</p>
      <Card title="Databases">
        <div className="page-tiles">
          {MATERIAL_PAGES.map((page) => (
            <PageTile key={page.key} pageKey={page.key}>
              {page.text}
            </PageTile>
          ))}
        </div>
      </Card>
    </>
  );
}
