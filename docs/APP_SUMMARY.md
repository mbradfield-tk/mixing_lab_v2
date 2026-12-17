# Mixing Lab — Application Summary

Mixing Lab is a process-engineering web app for checking whether a reaction is sensitive
to mixing, assessing and comparing agitated vessels, planning scale-up, and exporting the
results as PDF reports.

- **Front end:** React + TypeScript (Vite) in [`web/`](../web/src/), page per tool in
  [`web/src/pages/`](../web/src/pages/).
- **Back end:** FastAPI ([`api/main.py`](../api/main.py)) exposing `/api/v1/...` routes. The
  routers are thin wrappers over pure-Python services in [`core/`](../core/) and correlations in
  [`utils/calculations/`](../utils/calculations/).
- **Data:** CSV databases in [`data/`](../data/) (vessels, fluids, reactions, particles,
  recorded results). Reports (PDF/CSV) are built in [`reports/`](../reports/).

---

## 1. App functionality

### Databases

| Page | Purpose |
|---|---|
| **Vessels** | Library of vessel geometries (tank, impeller, baffles, jacket, materials, RPM/volume operating ranges) with 2D schematics / 3D models; add, import and export vessels. Used by every assessment tool. |
| **Fluids** | Solvent library with temperature/pressure-dependent properties (ρ, µ, Cp, k), custom fluids, and a **blend** tool that screens miscibility, phase split and liquid–liquid dispersion (Weber number, Sauter diameter, minimum dispersion speed). |
| **Reactions** | Reaction kinetics (order, k), heats of reaction, schemes and conditions. Feeds the Reaction Sensitivity Protocol and Vessel Assessment. |
| **Particles** | Particle size and density data for solids-suspension calculations. |

### Assessment tools

| Page | Purpose |
|---|---|
| **Bourne Protocol** | Experimental mixing-sensitivity screen: plans Tests 1–3 (impeller speed, feed rate, feed location), assesses measured KPI responses and runs the decision tree to identify the controlling mixing scale. See §2.2. |
| **Reaction Sensitivity Protocol** | Step-by-step decision tree combining the Bourne result, kinetics, phases, feed mode, competing reactions, heat effects and Damköhler numbers into a mixing-sensitivity verdict. See §2.3. |
| **Mixing Sensitivity Analysis** | Staged workflow of the Reaction Mixing Sensitivity Assessment protocol (v0.16): Stage 0 triage, Stage 1 chemistry and kinetics, Stage 2 screening experiments, Stage 3 time scales and Damköhler numbers, Stage 4 scale-up criterion, Stage 5 confirmation, with a gate after each stage and a PDF report. See §2.5. |
| **Crystallization Sensitivity Protocol** | Placeholder for an equivalent crystallization workflow (work in progress). |
| **Vessel Assessment** | Full single-vessel analysis at an operating point: hydrodynamics (Re, P/V, tip speed, blend time, micromixing time), Damköhler numbers, gas–liquid / solid–liquid mass-transfer capacity, solids suspension (N/N_js), dosing/filling dynamics, temperature profile, "solve for" N or V, operating envelope and 3D response surfaces. |
| **Vessel Comparison** | Side-by-side operating envelopes for several vessels, scale-up matching of a basis vessel's parameter (e.g. P/V, tip speed) on other vessels, fed-batch feed plan and heat-balance summary. |
| **Heat Transfer Tool** | Batch heat-up/cool-down and reaction-driven temperature profiles, heat-transfer resistance breakdown, U/UA sensitivity surfaces and correlation / heat-transfer-medium comparisons. |

### Utilities

| Page | Purpose |
|---|---|
| **Recorded Results** | View, filter, manage and bulk-export case results saved from the analysis pages. |
| **Unit Converter** | Engineering unit conversions (pressure, viscosity, energy, agitation, …). |
| **Equations Reference** | Every correlation used in the app with symbols, units and literature references (see also [EQUATIONS_REGISTRY.md](./EQUATIONS_REGISTRY.md)). |

Most analysis pages offer **PDF export** and **Save to Recorded Results**.

---

## 2. Mixing-sensitivity workflow

### 2.1 Overview

The workflow answers two questions: *does mixing affect this reaction?* and *if so, which
mixing scale controls it, and what scale-up rule follows?* It combines an experimental
screen with a theoretical screen:

```
 Bourne Protocol (lab experiments)            Reaction Sensitivity Protocol (theory + data)
 ─────────────────────────────────            ─────────────────────────────────────────────
 Plan Tests 1-3 for a lab vessel              Step 1  Bourne pre-screen  ◄── Sensitivity CSV
 Run experiments, enter KPI responses         Step 2  Kinetics (t_rxn)
 Decision tree → controlling scale            Step 3  Phases / solids suspension
 Export PDF + Sensitivity CSV  ─────────────► Step 4  Feed mode (batch / semi-batch)
                                              Step 5  Competing reactions
                                              Step 6  Heat-transfer screening
                                              Step 7  Mixing time vs reaction time (Da)
                                              Step 8  Findings, verdict, next steps
                                              Step 9  PDF report
                                                   │
                                                   ▼
                              Vessel Assessment / Vessel Comparison at the target scale
```

![Mixing sensitivity protocol](../images/general/mixing_sensitivity_protocol.png)

The rules are pure functions in [`core/sensitivity_rules.py`](../core/sensitivity_rules.py),
[`core/bourne_plan.py`](../core/bourne_plan.py) and
[`utils/bourne_kpi.py`](../utils/bourne_kpi.py), exposed through the `/sensitivity/*` and
`/bourne/*` routes in [`api/routers/calculations.py`](../api/routers/calculations.py).

### 2.2 Bourne Protocol (experimental screen)

**Setup.** Enter project metadata, pick a lab vessel and fluid, and set the working volume.
The page has a *Protocol* tab (guided, test-by-test) and an *Experimental plan* tab (all
three test plans at once).

**Test 1 — Impeller speed.** Varies the mean energy-dissipation rate ε̄ (P/m) **100×** at
fixed volume: 0.1×, 1× and 10× the centre point.
- Centre point: default **0.2 W/kg** (Sarafinas 2018), or a custom ε̄ or RPM.
- Speeds come from N = (ε̄·V / (N_p·D⁵))^⅓ and are clamped to the vessel's RPM limits; the
  table reports P/V, blend time, shear rate, tip speed, Re, kLa, micromixing time t_E and
  Kolmogorov length for each condition.
- Optional fed-batch speed steps hold each condition's ε̄ constant as the fill volume grows,
  with a speed-vs-volume chart.
- The **achieved** P/m span after clamping is computed; a "not sensitive" result over less
  than a 100× span is downgraded to **inconclusive**.

**Test 2 — Feed rate/time.** ε̄ held at centre; feed time varied 9× (slow = 3× longer,
centre, fast = 3× shorter). No change → micromixing controls; a change → mesomixing.

**Test 3 — Feed location.** ε̄ and feed rate held; feed point moved between surface,
mid-tank and impeller zone. Local dissipation ratios ε_loc/ε̄ default to the illustrative
0.1 / 1.0 / 3.0 and can be replaced by measured or CFD values. No change → macromixing; a
change → mesomixing.

**KPI assessment** (per test; KPIs carry over from Test 1 to Tests 2 and 3):
- Each KPI row needs low/centre/high responses; blanks are never treated as zero, and partly
  filled rows are flagged as incomplete.
- A KPI is *sensitive* when its maximum deviation from centre exceeds its threshold —
  **5 %** for yield, conversion, purity, selectivity; **10 %** for impurities and particle
  size — *and* exceeds 2× the noise (optional Std dev / Replicates). Near-zero centres use an
  absolute-difference basis.
- Test status (no majority vote): **sensitive** if any *critical* KPI (impurity,
  selectivity) or every KPI is sensitive; **not sensitive** if none is; otherwise
  **inconclusive**.

**Decision tree** (`bourne_outcome`):

| Test 1 | Test 2 | Test 3 | Conclusion | Scale-up rule |
|---|---|---|---|---|
| Not sensitive (≥100× span) | – | – | Mixing-insensitive | Geometric similarity |
| Sensitive | Not sensitive | – | Micromixing | Hold local ε at the feed point |
| Sensitive | Sensitive | Sensitive | Mesomixing | Match P/V, extend feed time, add feed points |
| Sensitive | Sensitive | Not sensitive | Macromixing | Keep blend times short |

Inconclusive intermediate results make the mechanism **tentative** ("replicate before fixing
the scale-up rule"); an inconclusive Test 3 leaves meso vs macro unresolved.

![Bourne protocol decision tree](../images/general/bourne_protocol_decision_tree.png)

**Outputs.** PDF report (system, tests, conclusion) and a **Sensitivity CSV** that carries
the outcome, mechanism, tests completed, KPI results and metadata into Step 1 of the
Reaction Sensitivity Protocol.

### 2.3 Reaction Sensitivity Protocol (decision tree)

Any input change marks the result stale ("Inputs changed, reassessment required") until the
assessment is updated.

| Step | Inputs | What it decides |
|---|---|---|
| **1. Bourne pre-screen** | Outcome (skipped / confirmed / insensitive / inconclusive), controlling scale, tests completed, or import of the Bourne CSV | Experimental evidence of sensitivity and, if resolved, the controlling mechanism. Skipped → "theory only". |
| **2. Reaction kinetics** | Kinetics availability (measured / proxy reaction / none), reaction, order, k, C₀, optional direct t_rxn, T, ΔH | Characteristic reaction time **t_rxn** = 1/k (1st order), 1/(k·C₀) (2nd), C₀/k (0th). The initial-rate time is used (conservative); t₉₀ is shown for planning only. Proxy kinetics make every timescale conclusion provisional. |
| **3. Phases** | Liquid / solid / gas; particle data when solids are present | Multiphase → interphase mass transfer may limit (check Da_GL / Da_SL). With solids and a Step 7 vessel, computes **N/N_js** (higher of Zwietering and GMB), with a 1.3× margin and slow-settling adjustments. |
| **4. Feed mode** | Batch vs semi-batch | Semi-batch requires a feed-zone assessment (not automatically "mesomixing-sensitive"). |
| **5. Competing reactions** | Yes / No / Not sure | Yes → likely selectivity sensitivity (feed zone in semi-batch; local intensity in batch). Not sure → potentially sensitive. |
| **6. Heat-transfer screening** | ρ·Cp, limiting-reagent C₀, ΔH override (measured/estimated); if no ΔH: calorimetry or estimate from a reference reaction | Adiabatic ΔT_ad = \|ΔH\|·C₀·1000/(ρ·Cp). Flags heat-transfer-limited when \|ΔH\| ≥ 50 kJ/mol, ΔT_ad ≥ 50 K, or the reaction class is known-hot (Grignard, nitration, …). Exothermic and endothermic cases are reported separately. |
| **7. Mixing vs reaction time** | Optional vessel, RPM and volume | **Da_micro = t_E / t_rxn** (t_E ≈ 17.3·√(ν/ε)) and **Da_macro = θ₉₅ / t_rxn** (θ₉₅ = 5.2·T^1.5·H^0.5 / (N_p^⅓·N·D²)). Bands: < 0.1 insensitive, 0.1–1 transitional, ≥ 1 mixing-limited. Without a vessel, t_rxn bands (< 0.1 s very fast, < 1 s fast, < 10 s moderate, else slow) give a preliminary screen only. |
| **8. Summary & recommendations** | — | Findings table, overall verdict and next steps (below). |
| **9. Export** | — | PDF report with inputs, findings, verdict and next steps. |

**Findings** are produced per area — Bourne pre-screen, kinetics basis, micromixing,
micro/mesomixing (selectivity), macromixing, mass transfer, solids suspension and heat
transfer — each with a traffic-light status (ok / caution / warning / critical / unknown).

**Verdict logic** (`verdict_message`): only mixing and mass-transport findings drive the
mixing verdict; heat transfer is reported alongside it as a separate thermal issue.

| Bourne result | Mixing findings | Verdict |
|---|---|---|
| Confirmed | Mechanism known | *Mixing sensitivity confirmed* — focus scale-up on that mechanism |
| Confirmed | Mechanism unresolved | *Confirmed* — theory-flagged mechanisms listed; complete remaining Bourne tests |
| Not sensitive | Any unknowns | *Incomplete assessment* |
| Not sensitive | Critical items | *Possible scale-dependent mixing sensitivity* — confirm at target scale |
| Not sensitive | None critical | *Low mixing sensitivity risk* |
| Not run / inconclusive | ≥ 2 critical | *High mixing sensitivity risk* |
| Not run / inconclusive | 1 critical | *Moderate mixing sensitivity risk* |
| Not run / inconclusive | Unknowns | *Incomplete assessment* |
| Not run / inconclusive | Only cautions | *Low-to-moderate risk* — Bourne pre-screen recommended |

A likely heat-transfer limitation is appended ("heat transfer also needs review"); unknown or
estimated ΔH and proxy kinetics are noted in the verdict text.

**Next steps** (`build_next_steps`) are generated from the same state, e.g. run or complete
the Bourne tests, apply the mechanism-specific scale-up rule, replace proxy kinetics, compute
or re-check Da_micro / Da_macro at the target scale, assess Da_GL / Da_SL, raise agitation to
≥ 1.3·N_js, run a heat balance, or measure ΔH by calorimetry (RC1 / µRC).

### 2.4 Scale-up follow-through

Conclusions from the protocol are confirmed at the target scale with **Vessel Assessment**
(Da numbers, mass transfer, suspension and heat balance at the planned operating point) and
**Vessel Comparison** (matching P/V, tip speed or other parameters between lab and plant
vessels). Blend time grows roughly as T^⅔ at constant P/V, so Da_macro must be re-checked at
each scale.

### 2.5 Mixing Sensitivity Analysis (staged protocol, v0.16)

A second, fuller workflow at `/app/mixing-sensitivity-analysis` implements
[`docs/Mixing_Sensitivity_Protocol_v0.16.docx`](Mixing_Sensitivity_Protocol_v0.16.docx). It
answers the same two questions as §2.1 (is the step mixing-sensitive, and can the chosen
reactor run it) but as six stages, each ending at a gate with an explicit checklist. The page
recalculates as it is filled in.

| Stage | What the user provides | What the page returns | Gate |
|---|---|---|---|
| **0 Triage** | Blocks A–M of the protocol: step identity, response to protect, phases, addition, closure questions (answer, confidence, rationale, evidence), equipment change, safe ranges | Mechanism tags with the answers that set them, information gaps with owners, Stage 1 requests and Stage 2 suggestions | Incomplete / Safety review / Potentially sensitive → Stage 1 / Low risk → standard scale-up (needs both approvals) |
| **1 Chemistry and kinetics** | Reaction network and pathway, sampling point, quench, LOQ, independent baseline runs, specification limit, kinetic information | Baseline mean and s, 3s, recommended meaningful change, t_R with bounds and confidence, the hypothesis to test | Response defined and detectable (≥ 3s); t_R known or bounded (or a scouting screen in parallel) |
| **2 Screening** | Lab vessel, centre point, physical limits, feed, ε_loc/ε̄, the response of each run, phase-specific runs | Run table (P/m, N, t_f, location, ε_loc/ε̄) held inside the safe ranges, classification per variable, candidate mechanism, critical feed time | Conclusive when every run is recorded, the feed-time plateau is located and the tagged phase-specific runs are done |
| **3 Time scales and Da** | Plant vessel (or provisional defaults), plant feed, local values from CFD, multiphase data | Da for every mechanism at every screening run and at the plant, comparison with the screening trends, correlation-versus-CFD decision, classification | Consistent (or the discrepancy explained); insensitive only with no response and all plant Da < 0.1 including the t_R uncertainty |
| **4 Scale-up criterion** | Worst-case plant condition, secondary checks, fit-gap option | The rows of the criteria table that apply, their evaluation at the set-point and worst case, derived set-points, the standard-rule matrix for the actual scale ratio | Criterion met with margin, or fit-gap option A / B / C chosen |
| **5 Confirmation** | Confirmation run, CPPs, NOR / PAR inputs, monitoring, open risks, technical review | Lab settings that reproduce the plant limiting ratio, acceptance check | A technical reviewer other than the assessor accepts the evidence |

Reuse: the lab and plant vessels come from the Vessel Database through the Bourne Protocol
system (`core.services.bourne_system`), the run settings use `core.bourne_plan`, and the
suspension, k_La and drop-size values use the existing correlations. New code:
[`core/msa_catalog.py`](../core/msa_catalog.py) (protocol text and pick lists),
[`core/msa_rules.py`](../core/msa_rules.py) (stage rules and gates, pure functions),
[`core/msa_services.py`](../core/msa_services.py) and [`reports/msa_pdf.py`](../reports/msa_pdf.py),
exposed as `GET /msa/options`, `POST /msa/assess` and `POST /reports/msa`.

Record keeping: the page has no server-side store. A version of the assessment is its exported
case file (JSON) and PDF report; "New version" raises the record version, links the previous
one and clears the approvals. The record holds the project, process version, assessor, record
version and date; the technical reviewer is named in Stage 5.

Navigation: a road-map panel beside the workflow lists the record, the six stages (with their
gate status) and the summary, marks the section being read and jumps to any section. Each stage
is grouped into sub-sections; panels and sub-sections can be collapsed.

Wording: the page text is deliberately short and carries no protocol section, table or figure
numbers; the protocol document remains the detailed reference.

---

## 3. Known limitations / open items

From [mixing_sensitivity_priority_items.md](../mixing_sensitivity_priority_items.md):

- Reaction-timescale model covers zero-, first-, second- and pseudo-order laws only; unequal
  reactants, parallel/consecutive pathways, catalysis and semi-batch concentration
  trajectories are not yet modelled.
- Correlation applicability checks are reported, but correlation-specific validity ranges
  and non-Newtonian rheology inputs are pending.
- Solids dissolution, gas–liquid / solid–liquid capacity-to-demand and liquid–liquid
  emulsion behaviour are screening-level only.
- Not yet implemented: crystallization/precipitation sensitivity, local pH/stoichiometry,
  detailed feed-system geometry, CFD-derived feed zones, and a confidence rating per
  conclusion.
