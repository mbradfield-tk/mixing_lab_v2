"""HTTP API (FastAPI) tests: JSON over HTTP equals the service results (which
test_contracts ties to the page goldens), plus auth, uploads, errors and static files."""
import json
import re
import sys
import warnings
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

with warnings.catch_warnings():
    warnings.simplefilter("ignore", DeprecationWarning)
    from fastapi.testclient import TestClient

import api.main as api_main  # noqa: E402
from api import cache as api_cache  # noqa: E402
from core import auth, repositories as repos  # noqa: E402
from core import schemas as s  # noqa: E402
from core import services as sv  # noqa: E402
from reports import charts  # noqa: E402
from viz import theme  # noqa: E402

import test_contracts as contracts  # noqa: E402
from golden_helpers import PARITY, REQUESTS  # noqa: E402

V1 = "/api/v1"
REACTOR = "TMA EasyMax-102"
WALL = {"wall_thickness_mm": 5.0}  # the glass test vessel has no recorded wall thickness


@pytest.fixture(autouse=True)
def _no_usage_log(monkeypatch):
    monkeypatch.setattr(api_main, "log_access", lambda **_kw: None)
    api_cache.clear()


@pytest.fixture(autouse=True)
def fresh_results():
    """Recorded results live in memory per session: start every test without any."""
    repos.results._sessions.clear()


@pytest.fixture
def client():
    return TestClient(api_main.create_app(), raise_server_exceptions=False)


@pytest.fixture
def admin_env(monkeypatch):
    monkeypatch.setenv(auth.ADMIN_USER_ENV, "ops")
    monkeypatch.setenv(auth.ADMIN_PW_ENV, "pw")


@pytest.fixture
def token(client, admin_env):
    res = client.post(f"{V1}/auth/login", json={"username": "ops", "password": "pw"})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


@pytest.fixture
def temp_tables(tmp_path, monkeypatch):
    """Point every repository at a temp copy of its CSV."""
    for repo in repos.REPOSITORIES.values():
        path = tmp_path / repo.path.name
        if repo.path.exists():
            path.write_bytes(repo.path.read_bytes())
        else:
            path.write_text(",".join(repo.columns) + "\n")
        monkeypatch.setattr(repo, "path", path)


def _json(model) -> dict:
    return json.loads(model.model_dump_json())


# --- parity with the services -----------------------------------------------
@pytest.mark.parametrize("full", [False, True])
def test_point_over_http_equals_service(client, full):
    req = contracts._va_request(full)
    res = client.post(f"{V1}/assessment/point", json=_json(req))
    assert res.status_code == 200
    assert res.json() == _json(sv.evaluate(req))


@pytest.mark.parametrize("path, req, service", [
    ("/heat-transfer/heat-cool",
     s.HeatCoolRequest(reactor=REACTOR, T_jacket_C=-10, T_target_C=5, wall_thickness_mm=5), sv.heat_cool),
    ("/bourne/plan", s.BournePlanRequest(reactor=REACTOR), sv.bourne_plan),
    ("/fluids/blend", s.BlendRequest(components=[s.BlendComponent(name="Water", amount=1),
                                                 s.BlendComponent(name="Toluene", amount=1)]),
     sv.blend),
    ("/comparison", s.ComparisonRequest(reactors=[REACTOR, "Cambrex R-101"]),
     sv.comparison_summary),
    ("/units/convert", s.UnitConversionRequest(property="Pressure", from_unit="bar", value=2),
     sv.convert_units),
])
def test_calculations_over_http_equal_services(client, path, req, service):
    res = client.post(V1 + path, json=_json(req))
    assert res.status_code == 200, res.text
    assert res.json() == _json(service(req))


def test_every_chart_kind_returns_plotly_json(client):
    payloads = {
        "assessment-envelope": {"point": _json(contracts._va_request())},
        "assessment-surfaces": {"point": _json(contracts._va_request()),
                                "envelope_parameters": ["P_V_W_L"]},
        "assessment-filling": {"point": _json(contracts._va_request()), "dosing_time_h": 1,
                               "dosing_amount_L": 0.02, "feed_fluid": "Water", "n_steps": 5},
        "assessment-temperature": {"point": {**_json(contracts._va_request(True)),
                                             "heat": {"T_process_C": 25, "T_coolant_C": 15}}},
        "comparison-envelope": {"comparison": {"reactors": [REACTOR, "Cambrex R-101"]},
                                "parameters": ["P_V_W_L"]},
        "heat-cool": {"reactor": REACTOR, "T_jacket_C": -10, "T_target_C": 5, "wall_thickness_mm": 5},
        "reaction-profile": {"reactor": REACTOR, "T_jacket_C": 10, "wall_thickness_mm": 5,
                             "reaction": {"order": "2", "k": 0.5, "C0_mol_L": 1}},
        "ua-surface": {"reactor": REACTOR, "T_jacket_C": -10, "n_points": 5, "wall_thickness_mm": 5},
        "bourne-speed-plan": {"reactor": REACTOR},
        "solvent-properties": {"name": "Water", "T_C": 40},
        "blend-phases": {"components": [{"name": "Water", "amount": 1},
                                        {"name": "Toluene", "amount": 1}]},
    }
    assert set(payloads) == set(charts.CHARTS)
    for kind, payload in payloads.items():
        res = client.post(f"{V1}/charts/{kind}", json=payload)
        assert res.status_code == 200, (kind, res.text)
        figs = res.json()["figures"]
        assert figs and all("data" in f and "layout" in f for f in figs.values()), kind
        for f in figs.values():
            _assert_takeda_lines(kind, f)


TAKEDA_HEX = {h.upper() for shades in theme.TAKEDA.values() for h in shades.values()}


def _assert_takeda_lines(kind: str, fig: dict) -> None:
    """Drawn plot lines are >= 2 pt and every explicit line colour is a Takeda palette colour."""
    lines = [t.get("line") or {} for t in fig["data"] if "lines" in t.get("mode", "lines")]
    lines += [sh.get("line") or {} for sh in fig["layout"].get("shapes", [])]
    for line in lines:
        width = line.get("width")
        assert width is None or width == 0 or width >= theme.LINE_WIDTH, (kind, line)
        color = line.get("color")
        if isinstance(color, str) and color.startswith("#"):
            assert color.upper() in TAKEDA_HEX, (kind, color)
    assert all(c.upper() in TAKEDA_HEX for c in fig["layout"]["colorway"]), kind


def test_page_wall_data_is_never_completed_from_the_vessel_record(client):
    """With ``wall_from_record`` off the request is the whole wall: a blank entry is missing."""
    pt = {"reactor": REACTOR, "N_rpm": 400, "V_L": 0.05,
          "reaction": {"order": "2", "k": 0.5, "C0_mol_L": 0.5, "dH_kJ_mol": -80},
          "heat": {"T_process_C": 25, "T_coolant_C": 10}}
    whole = {"wall_material": "glass", "wall_thickness_mm": 5.0, "lined": False}

    def point(geometry):
        return client.post(f"{V1}/assessment/point", json={**pt, "geometry": geometry}).json()

    # Default: the vessel record supplies its wall material.
    assert point(WALL)["U_W_m2K"] > 0
    assert point({**WALL, "wall_from_record": False})["jacket_data_missing"] == "wall material"
    assert point({**whole, "wall_from_record": False})["U_W_m2K"] == pytest.approx(
        point({**whole, "wall_material": "glass"})["U_W_m2K"])
    lined = point({**whole, "lined": True, "lining_material": "glass", "wall_from_record": False})
    assert lined["jacket_data_missing"] == "lining thickness" and lined["U_W_m2K"] is None


def test_coolant_htf_sets_the_jacket_side_coefficient(client):
    from core.heat_transfer import jacket_side_htc, load_csvs
    from core.records import DATA_DIR
    pt = {"reactor": REACTOR, "N_rpm": 400, "V_L": 0.05, "geometry": WALL,
          "reaction": {"order": "2", "k": 0.5, "C0_mol_L": 0.5, "dH_kJ_mol": -80},
          "heat": {"T_process_C": 25, "T_coolant_C": 10}}
    typical = client.post(f"{V1}/assessment/point", json=pt).json()
    htm_db = load_csvs(DATA_DIR)[2]
    u = {}
    for name in ("Water", "Syltherm 800"):
        r = client.post(f"{V1}/assessment/point",
                        json={**pt, "heat": {**pt["heat"], "htm": name}}).json()
        assert r["extra"]["h_o jacket (W/m²·K)"] == pytest.approx(
            jacket_side_htc(htm_db[name], 1.0, 0.05))
        assert r["Q_cool_W"] == pytest.approx(r["U_W_m2K"] * r["A_ht_m2"] * 15)
        u[name] = r["U_W_m2K"]
    assert u["Water"] > typical["U_W_m2K"] > u["Syltherm 800"]  # 1500 W/m²·K default in between

    cold = {**pt, "heat": {**pt["heat"], "T_coolant_C": -20, "htm": "Water"}}
    heat = {r["Parameter"]: r["Value"]
            for r in client.post(f"{V1}/assessment/tables", json=cold).json()["heat"]}
    assert heat["Coolant (HTF)"].startswith("Water ⚠️") and "Jacket-side h_o" in heat
    temp = client.post(f"{V1}/assessment/temperature", json={"point": cold}).json()
    assert temp["UA_W_K"][0] == pytest.approx(
        client.post(f"{V1}/assessment/point", json=cold).json()["U_W_m2K"] * typical["A_ht_m2"])
    bad = {**pt, "heat": {**pt["heat"], "htm": "Nope"}}
    assert client.post(f"{V1}/assessment/point", json=bad).status_code == 404


def test_feed_sensible_heat_enters_the_heat_balance(client):
    pt = {"reactor": REACTOR, "N_rpm": 400, "V_L": 0.05, "geometry": WALL,
          "reaction": {"order": "2", "k": 0.5, "C0_mol_L": 0.5, "dH_kJ_mol": -80},
          "heat": {"T_process_C": 25, "T_coolant_C": 10},
          "feed": {"location": "bulk", "d_pipe_mm": 3}}
    base = client.post(f"{V1}/assessment/point", json=pt).json()
    assert base["Q_feed_W"] is None and base["Q_load_W"] is None

    from core.records import thermal_props
    tp = thermal_props("Toluene", 60)
    hot = {**pt, "feed": {**pt["feed"], "rate_mL_min": 2.0, "T_C": 60, "fluid": "Toluene"}}
    r = client.post(f"{V1}/assessment/point", json=hot).json()
    expected = 2.0e-6 / 60 * tp["rho"] * tp["cp"] * (60 - 25)
    assert r["Q_feed_W"] == pytest.approx(expected) and r["Q_feed_W"] > 0
    assert r["Q_load_W"] == pytest.approx(r["Q_gen_W"] + expected)
    assert r["Q_gen_W"] == pytest.approx(base["Q_gen_W"])
    assert r["Q_gen_over_Q_cool_pct"] == pytest.approx(r["Q_load_W"] / r["Q_cool_W"] * 100)
    heat = {row["Parameter"]: row["Value"]
            for row in client.post(f"{V1}/assessment/tables", json=hot).json()["heat"]}
    assert "Feed sensible heat Q_feed" in heat and "Net heat load Q_gen + Q_feed" in heat

    # No reaction heat: a cold feed alone still produces a heat balance (net cooling).
    cold = {**hot, "reaction": {"order": "1", "k": 0.01},
            "feed": {**hot["feed"], "T_C": 5, "fluid": "Water"}}
    heat = {row["Parameter"]: row["Value"]
            for row in client.post(f"{V1}/assessment/tables", json=cold).json()["heat"]}
    assert heat["Balance"].startswith("Net cooling by the feed")


def test_batch_and_dosed_temperature_profiles_close_the_heat_balance(client):
    from core.records import thermal_props
    rx = {"order": "2", "k": 0.05, "C0_mol_L": 1.0, "dH_kJ_mol": -100}
    pt = {"reactor": REACTOR, "N_rpm": 400, "V_L": 0.05, "geometry": WALL, "reaction": rx,
          "heat": {"T_process_C": 25, "T_coolant_C": 15}}
    cp = thermal_props("Water", 25)["cp"]
    batch = client.post(f"{V1}/assessment/temperature", json={"point": pt}).json()
    assert batch["scenario"] == "batch" and batch["final_conversion"] >= 0.99
    assert batch["t_99_min"] is not None
    # Adiabatic rise -dH*C0/(rho*cp) with the looked-up density.
    from core.records import fluid_props
    dT = 100e3 * 1.0 * 1000 / (fluid_props("Water", 25, 1)["rho"] * cp)
    assert batch["dT_ad_K"] == pytest.approx(dT, rel=1e-6)
    assert 25 < batch["T_max_C"] < batch["T_ad_C"]          # the jacket removes part of it
    assert len(set(batch["UA_W_K"])) == 1                    # fixed volume: constant UA

    fed = {**pt, "feed": {"location": "bulk", "d_pipe_mm": 3, "T_C": 5, "fluid": "Water"}}
    dosed = client.post(f"{V1}/assessment/temperature",
                        json={"point": fed, "dosing_time_h": 1, "dosing_amount_L": 0.03}).json()
    assert dosed["scenario"] == "dosed" and dosed["time_min"][-1] == pytest.approx(60)
    assert dosed["V_L"][-1] == pytest.approx(0.08) and dosed["UA_W_K"][-1] > dosed["UA_W_K"][0]
    assert dosed["T_feed_C"] == 5 and dosed["Q_feed_W"][1] < 0
    assert dosed["T_ad_C"] < batch["T_ad_C"]               # the cold feed absorbs heat

    none = client.post(f"{V1}/assessment/temperature", json={"point": {**pt, "reaction": None}})
    assert none.status_code == 422


def test_no_reaction_is_a_hydrodynamic_assessment(client):
    pt = {"reactor": REACTOR, "N_rpm": 400, "V_L": 0.05, "geometry": WALL, "reaction": None,
          "gas": {"present": True}, "heat": {"T_process_C": 25, "T_coolant_C": 15}}
    point = client.post(f"{V1}/assessment/point", json=pt).json()
    assert point["Da_macro"] is None and point["Re"] > 0 and point["Q_gen_W"] is None
    t = client.post(f"{V1}/assessment/tables", json=pt).json()
    assert t["damkohler"] == [] and t["mass_transfer"] == [] and t["heat"] == []
    assert "No reaction" in t["assessment"]
    env = client.post(f"{V1}/charts/assessment-envelope", json={"point": pt})
    assert env.status_code == 200
    # A selected reaction without kinetics is still rejected.
    bad = client.post(f"{V1}/assessment/tables", json={**pt, "reaction": {"order": "1"}})
    assert bad.status_code == 422
    fill = client.post(f"{V1}/assessment/filling", json={
        "point": pt, "dosing_time_h": 1, "dosing_amount_L": 0.03, "feed_fluid": "Water",
        "n_steps": 5}).json()
    fields = [x["field"] for x in fill["series"]]
    assert not any(f.startswith("Da_") for f in fields) and "UA_W_K" in fields


def test_filling_profile_matches_point_evaluations_with_blended_fluid(client):
    pt = {"reactor": REACTOR, "N_rpm": 400, "V_L": 0.05, "geometry": WALL, "fluid": {"name": "Water"},
          "reaction": {"order": "2", "k": 0.5, "C0_mol_L": 0.5, "dH_kJ_mol": -80},
          "gas": {"present": True}, "feed": {"location": "bulk", "d_pipe_mm": 3},
          "heat": {"T_process_C": 25, "T_coolant_C": 10}}
    body = {"point": pt, "dosing_time_h": 2, "dosing_amount_L": 0.04, "feed_fluid": "Toluene"}
    res = client.post(f"{V1}/assessment/filling", json=body).json()
    assert len(res["time_min"]) == 51 and res["time_min"][-1] == pytest.approx(120)
    assert res["V_L"][0] == pytest.approx(0.05) and res["V_end_L"] == pytest.approx(0.09)
    assert res["feed_rate_mL_min"] == pytest.approx(40 / 120)
    assert any("immiscible" in w for w in res["warnings"])
    assert any("exceeds the vessel maximum" in w for w in client.post(
        f"{V1}/assessment/filling", json={**body, "dosing_amount_L": 1.0}).json()["warnings"])
    series = {s_["field"]: s_ for s_ in res["series"]}
    assert {"rho_kg_m3", "mu_Pa_s", "surface_tension_N_m", "Re", "Da_macro", "Da_meso",
            "kLa_surface_1_s", "U_W_m2K"} <= set(series)

    blend = client.post(f"{V1}/fluids/blend", json={
        "components": [{"name": "Water", "amount": 0.05}, {"name": "Toluene", "amount": 0.04}],
        "basis": "volume"}).json()["blend"]
    assert series["rho_kg_m3"]["values"][-1] == pytest.approx(blend["rho_kg_m3"])
    assert series["mu_Pa_s"]["values"][-1] == pytest.approx(blend["mu_Pa_s"])
    end = client.post(f"{V1}/assessment/point", json={
        **pt, "V_L": 0.09, "fluid": {"name": "Water", "rho_kg_m3": blend["rho_kg_m3"],
                                     "mu_Pa_s": blend["mu_Pa_s"],
                                     "D_mol_m2_s": blend["D_mol_m2_s"]}}).json()
    start = client.post(f"{V1}/assessment/point", json=pt).json()
    for fld in ("Re", "P_V_W_L", "blend_time_95_s", "Da_macro", "Da_meso", "Q_cool_W"):
        assert series[fld]["values"][0] == pytest.approx(start[fld]), fld
        assert series[fld]["values"][-1] == pytest.approx(end[fld]), fld
    assert client.post(f"{V1}/assessment/filling",
                       json={**body, "feed_fluid": "Nope"}).status_code == 404


def test_assessment_envelope_chart_matches_report_figure(client):
    from reports.service import assessment_envelope, figure_json

    req = s.AssessmentReportRequest(point=contracts._va_request())
    res = client.post(f"{V1}/charts/assessment-envelope", json=_json(req)).json()
    assert res["figures"]["envelope"] == figure_json(assessment_envelope(req)[0])


def test_report_endpoint_returns_a_pdf(client, monkeypatch):
    monkeypatch.setenv("MIXING_LAB_CHART_RENDERER", "matplotlib")
    res = client.post(f"{V1}/reports/heat-cool",
                      json={"reactor": REACTOR, "T_jacket_C": -10, "T_target_C": 5, "wall_thickness_mm": 5})
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert res.content.startswith(b"%PDF") and "attachment" in res.headers["content-disposition"]
    assert client.post(f"{V1}/reports/nope", json={}).status_code == 404


# --- databases --------------------------------------------------------------
def test_reads_need_no_login(client):
    res = client.get(f"{V1}/vessels", params={"q": "100", "field": "V_L_max", "op": ">"})
    assert res.status_code == 200 and res.json()["status"].endswith("V_L_max > 100.")
    assert client.get(f"{V1}/vessels/{REACTOR}").json()["reactor_name"] == REACTOR
    assert client.get(f"{V1}/vessels/Nope").status_code == 404
    cols = client.get(f"{V1}/fluids/custom/columns")
    assert cols.status_code == 200 and "smiles" in [c["column"] for c in cols.json()]
    assert client.get(f"{V1}/vessels/export").headers["content-type"].startswith("text/csv")


def test_login_and_protected_writes(client, temp_tables, token, admin_env):
    bead = {"particle_name": "API bead", "rho_p_kg_m3": 2500, "d10_um": 10, "d50_um": 50,
            "d90_um": 90}
    assert client.post(f"{V1}/particles", json=bead).status_code == 403
    res = client.post(f"{V1}/particles", json=bead, headers=token)
    assert res.status_code == 201 and res.json()["particle_name"] == "API bead"
    assert client.post(f"{V1}/particles", json=bead, headers=token).status_code == 422
    res = client.patch(f"{V1}/particles/API bead", json={"notes": "edited"}, headers=token)
    assert res.json()["notes"] == "edited"
    assert client.patch(f"{V1}/particles/API bead", json={"bogus": 1},
                        headers=token).status_code == 422
    assert client.delete(f"{V1}/particles/API bead", headers=token).status_code == 204
    assert client.get(f"{V1}/particles/API bead").status_code == 404
    bad = {"Authorization": "Bearer not-a-token"}
    assert client.post(f"{V1}/particles", json=bead, headers=bad).status_code == 401


def test_login_failures(client, monkeypatch):
    monkeypatch.delenv(auth.ADMIN_USER_ENV, raising=False)
    monkeypatch.delenv(auth.ADMIN_PW_ENV, raising=False)
    body = {"username": "admin", "password": "admin_tak_2026"}
    assert client.post(f"{V1}/auth/login", json=body).status_code == 503
    monkeypatch.setenv(auth.ADMIN_USER_ENV, "ops")
    monkeypatch.setenv(auth.ADMIN_PW_ENV, "pw")
    assert client.post(f"{V1}/auth/login", json=body).status_code == 401


def test_results_are_open_to_the_local_user(client, temp_tables):
    row = {"reactor": REACTOR, "RPM": 300, "Assessment": "Potentially sensitive"}
    assert client.post(f"{V1}/results", json=[row]).status_code == 201
    res = client.get(f"{V1}/results", params={"reactor": [REACTOR]}).json()
    assert res["count"] == 1 and res["counts"]["potentially_sensitive"] == 1
    assert client.delete(f"{V1}/results").status_code == 204
    assert client.get(f"{V1}/results").json()["count"] == 0


def test_created_vessels_get_an_id_and_search_name(client, temp_tables, token):
    res = client.post(f"{V1}/vessels", json={"reactor_name": "API vessel", "owner": "QA",
                                              "V_L_max": 2.5}, headers=token)
    assert res.status_code == 201
    row = client.get(f"{V1}/vessels/API vessel").json()
    assert row["reactor_id"].startswith("RX-") and row["search_name"]
    assert client.post(f"{V1}/vessels", json={"reactor_name": "API vessel"},
                       headers=token).status_code == 422


def test_assessment_page_endpoints_match_the_taipy_page(client, temp_tables):
    from core.envelope import DEFAULT_ENVELOPE, ENVELOPE_PARAMETERS
    from core.operating_point import evaluate_point, njs_split
    from reports.tables import assessment_tables

    params = client.get(f"{V1}/assessment/parameters").json()
    assert [p["label"] for p in params] == [s.result_label(k) for k in ENVELOPE_PARAMETERS]
    assert {p["label"] for p in params if p["default"]} == {s.result_label(k) for k in DEFAULT_ENVELOPE}

    d = client.get(f"{V1}/assessment/vessel-defaults/{REACTOR}").json()
    assert d["corr_sources"][0]["code"] == "Literature" and d["N_rpm"] > 0
    assert d["N_rpm_range"][0] <= d["N_rpm"] <= d["N_rpm_range"][1]
    assert d["V_L_range"][0] <= d["V_L"] <= d["V_L_range"][1]
    assert client.get(f"{V1}/assessment/vessel-defaults/Nope").status_code == 404

    fp = client.get(f"{V1}/fluids/properties", params={"name": "toluene", "T_C": 40}).json()
    assert fp["name"] == "Toluene" and fp["found"] and fp["rho_kg_m3"] < 862
    assert not client.get(f"{V1}/fluids/properties", params={"name": "no such"}).json()["found"]
    st = client.post(f"{V1}/fluids/solvent-state", json={"name": "Toluene", "P_atm": 1, "T_C": 25}).json()
    assert st["smiles"] == "Cc1ccccc1" and st["cas"] == "108-88-3"

    body = {"reactor": REACTOR, "N_rpm": d["N_rpm"], "V_L": d["V_L"],
            "reaction": {"order": "2", "k": 0.5, "C0_mol_L": 1.0, "dH_kJ_mol": -80},
            "heat": {"T_process_C": 25, "T_coolant_C": 15}, "gas": {"present": True},
            "solids": {"rho_p_kg_m3": 2500, "d50_um": 100}}
    res = client.post(f"{V1}/assessment/tables", json=body).json()
    inp, t_rxn, _row = sv.point_inputs(s.PointRequest.model_validate(body))
    page = assessment_tables(evaluate_point(inp, d["N_rpm"] / 60, d["V_L"]), d["N_rpm"], t_rxn,
                             solids_on=True, gas_on=True, fed_on=False, njs_split=njs_split(inp))
    for key in ("hydro", "damkohler", "mass_transfer", "solids", "heat"):
        assert res[key] == page[key].to_dict("records"), key
    assert res["assessment"] == page["assessment"] and res["t_rxn_s"] == t_rxn
    assert res["applicability"].startswith("**Correlation applicability:**")

    assert client.post(f"{V1}/assessment/save",
                       json={"point": body, "reaction_name": "Grignard"}).status_code == 201
    saved = client.get(f"{V1}/results").json()["records"][-1]
    assert saved["reaction"] == "Grignard" and saved["Da_macro"] == res["point"]["Da_macro"]


def test_comparison_page_endpoints_match_the_taipy_page(client, temp_tables):
    from types import SimpleNamespace

    from core.serialize import jsonable

    st = SimpleNamespace(**PARITY["comparison"])
    names = list(st.vc_reactors)
    setup = client.post(f"{V1}/comparison/setup", json={"reactors": names}).json()
    assert setup["feed_pipe_mm"] == st.feed_pipe_mm
    assert setup["fixed"] == st.fixed

    kin = client.get(f"{V1}/kinetics/defaults", params={"reaction": st.vc_reaction}).json()
    assert kin["order"] == st.vc_rxn_order and kin["k"] == st.vc_rxn_k

    comparison = {
        "reactors": names, "reaction_name": st.vc_reaction, "T_coolant_C": st.vc_T_cool,
        "fluid": {"name": st.vc_fluid, "T_C": st.vc_T, "P_atm": st.vc_P},
        "reaction": {"order": st.vc_rxn_order, "k": st.vc_rxn_k, "C0_mol_L": st.vc_rxn_c0,
                     "t_rxn_s": st.vc_rxn_trxn, "dH_kJ_mol": st.vc_rxn_dh},
        "gas": {"present": True, "v_s_m_s": st.vc_vs, "coalescing": True},
        "solids": {"rho_p_kg_m3": st.vc_rho_p, "d50_um": st.vc_d50, "sphericity": st.vc_phi,
                   "loading_g_per_100g": st.vc_x_wt, "zwietering_S": st.vc_szw,
                   "gmb_z": st.vc_gmb_z, "clearance_ratio": st.vc_cd},
        "feed": {"location": "near_impeller", "pipe_id_mm": setup["feed_pipe_mm"]},
    }
    body = {"comparison": comparison,
            "scale_up": {"basis_reactor": st.vc_basis, "parameter": "P_V_W_L",
                         "basis_N_rpm": st.vc_basis_rpm, "basis_V_L": st.vc_basis_vol,
                         "solve_for": "N_rpm", "fixed": setup["fixed"]},
            "feed_schedule": {"basis_reactor": st.vc_feed_basis,
                              "volume_mL": st.vc_feed_volume_mL, "time_h": st.vc_feed_time_hr}}
    res = client.post(f"{V1}/comparison/tables", json=body).json()
    pairs = {"summary": st.vc_summary_df, "detail": st.vc_detail_df, "rpm_ref": st.vc_rpm_ref_df,
             "heat": st.vc_heat_df, "scale": st.vc_scale_df, "scale_full": st.vc_scale_full_df,
             "scale_pct": st.vc_scale_pct_df, "impact": st.vc_impact_df,
             "feed_plan": st.vc_feed_plan_df}
    for key, df in pairs.items():
        assert res[key] == jsonable(df), key
    assert res["status"] == st.vc_status and res["feed_ok"] is False  # the full scenario overflows
    assert {p["label"] for p in res["parameters"]} == set(st.vc_env_params_options)

    saved = client.post(f"{V1}/comparison/save", json=comparison)
    assert saved.status_code == 201 and saved.json() == {"saved": len(names), "count": len(names)}


def test_heat_transfer_endpoints_match_the_taipy_page(client):
    from core.serialize import jsonable

    p = PARITY["heat_transfer"]
    d = client.get(f"{V1}/heat-transfer/defaults/{p['reactor']}").json()
    assert [d["N_rpm"], d["V_L"], d["A_ht_m2"]] == p["defaults"]
    assert client.get(f"{V1}/fluids/thermal", params={"name": "Water"}).json()["cp_J_kgK"] == 4182.0

    res = client.post(f"{V1}/heat-transfer/heat-cool", json=p["cool_body"]).json()
    assert res["correlations"] == jsonable(p["corr_df"])
    assert res["media"] == jsonable(p["htm_compare_df"])
    assert res["summary"] == jsonable(p["summary_df"])
    assert round(res["coefficients"]["U_W_m2K"], 2) == p["U_kpi"]

    res = client.post(f"{V1}/heat-transfer/reaction-profile", json=p["rxn_body"]).json()
    assert res["summary"] == jsonable(p["rxn_summary_df"])

    surf = client.post(f"{V1}/heat-transfer/ua-surface", json=p["sweep_body"]).json()
    assert surf["U_W_m2K"] == p["sweep_U"]
    chart = client.post(f"{V1}/charts/ua-surface", json=p["sweep_body"]).json()
    assert chart["figures"]["U"]["data"][0]["cmin"] == 100.0


def test_bourne_page_endpoints_match_the_taipy_page(client):
    from types import SimpleNamespace

    from core.serialize import jsonable

    st = SimpleNamespace(**PARITY["bourne"])
    responses = {1: (80.0, 90.0, 95.0), 2: (80.0, 90.0, 95.0), 3: (89.0, 90.0, 90.5)}
    kpis = {}
    for n in (1, 2, 3):
        lo, ce, hi = responses[n]
        kpis[f"test{n}"] = [{"name": "Yield", "unit": "%", "low": lo, "centre": ce, "high": hi}]

    req = {"reactor": st.bp_reactor, "fluid": st.bp_fluid, "V_L": st.bp_v_l,
           "fed_batch_volumes_L": [0.08, 0.1], "feed_volume_mL": 50.0, "impeller_ratio": 4.0}
    tables = client.post(f"{V1}/bourne/plan/tables", json=req).json()
    assert tables["test1"] == jsonable(st.bp_t1_hydro_df)
    assert tables["setpoints"] == jsonable(st.bp_t1_adj_result_df)
    assert tables["setpoints_caption"] == st.bp_t1_adj_caption
    operating = ("T (°C)", "N (RPM)", "Fill volume (L)")
    for key in ("test2", "test3"):
        assert all(list(r)[1:4] == list(operating) for r in tables[key])
        assert all(r["T (°C)"] == f"{st.bp_T:g}" and r["N (RPM)"] == tables["test1"][1]["N (RPM)"]
                   for r in tables[key])
    page_only = {k: [{c: v for c, v in r.items() if c not in operating} for r in tables[k]]
                 for k in ("test2", "test3")}
    assert page_only["test2"] == jsonable(st.bp_t2_cond_df)
    assert page_only["test3"] == jsonable(st.bp_t3_cond_df)
    assert tables["reactor_limits"] == jsonable(st.bp_reactor_summary_df)
    assert tables["centre_info"] == st.bp_t1_ctr_info
    summary, detail = tables["test1_summary"], tables["test1_detail"]
    assert list(summary[0]) == ["Condition", "T (°C)", "N (RPM)", "Fill volume (L)", "P/V (W/L)",
                                "EDR ε̄ (W/kg)"]
    assert list(detail[0])[:4] == ["Condition", "T (°C)", "N (RPM)", "Fill volume (L)"]
    for s_row, full, d_row in zip(summary, tables["test1"], detail):
        assert (s_row["N (RPM)"], s_row["EDR ε̄ (W/kg)"]) == (full["N (RPM)"], full["EDR ε̄ (W/kg)"])
        assert d_row["N (RPM)"] == s_row["N (RPM)"] and d_row["Re"] == full["Re"]
    assert {"EDR max ε_max (W/kg)", "Max shear rate (1/s)", "Blend time 95% (s)",
            "Circulation time (s)", "Torque (N·m)"} <= set(detail[0])

    res = client.post(f"{V1}/bourne/assess", json={**req, **kpis}).json()
    assert [t["verdict"] for t in res["tests"]] == [st.bp_t1_verdict, st.bp_t2_verdict,
                                                     st.bp_t3_verdict]
    assert res["tests"][0]["kpis"] == jsonable(st.bp_t1_kpi_result_df)
    assert res["summary"] == st.bp_summary
    assert res["summary"] == "\n".join(["### Decision-tree conclusion", ""]
                                       + ["- " + ln for ln in res["test_lines"]] + ["", res["conclusion"]])
    k1 = res["tests"][0]["kpi_details"][0]
    assert k1["max_change_pct"] == pytest.approx(st.t1_max_pct)
    assert (k1["sensitive"], k1["threshold_pct"], k1["centre"]) == (True, 5.0, 90.0)
    assert res["pm_span"] == pytest.approx(st.range_ratio)

    csv = client.post(f"{V1}/bourne/sensitivity-csv",
                      json={**req, **kpis, "project": {"project_name": "E2E", "step_number": "3"}})
    assert csv.status_code == 200 and csv.headers["content-type"].startswith("text/csv")
    assert csv.content.decode("utf-8") == st.sens_csv
    opts = client.get(f"{V1}/bourne/options").json()
    assert opts["kpi_columns"]["2"] == st.kpi_columns_2
    d = client.get(f"{V1}/bourne/defaults/{st.bp_reactor}").json()
    assert d["V_L"] == pytest.approx(st.default_v_l) and d["centre_rpm"] == pytest.approx(st.default_rpm_center)
    assert d["reactor_limits"] == jsonable(st.bp_reactor_summary_df)
    assert d["V_L_range"][0] < d["V_L"] < d["V_L_range"][1]
    assert d["D_imp_m"] > 0 and d["D_tank_m"] > 0


def test_bourne_needs_the_impeller_diameter_when_the_vessel_has_none(client, monkeypatch):
    from core import services

    name = "TMA EasyMax-102"
    row = services._reactor(name).copy()
    row["D_imp_m"] = float("nan")
    monkeypatch.setattr(services, "_reactor", lambda _name: row)
    assert client.get(f"{V1}/bourne/defaults/{name}").json()["D_imp_m"] is None
    body = {"reactor": name, "V_L": 0.06}
    assert "impeller diameter" in client.post(f"{V1}/bourne/plan/tables", json=body).json()["detail"]
    assert client.post(f"{V1}/bourne/plan/tables", json={**body, "D_imp_m": 0.05}).status_code == 200


def test_sensitivity_page_endpoints_match_the_taipy_page(client):
    from types import SimpleNamespace

    from core.serialize import jsonable

    st = SimpleNamespace(**PARITY["sensitivity"])
    yld = [{"name": "Yield", "unit": "%", "low": 80, "centre": 90, "high": 95}]
    csv = client.post(f"{V1}/bourne/sensitivity-csv", json={
        "reactor": REACTOR, "test1": yld, "test2": yld,
        "project": {"project_name": "E2E", "step_number": "3"}}).content

    imp = client.post(f"{V1}/sensitivity/bourne-import",
                      files={"file": ("bourne.csv", csv, "text/csv")}).json()
    assert imp["status"] == st.bourne_status
    assert imp["meta_caption"] == st.ms_bourne_meta_caption and imp["meta"] == st.ms_bourne_meta
    assert [{"Test": r["test"], "Finding": r["finding"], "Sensitive KPI(s)": r["sensitive_kpis"]}
            for r in imp["findings"]] == st.bourne_findings
    bad = client.post(f"{V1}/sensitivity/bourne-import",
                      files={"file": ("x.csv", b"a,b\n1,2\n", "text/csv")})
    assert bad.status_code == 422 and "Not a Bourne results CSV" in bad.text

    d = client.get(f"{V1}/sensitivity/reaction-defaults", params={"reaction": st.ms_reaction}).json()
    assert (d["order"], d["k"], d["C0_mol_L"], d["dH_kJ_mol"]) == (
        st.ms_rxn_order, st.ms_rxn_k, st.ms_rxn_c0, st.ms_rxn_dh)
    assert d["rho_cp_kJ_m3K"] in (None, st.ms_rho_cp)

    req = {
        "reaction": {"order": st.ms_rxn_order, "k": st.ms_rxn_k, "C0_mol_L": st.ms_rxn_c0,
                     "t_rxn_s": st.ms_rxn_trxn, "dH_kJ_mol": st.ms_rxn_dh},
        "reaction_type": d["reaction_type"],
        "kinetics": st.kinetics,
        "bourne": imp["status"], "bourne_mechanism": imp["mechanism"],
        "bourne_tests_done": imp["tests_done"], "bourne_results": imp["findings"],
        "semi_batch": True, "phases": ["liquid", "gas"], "competing": "yes",
        "c0_heat_mol_L": st.ms_c0_heat, "rho_cp_kJ_m3K": st.ms_rho_cp,
        "screening_vessel": {"reactor": st.ms_da_reactor, "N_rpm": st.ms_da_rpm,
                             "V_L": st.ms_da_vl, "solvent": d["solvent"], "T_C": st.ms_rxn_T},
    }
    page = client.post(f"{V1}/sensitivity/page", json=req).json()
    assert page["steps"] == [getattr(st, f"ms_step{n}_assess") for n in range(6)]
    for key, attr in (("kinetics_md", "ms_kinetics_md"), ("dt_ad_caption", "ms_dt_ad_caption"),
                      ("da_caption", "ms_da_caption"), ("trxn_caption", "ms_trxn_caption"),
                      ("summary_note", "ms_summary_note"), ("verdict", "ms_verdict"),
                      ("ready", "ms_ready"), ("show_dh_action", "ms_show_dh_action")):
        assert page[key] == getattr(st, attr), key
    assert page["da_caption"]
    assert page["findings"] == jsonable(st.ms_findings_df)
    assert page["next_steps"] == jsonable(st.ms_nextsteps_df)
    from core.messages import icon
    assert [{"Sensitivity Type": f["area"], "Finding": f"{icon(f['kind'])} {f['status']} - {f['detail']}"}
            for f in page["insights"]] == page["findings"]
    assert [{"Area": a["area"], "Recommended action": a["action"]} for a in page["actions"]] == page["next_steps"]
    assert page["verdict"].startswith(icon(page["verdict_kind"]))
    full = client.post(f"{V1}/sensitivity/assess", json=req).json()
    assert page["damkohler"] == full["damkohler"] and page["damkohler"]["Da_macro"] > 0
    assert page["t_rxn_s"] == pytest.approx(full["kinetics"]["t_rxn_s"])

    opts = client.get(f"{V1}/sensitivity/options").json()
    assert sorted(opts["dh_references"]) == st.dh_ref_options
    pdf = client.post(f"{V1}/reports/sensitivity", json={
        "protocol": req, "reaction_name": st.ms_reaction, "bourne_meta": imp["meta"]})
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_vessel_import_preview_and_apply(client, temp_tables, token):
    df = repos.reactors.load()
    csv = df.head(1).assign(owner="API test owner").to_csv(index=False).encode()
    files = {"file": ("v.csv", csv, "text/csv")}
    changes = client.post(f"{V1}/vessels/import/preview", files=files).json()
    owner = [c for c in changes if "API test owner" in json.dumps(c)]
    assert owner
    res = client.post(f"{V1}/vessels/import/apply", files=files,
                      data={"accept": json.dumps([owner[0]["id"]])}, headers=token)
    assert res.status_code == 200 and res.json()["applied"] == 1
    assert repos.reactors.load().iloc[0]["owner"] == "API test owner"


def test_upload_limits(client, temp_tables, token, monkeypatch):
    import api.routers.databases as dbr

    monkeypatch.setattr(dbr, "MAX_UPLOAD_BYTES", 10)
    files = {"file": ("p.csv", b"particle_name\n" + b"x" * 50, "text/csv")}
    assert client.put(f"{V1}/particles/import", files=files, headers=token).status_code == 413


# --- errors, media, static --------------------------------------------------
def test_unexpected_errors_hide_details(client, monkeypatch):
    def boom(_req):
        raise RuntimeError("secret internals")

    monkeypatch.setattr(sv, "evaluate", boom)
    res = client.post(f"{V1}/assessment/point", json=_json(contracts._va_request()))
    assert res.status_code == 500 and "secret" not in res.text


def test_validation_and_lookup_errors(client):
    assert client.post(f"{V1}/assessment/point",
                       json={"reactor": REACTOR, "N_rpm": -1, "V_L": 1}).status_code == 422
    assert client.post(f"{V1}/assessment/point",
                       json={"reactor": "Nope", "N_rpm": 100, "V_L": 1}).status_code == 404
    assert client.post(f"{V1}/units/convert", json={"property": "Pressure", "from_unit": "x",
                                                    "value": 1}).status_code == 404


def test_vessel_media_schematic_and_static_files(client):
    media = client.get(f"{V1}/media/vessels/{REACTOR}").json()
    assert media["kind"] in ("3d", "image")
    static = client.get(media["url"])
    assert static.status_code == 200 and "max-age" in static.headers["cache-control"]
    index = client.get(f"{V1}/media/vessels").json()
    assert index[REACTOR] == media
    names = {r["reactor_name"] for r in client.get(f"{V1}/vessels").json()["records"]}
    assert set(index) <= names and all(m["url"] for m in index.values())
    png = client.get(f"{V1}/media/vessels/{REACTOR}/schematic.png", params={"fill_L": 0.1})
    assert png.status_code == 200 and png.content.startswith(b"\x89PNG")
    fill = client.get(f"{V1}/media/vessels/{REACTOR}/fill", params={"fill_L": 0.1}).json()
    assert fill["total_L"] > 0 and fill["level_mm"] is not None
    for path in ("/vimages/../data/reactors.csv", "/vimages/%2e%2e/data/reactors.csv",
                 "/vassets/../app.py"):
        assert client.get(path).status_code == 404


def test_media_url_changes_when_the_file_does(tmp_path, monkeypatch):
    """Static files are cached for a day, so an edited model must get a new URL."""
    import os

    from core import media

    monkeypatch.setattr(media, "IMAGES_ROOT", tmp_path.resolve())
    model = tmp_path.resolve() / "reactors" / "RX-900_3d.glb"
    model.parent.mkdir()
    model.write_bytes(b"glTF")
    os.utime(model, (1_000, 1_000))
    before = media.static_url(model)
    os.utime(model, (2_000, 2_000))
    after = media.static_url(model)
    assert before == "/vimages/reactors/RX-900_3d.glb?v=1000" and after.endswith("?v=2000")


def test_reference_endpoints(client):
    eq = client.get(f"{V1}/equations").json()
    entries = [e for sec in eq["sections"] for e in sec["entries"]]
    assert len(eq["sections"]) >= 10 and len(entries) >= 40
    ids = [e["id"] for e in entries]
    assert len(ids) == len(set(ids))
    assert all(e["equation"] or e["body"] for e in entries)
    assert all("$$" not in (e["equation"] or "") for e in entries)
    assert all(e["sources"] for e in entries if e["equation"])
    titles = [e["title"] for e in entries]
    assert len(titles) == len(set(titles)), "duplicate entries"
    # x_s^p stacks the exponent over the subscript in KaTeX; the source writes {x_s}^p.
    stacked = re.compile(r"[A-Za-z]_(\{[^}]*\}|[A-Za-z0-9])\^")
    assert not any(stacked.search((e["equation"] or "") + e["body"]) for e in entries)
    assert "Pressure" in client.get(f"{V1}/units").json()["properties"]
    o = client.get(f"{V1}/options").json()
    assert REACTOR in o["reactors"] and o["enums"]["CorrSource"]
    assert client.get(f"{V1}/health").json() == {"status": "ok"}
    assert client.get("/favicon.ico").headers["content-type"] == "image/png"


def test_root_redirects_to_docs_until_the_web_app_is_built(monkeypatch, tmp_path):
    monkeypatch.setattr(api_main, "WEB_DIST", tmp_path / "missing")
    root = TestClient(api_main.create_app()).get("/", follow_redirects=False)
    assert root.status_code == 307 and root.headers["location"] == f"{V1}/docs"


def test_built_web_app_is_served_with_client_side_routes(monkeypatch, tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<div id=root></div>")
    (tmp_path / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setattr(api_main, "WEB_DIST", tmp_path)
    web = TestClient(api_main.create_app())
    assert web.get("/", follow_redirects=False).headers["location"] == "/app/"
    for path in ("/app", "/app/", "/app/unit-converter", "/app/equations-reference",
                 "/app/particles", "/app/reactions", "/app/fluids", "/app/vessels",
                 "/app/recorded-results", "/app/crystallization-sensitivity",
                 "/app/vessel-assessment", "/app/vessel-comparison", "/app/heat-transfer",
                 "/app/bourne-protocol", "/app/reaction-sensitivity",
                 "/app/mixing-sensitivity-analysis"):
        res = web.get(path)
        assert res.status_code == 200 and "<div id=root>" in res.text, path
    assert web.get("/app/assets/app.js").text == "console.log(1)"
    assert web.get("/app/assets/missing.js").status_code == 404


def test_icons_are_small_pngs(client):
    res = client.get(f"{V1}/media/icons/Unit_Converter", params={"px": 96})
    assert res.status_code == 200 and res.content.startswith(b"\x89PNG")
    assert len(res.content) < 50_000 and "max-age" in res.headers["cache-control"]
    assert client.get(f"{V1}/media/icons/logo", params={"px": 48}).status_code == 200
    assert client.get(f"{V1}/media/icons/Nope").status_code == 404
    assert client.get(f"{V1}/media/icons/..%2F..%2Fapp").status_code == 404
    assert client.get(f"{V1}/media/icons/logo", params={"px": 5000}).status_code == 422


def test_slow_results_are_cached_until_the_data_changes(client, monkeypatch):
    from reports import charts as charts_mod

    calls = []
    real = charts_mod.render_chart
    monkeypatch.setattr(charts_mod, "render_chart",
                        lambda kind, payload: calls.append(kind) or real(kind, payload))
    version = {"v": 1}
    monkeypatch.setattr(api_cache, "data_version", lambda: (version["v"],))
    body = {"name": "Water", "T_C": 40}
    first = client.post(f"{V1}/charts/solvent-properties", json=body).json()
    assert client.post(f"{V1}/charts/solvent-properties", json=body).json() == first
    assert calls == ["solvent-properties"]
    version["v"] = 2
    client.post(f"{V1}/charts/solvent-properties", json=body)
    assert len(calls) == 2
    assert client.post(f"{V1}/charts/solvent-properties", json={"name": "Nope"}).status_code == 404
    assert client.post(f"{V1}/charts/solvent-properties", json={"name": "Nope"}).status_code == 404
    assert len(calls) == 4, "errors must not be cached"


# --- OpenAPI snapshot -------------------------------------------------------
def test_openapi_snapshot_is_current(client):
    """api/openapi.json is what the React types are generated from; regenerate with
    ``python scripts/export_openapi.py`` after changing a route or contract."""
    current = client.get(f"{V1}/openapi.json").json()
    committed = json.loads((ROOT / "api" / "openapi.json").read_text())
    assert current == committed, "OpenAPI changed: run python scripts/export_openapi.py"


def test_cors_is_off_unless_configured(monkeypatch):
    monkeypatch.delenv(api_main.CORS_ENV, raising=False)
    plain = TestClient(api_main.create_app())
    assert "access-control-allow-origin" not in plain.get(
        f"{V1}/health", headers={"Origin": "http://evil.example"}).headers
    monkeypatch.setenv(api_main.CORS_ENV, "http://localhost:5173")
    cors = TestClient(api_main.create_app())
    res = cors.get(f"{V1}/health", headers={"Origin": "http://localhost:5173"})
    assert res.headers["access-control-allow-origin"] == "http://localhost:5173"


# --- database write hardening -------------------------------------------------
def test_table_search_treats_the_query_as_plain_text(client, temp_tables):
    for q in ("(", "*", "[", "pbt (4"):
        assert client.get(f"{V1}/vessels", params={"q": q}).status_code == 200
    bogus = client.get(f"{V1}/vessels", params={"q": "5", "field": "bogus", "op": ">"})
    assert bogus.status_code == 422 and "bogus" in bogus.json()["detail"]


def test_vessel_edits_are_validated(client, temp_tables, token):
    name, other = "TMA EasyMax-102", "TMA 15 L Buchi"
    for changes in ({"D_tank_m": -5}, {"D_tank_m": "abc"}, {"reactor_name": other},
                    {"reactor_name": ""}, {"reactor_id": ""}, {"impeller_count": "inf"}):
        res = client.patch(f"{V1}/vessels/{name}", json=changes, headers=token)
        assert res.status_code == 422, changes
    assert client.patch(f"{V1}/vessels/{name}", json={"location": "Lab 2", "notes": "inf"},
                        headers=token).json()["location"] == "Lab 2"
    for data in ({"reactor_name": "New", "typo_column": 1}, {"reactor_name": "New", "owner": {"a": 1}},
                 {"reactor_name": "New", "reactor_id": "RX-001"}):
        assert client.post(f"{V1}/vessels", json=data, headers=token).status_code == 422, data


def test_concurrent_edits_all_persist(client, temp_tables, token):
    from concurrent.futures import ThreadPoolExecutor

    names = client.get(f"{V1}/vessels/names").json()[:12]
    with ThreadPoolExecutor(len(names)) as pool:
        codes = list(pool.map(lambda n: client.patch(
            f"{V1}/vessels/{n}", json={"location": "CONCURRENT"}, headers=token).status_code, names))
    assert set(codes) == {200}
    saved = {r["reactor_name"]: r["location"] for r in client.get(f"{V1}/vessels").json()["records"]}
    assert all(saved[n] == "CONCURRENT" for n in names)


def test_table_import_rejects_other_files_and_keeps_a_backup(client, temp_tables, token):
    before = client.get(f"{V1}/reactions/names").json()
    for raw in (b"a,b\n1,2\n", b"reaction_name,k_value\n", b"reaction_name\nA\nA\n"):
        res = client.put(f"{V1}/reactions/import", files={"file": ("x.csv", raw)}, headers=token)
        assert res.status_code == 422, raw
    assert client.get(f"{V1}/reactions/names").json() == before
    good = client.get(f"{V1}/reactions/export").content
    assert client.put(f"{V1}/reactions/import", files={"file": ("x.csv", good)},
                      headers=token).json() == {"count": len(before)}
    assert client.get(f"{V1}/reactions/export").content == good  # export -> import is lossless
    assert list((repos.reactions.path.parent / "bkp").glob("reactions_*.csv"))


def test_text_that_looks_like_a_missing_value_is_kept(client, temp_tables, token):
    res = client.post(f"{V1}/reactions", json={"reaction_name": "NA", "k_value": 1, "order": "n/a"},
                      headers=token)
    assert res.status_code == 201
    assert client.get(f"{V1}/reactions/NA").json()["order"] == "n/a"


def test_results_are_kept_per_session_in_memory_and_exported_formula_safe(client):
    mine, other = {"X-Session-Id": "tab-1"}, {"X-Session-Id": "tab-2"}
    assert client.post(f"{V1}/results", json=[{"reactor": '=HYPERLINK("http://x","y")'}],
                       headers=mine).json() == {"count": 1}
    assert client.get(f"{V1}/results", headers=other).json()["count"] == 0
    assert "'=HYPERLINK" in client.get(f"{V1}/results/export", headers=mine).content.decode("utf-8-sig")
    assert client.delete(f"{V1}/results", headers=mine).status_code == 204
    assert client.get(f"{V1}/results", headers=mine).json()["count"] == 0
    assert not hasattr(repos.results, "path")  # nothing is written to disk


def test_windows_excel_csv_uploads_are_decoded():
    from core import tables

    for enc in ("cp1252", "mac_roman", "utf-8-sig"):
        df = tables.read_upload_csv("name,note\nA,35°C é µm\n".encode(enc))
        assert df.loc[0, "note"] == "35°C é µm", enc


def test_comparison_report_includes_the_scale_up_match():
    from reports import service

    par = PARITY["comparison"]
    req = s.ComparisonRequest.model_validate({**REQUESTS["vc_report"], "scale_up": {
        "basis_reactor": par["vc_basis"], "parameter": "P_V_W_L", "basis_N_rpm": par["vc_basis_rpm"],
        "basis_V_L": par["vc_basis_vol"]}})
    snap = service.comparison_snapshot(req)
    assert snap["scale_param"] == "P/V (W/L)"
    assert [r["Role"] for r in snap["scaling_results"]] == ["Basis", "Target", "Target", "Target"]
