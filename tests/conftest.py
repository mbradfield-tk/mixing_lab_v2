import pandas as pd, pytest
from core import records
from core import repositories as repos

@pytest.fixture(autouse=True)
def old_rb01(tmp_path, monkeypatch):
    df = pd.read_csv(records.REACTORS_CSV)
    df.loc[df.reactor_name == "Cambrex R-B01", "V_L_max"] = 1932.0
    p = tmp_path / "reactors_probe.csv"
    df.to_csv(p, index=False)
    monkeypatch.setattr(records, "REACTORS_CSV", p)
