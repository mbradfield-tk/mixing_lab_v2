"""Reference content of the Reaction Mixing Sensitivity Assessment (protocol v0.16).

Question sets, pick lists and tables condensed from the protocol, shared by the rules
(:mod:`core.msa_rules`), the API options and the report. Section / table numbers refer to
``docs/Mixing_Sensitivity_Protocol_v0.16.docx``.
"""
from __future__ import annotations

from dataclasses import dataclass

PROTOCOL_VERSION = "v0.16"

YES, NO, UNKNOWN, NA = "yes", "no", "unknown", "na"
ANSWERS = [(YES, "Yes"), (NO, "No"), (UNKNOWN, "Unknown"), (NA, "Not applicable")]
ANSWER_LABEL = dict(ANSWERS)
CONFIDENCE = [("high", "High"), ("medium", "Medium"), ("low", "Low")]
HIDDEN_BLOCK_ANSWER = "Not applicable – by phase selection"

# --- Stage 0 pick lists (Table 5-1) ------------------------------------------------------
OPERATION_TYPES = [
    ("reaction", "Reaction"), ("quench", "Quench"), ("ph_adjustment", "pH adjustment"),
    ("crystallisation", "Crystallisation / precipitation"), ("dissolution", "Dissolution"),
    ("extraction", "Extraction / wash"), ("hydrogenation", "Hydrogenation / oxidation"),
    ("other", "Other"),
]
DEV_PHASES = [
    ("route_selection", "Route selection / early development"),
    ("kilo_lab", "Before first kilo-lab run"), ("late_development", "Late development"),
    ("tech_transfer", "Scale-up / tech transfer"), ("commercial", "Commercial"),
]
# (code, label, how poor mixing is expected to move the response)
RESPONSE_TYPES = [
    ("impurity", "Specific impurity", "increase"),
    ("yield", "Yield / selectivity", "decrease"),
    ("conversion", "Conversion or rate", "decrease"),
    ("temperature", "Temperature excursion", "increase"),
    ("particle", "Particle size / form", "either"),
    ("dissolution_time", "Dissolution time", "increase"),
    ("phase_separation", "Phase separation", "increase"),
    ("gas_uptake", "Gas uptake", "decrease"),
]
DIRECTIONS = [("increase", "Increases when mixing is poor"),
              ("decrease", "Decreases when mixing is poor"),
              ("either", "May change either way")]
PHASE_CLASSES = [
    ("single_liquid", "Single liquid"), ("solid_liquid", "Solid–liquid"),
    ("liquid_liquid", "Liquid–liquid"), ("gas_liquid", "Gas–liquid"),
    ("gas_liquid_solid", "Gas–liquid–solid"), (UNKNOWN, "Unknown"),
]
PHASE_ROLES = [("reactant", "Reactant"), ("catalyst", "Catalyst"), ("product", "Product"),
               ("inert", "Inert")]
ADDITION_MODES = [
    ("batch", "Everything charged before mixing (batch)"),
    ("gradual", "Added gradually (semi-batch)"), ("dump", "Dumped quickly"),
    ("in_situ", "Generated in situ"), (UNKNOWN, "Unknown"),
]
FED_MODES = ("gradual", "dump", UNKNOWN)
FEED_POINTS = [
    ("surface", "Surface"), ("bulk", "Below the surface, away from the impeller"),
    ("impeller", "Below the surface, near the impeller"), (UNKNOWN, "Unknown"),
]
RATE_CLASSES = [("seconds", "Seconds or faster"), ("minutes", "Minutes"), ("hours", "Hours"),
                (UNKNOWN, "Unknown")]
FAST_RATES = ("seconds", UNKNOWN)
SUPPLY_MODES = [("headspace", "Headspace"), ("sparger", "Sparger"), (UNKNOWN, "Unknown")]
VESSEL_CHANGES = ["Vessel", "Impeller", "Baffles", "Fill level", "Feed nozzle", "Addition time",
                  "Agitation range", "Gas system"]
NONSTANDARD_GEOMETRY = ["Glass-lined", "Unbaffled", "Multi-impeller", "Other non-standard"]
# Non-standard items for which dead zones / compartments are plausible (Table 11-1, macromixing).
DEAD_ZONE_GEOMETRY = ("Unbaffled", "Multi-impeller")


@dataclass(frozen=True)
class Block:
    code: str
    title: str
    question: str
    triggers: str
    shown_if: str = ""


BLOCKS = [
    Block("A", "Step identity", "", ""),
    Block("B", "Response to protect",
          "The result poor mixing could harm, how it is measured, and the change that matters.",
          "Required. Carried through every stage."),
    Block("C", "Phases present",
          "What is in the vessel during addition, reaction and hold.",
          "Extra phases open blocks H–J."),
    Block("D", "How materials are combined",
          "How, how fast and where the reagent is added.",
          "A surface or unknown feed position stays an open risk."),
    Block("E", "Competing chemistry", "",
          "Any Yes or Unknown → Stage 1 (micromixing; mesomixing if fed)."),
    Block("F", "How fast is it?", "",
          "Seconds or Unknown keeps the step open and requests kinetics in Stage 1."),
    Block("G", "Local concentration effects", "",
          "Any Yes or Unknown → Stage 1, even without a competing reaction."),
    Block("H", "Solids", "", "Any Yes or Unknown tags solid–liquid.", "solid selected"),
    Block("I", "Two liquid phases", "", "Any Yes or Unknown tags liquid–liquid.",
          "liquid–liquid selected"),
    Block("J", "Gas", "",
          "Any Yes or Unknown tags gas–liquid (gas–liquid–solid with solids). Headspace-only "
          "supply is flagged for scale-up.", "gas–liquid or gas–liquid–solid selected"),
    Block("K", "Equipment and scale change",
          "What differs at the target scale.",
          "A change that could affect the response blocks a low-risk exit."),
    Block("L", "What has already been seen", "",
          "Any Yes → Stage 1; that variable becomes a priority test."),
    Block("M", "Safety and feasibility", "",
          "Any Yes or Unknown → safety review. No run is proposed outside the safe ranges."),
]


@dataclass(frozen=True)
class Question:
    code: str
    block: str
    text: str
    detail: str = ""                      # label of the free-text detail captured with the answer
    answers: tuple[str, ...] = (YES, NO, UNKNOWN, NA)


_YNU = (YES, NO, UNKNOWN)
QUESTIONS = [
    Question("comp_consecutive", "E", "Can the added reagent also react with the product "
             "(over-reaction)?", "Impurity formed"),
    Question("comp_parallel", "E", "Can it react with anything else in the vessel (solvent, "
             "water, second substrate)?", "Impurity formed"),
    Question("local_pH", "E", "Can a local pH extreme cause degradation or a different "
             "product?", "Impurity formed"),
    Question("other_competition", "E", "Any other reaction competing for the added reagent?",
             "Impurity formed"),
    Question("local_supersat", "G", "Could local supersaturation cause precipitation, oiling "
             "out, a wrong polymorph or agglomeration?", "Affected attribute"),
    Question("local_temp", "G", "Could a local hot spot cause decomposition or a by-product?",
             "Affected attribute"),
    Question("local_conc_other", "G", "Could a local excess of reagent change the outcome in "
             "any other way?", "Affected attribute"),
    Question("must_suspend", "H", "Must the solid stay suspended for the step to work?",
             "Just suspended or uniform?"),
    Question("solids_outcome", "H", "Could settling, particle size, breakage or slow "
             "dissolution change the outcome?", "Settling or deposits seen"),
    Question("ll_reaction", "I", "Must the two liquid phases be in contact for the step to "
             "work?", "Phase identities"),
    Question("ll_outcome", "I", "Could phase ratio, continuity, drop size, emulsion or "
             "phase-transfer catalyst change the outcome?", "Partition / solubility data"),
    Question("gas_consumed", "J", "Is a gas consumed or released?", "Gas and flow"),
    Question("gas_rate_dependence", "J", "Does the rate depend on pressure, stirring or "
             "catalyst loading?", "Uptake data"),
    Question("change_affects_response", "K", "Could any of these changes affect the response?",
             "Which change and why", _YNU),
    Question("prior_effect", "L", "Has the response ever changed with stirring, addition, "
             "concentration, scale, particle size, pressure or equipment?",
             "Factor, direction and size", _YNU),
    Question("batch_variability", "L", "Any unexplained batch-to-batch differences?",
             "Batches and size of difference", _YNU),
    Question("safety_flag", "M", "Would changing stirring, feed rate, temperature, pressure or "
             "gas rate be unsafe or exceed equipment limits?", "Constraint", _YNU),
    Question("accumulation", "M", "Could poor mixing cause accumulation, a delayed exotherm, "
             "foaming or deposits?", "Constraint", _YNU),
]
QUESTION = {q.code: q for q in QUESTIONS}
# Blocks whose questions must all be No / N/A with evidence for a low-risk exit (Rule 4).
CLOSURE_BLOCKS = ("E", "G", "H", "I", "J", "L")

# --- Mechanism tags (Table 5-2) ----------------------------------------------------------
MICRO, MESO, MACRO = "MICROMIXING", "MESOMIXING", "MACROMIXING"
SL, LL, GL, GLS = "SOLID_LIQUID", "LIQUID_LIQUID", "GAS_LIQUID", "GAS_LIQUID_SOLID"
GEOMETRY = "LOCAL_GEOMETRY_UNCERTAINTY"
INTERPHASE_TAGS = (SL, LL, GL, GLS)
TAGS = {
    MICRO: ("Micromixing", "Bound t_R; run speed and feed-position tests; calculate Da_E."),
    MESO: ("Mesomixing", "Run feed-time tests; calculate t_S and t_D; check feed-pipe "
           "back-mixing."),
    MACRO: ("Macromixing", "Compare θ95 with t_f."),
    SL: ("Solid–liquid", "Get N_js and particle data; run speed and particle-size tests."),
    LL: ("Liquid–liquid", "Get phase ratio, continuity and solubility; run dispersion tests."),
    GL: ("Gas–liquid", "Get pressure, gas supply and uptake data; run speed, gas-rate and "
         "pressure tests."),
    GLS: ("Gas–liquid–solid", "Get N_jsg, slurry k_La and catalyst data; run catalyst-loading, "
          "speed and pressure tests."),
    GEOMETRY: ("Local geometry uncertainty", "Feeds the correlations-or-CFD decision."),
}
MECHANISMS = {
    "micromixing": "Micromixing", "mesomixing": "Mesomixing", "macromixing": "Macromixing",
    "solid_liquid": "Solid–liquid transfer", "liquid_liquid": "Liquid–liquid transfer",
    "gas_liquid": "Gas–liquid transfer", "gas_liquid_solid": "Gas–liquid–solid transfer",
}
TAG_MECHANISM = {MICRO: "micromixing", MESO: "mesomixing", MACRO: "macromixing",
                 SL: "solid_liquid", LL: "liquid_liquid", GL: "gas_liquid",
                 GLS: "gas_liquid_solid"}

# --- Stages (Table 4-1) ------------------------------------------------------------------
STAGES = [
    {"stage": 0, "title": "Triage",
     "goal": "Decide whether poor mixing or phase contact could plausibly change the outcome.",
     "inputs": "Process description, known impurities, current and target equipment, safe "
               "ranges.",
     "outputs": "Response to protect, mechanism tags, information gaps, Gate 0 result.",
     "gate": "Low risk only if every closure question is No or N/A with evidence; otherwise "
             "Stage 1."},
    {"stage": 1, "title": "Chemistry and kinetics",
     "goal": "Define what goes wrong when mixing is poor, how it is measured, and how fast the "
             "chemistry is.",
     "inputs": "Reaction scheme and side reactions, analytical method, baseline recipe, any "
               "rate data.",
     "outputs": "Mixing-sensitive pathway, defined response (baseline s, meaningful change), "
                "t_R or bounds.",
     "gate": "Response defined and detectable (≥ 3s); t_R known or bounded."},
    {"stage": 2, "title": "Screening experiments",
     "goal": "Test whether the real process responds when mixing is changed, and to which "
             "variable.",
     "inputs": "Stage 1 outputs, lab reactor, centre point for P/m and feed time, physical "
               "limits, safe ranges.",
     "outputs": "Run table with responses, classification per variable, candidate mechanism.",
     "gate": "Conclusive when every run is recorded, the P/m span is ~100× (or to the limits) "
             "and the feed-time plateau is located."},
    {"stage": 3, "title": "Time scales and Damköhler numbers",
     "goal": "Explain the screen with physics and predict the outcome at plant scale.",
     "inputs": "t_R, screening runs, physical properties, lab and plant geometry and feed, CFD "
               "values where needed.",
     "outputs": "Da for each mechanism at each run and at the plant, controlling mechanism, "
                "classification.",
     "gate": "Screen and calculations agree, or the discrepancy is explained. Insensitive only "
             "with no response and all plant Da < 0.1."},
    {"stage": 4, "title": "Scale-up criterion",
     "goal": "Choose the rule that holds the controlling time scale and turn it into plant "
             "settings.",
     "inputs": "Controlling mechanism, Da values, plant equipment data.",
     "outputs": "Criterion, plant set-points, worst case, secondary checks, fit-gap option.",
     "gate": "Criterion met in the plant with margin; otherwise redesign and re-screen."},
    {"stage": 5, "title": "Confirmation and formalisation",
     "goal": "Show at lab scale that the plant worst case is acceptable, and document it.",
     "inputs": "Criterion, set-points and worst case; acceptance criterion agreed beforehand.",
     "outputs": "Confirmation result, report, proposed CPPs, NOR/PAR inputs, open risks.",
     "gate": "An independent technical reviewer accepts the evidence and residual risk."},
]
# When plant reactor information is needed (Section 4.3).
PLANT_DATA = ["If known", "—", "If known", "Required", "Required", "Required (derived)"]

# --- Stage 1 (Tables 6-2, 6-3) -----------------------------------------------------------
STEP_TYPES = [
    ("consecutive", "Competitive-consecutive (A + B → R; R + B → S)",
     "Over-reaction impurity S; X_S", "HPLC/UPLC area % or X_S"),
    ("parallel", "Competitive-parallel (A + B → R; C + B → S)",
     "By-product from the second substrate; loss of reagent and yield",
     "HPLC; assay of residual reagent"),
    ("local_ph", "Local pH excursion (acid/base addition, quench, pH adjustment)",
     "Acid- or base-catalysed degradant", "HPLC"),
    ("crystallisation", "Reactive crystallisation or precipitation",
     "Particle size distribution, form, filterability, oiling out",
     "FBRM/PVM, laser diffraction, XRPD, filter-cake resistance"),
    ("dissolution", "Solid dissolution or solid reactant",
     "Dissolution or conversion time; residual solid", "In-situ IR/Raman, sampling, FBRM"),
    ("liquid_liquid", "Liquid–liquid reaction or extraction",
     "Conversion rate; hydrolysis impurity; phase-separation time",
     "HPLC; in-situ IR; separation test"),
    ("gas", "Gas–liquid or gas–liquid–solid (e.g. hydrogenation)",
     "Gas uptake rate and selectivity (e.g. dehalogenation, accumulated intermediate)",
     "Mass-flow or pressure-drop uptake; HPLC"),
    ("accumulation", "Reagent accumulation / exotherm",
     "Temperature excursion; accumulated reagent", "Reaction calorimetry"),
]
# (code, information available, how t_R is obtained, confidence)
TR_SOURCES = [
    ("rate_constant", "Intrinsic rate constant", "t_R = 1/(k₂·c_A0) or the nth-order form",
     "High"),
    ("half_life", "Half-life (pseudo-first-order)", "t_R = t½ / ln 2", "Medium"),
    ("direct", "Reaction time from a conversion–time profile", "t_R entered directly", "Medium"),
    ("calorimetry", "Calorimetry: heat flow follows dosing",
     "Upper bound (e.g. t_R < 0.1–1 s)", "Low–medium"),
    ("qualitative", "Qualitative only (“complete on addition”)",
     "Treat as fast (t_R ≲ 1 s); screen widely", "Low"),
    ("none", "No usable kinetic information",
     "Run a safe scouting screen and collect time-resolved data", ""),
]
HELD_CONSTANT = ["Temperature", "Concentrations", "Stoichiometry", "Total amount dosed"]
RESPONSE_STEPS = [
    "Identify what a local excess of reagent produces.",
    "Choose a robust quantity, preferably a ratio measured after the reagent is consumed.",
    "Fix the sampling point and quench.",
    "Measure baseline variability from two, preferably three, independent runs.",
    "Set the meaningful change before screening: the larger of 3s and an agreed fraction of "
    "the limit.",
    "Record secondary responses (yield, conversion, heat flow, particle size).",
]

# --- Stage 2 (Tables 7-1, 7-4) -----------------------------------------------------------
MECHANISM_VARIABLES = [
    {"Mechanism": "Micromixing",
     "Responds to": "Stirrer speed, feed location, viscosity",
     "Does not respond to": "Feed rate (when the feed is slow)"},
    {"Mechanism": "Mesomixing",
     "Responds to": "Feed time, feed-pipe diameter, feed location, stirrer speed",
     "Does not respond to": "—"},
    {"Mechanism": "Macromixing",
     "Responds to": "Blend time against feed time; stirrer speed, geometry, feed location",
     "Does not respond to": "Feed-pipe diameter"},
    {"Mechanism": "Interphase transfer",
     "Responds to": "Agitation, gas rate, pressure, particle or drop size, catalyst loading",
     "Does not respond to": "Feed-pipe details"},
]
CATALYST_LOADING = "Catalyst loading"
PHASE_SCREEN = {
    SL: {"system": "Solid–liquid",
         "variables": ["N relative to N_js (e.g. 0.8, 1.0, 1.5 N_js)",
                       "Particle size (sieved / milled lots)", "Solid charge rate"],
         "indicates": "Suspension or k_SL limits dissolution or surface reaction."},
    LL: {"system": "Liquid–liquid",
         "variables": ["N (drop size)", "Phase ratio", "Which phase is continuous",
                       "Dispersion before reagent addition", "Phase-transfer catalyst amount"],
         "indicates": "Interfacial area or mass transfer controls."},
    GL: {"system": "Gas–liquid",
         "variables": ["N", "Gas flow rate", "Sparged vs headspace", "Pressure",
                       "Impeller type"],
         "indicates": "k_La or gas supply limits the rate."},
    GLS: {"system": "Gas–liquid–solid",
          "variables": [CATALYST_LOADING, "N around N_jsg", "Pressure",
                        "Gas flow or supply mode", "Catalyst particle size or grade"],
          "indicates": "Separates gas–liquid, liquid–solid and kinetic control; a selectivity "
                       "change with gas supply means gas starvation at the catalyst."},
}

# --- Stage 4 (Table 10-1, Table 3-3) -----------------------------------------------------
CRITERIA = {
    "insensitive": ("Insensitive (all Da < 0.1)",
                    "Geometric similarity, θ95 ≪ process time, reasonable P/V",
                    "Confirm heat removal; verify Da at plant"),
    "micromixing": ("Micromixing-controlled",
                    "Constant local ε at the feed point (≈ constant P/V with feed at the "
                    "impeller)",
                    "Subsurface feed at the impeller; check Da_E at plant"),
    "mesomixing": ("Mesomixing-controlled",
                   "t_f ≥ t_f,crit at plant scale (t_f,crit grows with scale), or several feed "
                   "points",
                   "Feed velocity ≥ local liquid velocity; feed-pipe diameter"),
    "macromixing": ("Macromixing-controlled",
                    "t_f / θ95 ≥ 10 at plant (constant θ95 for batch mixing)",
                    "Feed into a high-circulation zone; consider another impeller or an "
                    "in-line mixer"),
    "strongly_controlled": ("Strongly mixing-controlled (Da > 10)",
                            "Change the process: dilution, reverse addition, in-line mixer or "
                            "flow reactor",
                            "Repeat Stage 2 on the new configuration"),
    "sl_suspension": ("Solid–liquid: suspension needed",
                      "Constant N/N_js (≥ 1, typically 1–1.5)",
                      "Constant P/V is conservative; check the k_SL plateau above N_js"),
    "sl_transfer": ("Solid–liquid: dissolution-limited (Da_SL ≳ 0.1)",
                    "Constant k_SL·a_s (N ≥ N_js and controlled particle size)",
                    "Particle size specification"),
    "sl_crystallisation": ("Solid–liquid: reactive crystallisation",
                           "Constant local ε at the feed point and constant t_f/t_f,crit",
                           "Seeding strategy; avoid surface feed"),
    "ll_film": ("Liquid–liquid: film reaction (Ha > 3)",
                "Constant interfacial area ⇒ constant ε (≈ constant P/V)",
                "N ≥ N_jd; coalescence; phase continuity"),
    "ll_kla": ("Liquid–liquid: Ha < 0.3, Da_LL ≳ 0.1", "Constant k_La ≈ constant P/V",
               "N ≥ N_jd; coalescence; phase continuity; PTC loading"),
    "gl_kla": ("Gas–liquid: k_La-limited (Da_GL > ~1)",
               "Constant k_La (via P_g/V and v_s), or constant k_La·c* using pressure",
               "Avoid flooding; sparge rather than headspace at scale; H₂ safety"),
    "gl_kinetic": ("Gas–liquid: kinetic control (Da_GL < 0.1)",
                   "k_La·c* ≥ 10 × r_max at plant",
                   "Avoid flooding; check catalyst-loading sensitivity"),
    "gls_gl": ("Gas–liquid–solid: gas–liquid controlled (Da_GL ≳ 0.1)",
               "Constant k_La·c* measured in the slurry, with N/N_jsg ≥ 1",
               "Gassed suspension and flooding; sparge rather than headspace at scale; H₂ "
               "safety"),
    "gls_sl": ("Gas–liquid–solid: liquid–solid controlled (Da_SL ≳ 0.1)",
               "Constant N/N_jsg (≥ 1) with fixed catalyst grade, size and loading",
               "Impeller for gassed suspension; catalyst attrition and filtration"),
    "gls_kinetic": ("Gas–liquid–solid: kinetic control (Da_GL and Da_SL < 0.1)",
                    "k_La·c* ≥ 10 × r_max and N ≥ N_jsg at plant; scale catalyst loading by "
                    "mass",
                    "Catalyst-loading test at plant-like k_La; catalyst lot-to-lot activity"),
}
FIT_GAP = [
    ("A", "Select other equipment",
     "Another vessel, impeller type, baffling, jacket area or sparger; another site or CMO.",
     "Another available vessel meets the required conditions with margin.",
     "Availability, vessel train compatibility, method transfer; repeat the fit assessment."),
    ("B", "Modify equipment",
     "Dip pipe or nozzle moved to the impeller discharge; smaller-bore feed pipe; different "
     "impeller or baffles; higher-power drive; sparger; in-line mixer for the addition.",
     "No available vessel or process change meets the condition, and a targeted hardware "
     "change would.",
     "Owner approval, GMP change control, safety review, re-qualification, lead time and cost. "
     "Feed-pipe changes must pass the back-mixing check."),
    ("C", "Adapt the process",
     "Longer addition; subsurface addition; dilution or reverse addition; different "
     "temperature, concentration, solvent or base; flow processing of the sensitive step.",
     "The process can ask less of the equipment without unacceptable impact on productivity, "
     "quality or safety.",
     "Re-assess from Stage 0; may need new development data and a regulatory assessment."),
]
SHEAR_MEASURES = [
    ("tip_speed", "Tip speed (maximum impeller shear)"),
    ("mean_shear", "Mean shear rate k_s·N"),
    ("kolmogorov", "Kolmogorov shear rate (drop size, micromixing)"),
    ("none", "Not relevant"),
]
SECONDARY_CHECKS = [
    ("heat_removal", "Heat removal"), ("suspension", "Suspension"),
    ("gas_handling", "Gas handling and flooding"), ("shear", "Relevant shear measure"),
]
# Standard rules (Figure 10-1): N ∝ D^-x under geometric similarity.
SCALE_RULES = [
    ("Constant N (= constant θ95)", 0.0, "Fast blending; rarely feasible at plant"),
    ("Constant P/V (≈ constant ε̄)", 2.0 / 3.0,
     "Micromixing, L–L dispersion, G–L k_La (at equal v_s)"),
    ("Constant N/N_js (Zwietering)", 0.85, "Solids suspension"),
    ("Constant tip speed (πND)", 1.0, "Shear-sensitive solids, crystals, emulsions"),
    ("Constant Re", 2.0, "Not practical (for contrast only)"),
]

# --- Stage 5 / Section 13 ----------------------------------------------------------------
CPP_CANDIDATES = ["Agitation", "Feed time", "Feed location", "Gas rate", "Particle size"]
TRIGGERS = [
    "Every new step, before the first kilo-lab run (Stages 0–2).",
    "Any change in addition mode, solvent, concentration, temperature, catalyst loading, "
    "phases, equipment, scale, feed point, agitation range or the primary response.",
    "Before transfer to a new scale or site (Stages 3–5 with the receiving vessel's data).",
]
REPORT_TEMPLATE = [
    "Step description, reaction network, phases and the defined response.",
    "Kinetic data and t_R, with source and uncertainty.",
    "Lab reactor, screening design and results with variability.",
    "Da table at lab and plant scale, with the source of each value.",
    "Classification, controlling mechanism, scale-up criterion and set-points.",
    "Confirmation results, recommended CPPs and NOR/PAR, open risks.",
]
LIMITATIONS = (
    "The correlations are approximate (about ±30–50 % for blend time and k_La, more for local "
    "ε) and were developed mostly for aqueous, baffled, standard vessels. They rank risk and "
    "select a criterion; they do not predict precisely. Sensitive steps must be confirmed by "
    "experiment (Stage 5).")
CFD_REQUIREMENTS = [
    "Define the output first: ε and local velocity at the feed point, blend time or plume path.",
    "Use a method that resolves dissipation (LES rather than RANS k–ε) and check that ε at "
    "the feed point is resolution-independent.",
    "Validate against power number and blend time, and a test reaction where possible.",
    "Model both scales the same way.",
    "Put the results into the Da table and record their source.",
]
SU_GATES = [
    ("SU-1", "Is a mixing sensitivity analysis needed?"),
    ("SU-2", "Regular or mechanism-based scale-up?"),
    ("SU-3", "Is the process–equipment fit acceptable?"),
    ("SU-4", "Is the residual risk accepted for large-scale execution?"),
    ("SU-5", "Did large-scale performance match the prediction?"),
    ("SU-6", "Is the scale-down model representative?"),
]
VALUE_SOURCES = [("correlation", "Correlation"), ("cfd", "CFD"), ("measurement", "Measurement")]


def label_of(pairs, code: str) -> str:
    """Label of ``code`` in a (code, label, ...) list; the code itself when unknown."""
    return next((p[1] for p in pairs if p[0] == code), code or "")
