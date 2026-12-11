"""Database repositories: validated CRUD over the CSV tables, with the write policy.

Each method takes the caller's working frame (usually a fresh
:meth:`Repository.load` in an API handler), applies one change, persists it
atomically and returns the new frame. Writes call :func:`core.auth.authorize`
(``PermissionError``); invalid input raises ``ValueError`` with a readable message;
unknown names raise ``LookupError``. Swapping CSV for a database only touches
this module and :mod:`core.csv_store`.
"""
from __future__ import annotations

import math
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Annotated

import pandas as pd
from pydantic import BaseModel, TypeAdapter, ValidationError

from core import tables
from core import vessel_import as vimport
from core.auth import Principal, authorize
from core.csv_store import fresh_csv, save_csv, table_lock
from core.records import DATA_DIR
from core.schemas import (
    RESULT_COLUMNS, FluidRecord, ParticleRecord, ReactionRecord, ReactorRecord, RecordedResult,
    validation_message,
)
from utils.solvent_properties import is_known_solvent


@dataclass
class Repository:
    table: str
    path: Path
    columns: list[str]
    name_col: str
    label: str
    record: type[BaseModel] | None = None
    normalize: Callable[[pd.DataFrame], pd.DataFrame] | None = None
    reserved: Callable[[str], str | None] | None = None

    # --- reads -----------------------------------------------------------
    def load(self) -> pd.DataFrame:
        df = tables.load_csv(self.path, self.columns)
        return self.normalize(df) if self.normalize else df

    def shared(self) -> pd.DataFrame:
        """mtime-cached frame shared across sessions — READ-ONLY."""
        return fresh_csv(self.path, [self.name_col])

    def names(self, df: pd.DataFrame | None = None) -> list[str]:
        df = self.load() if df is None else df
        if self.name_col not in df.columns:
            return []
        return df[self.name_col].dropna().astype(str).tolist()

    def index_of(self, df: pd.DataFrame, name: str) -> int:
        hits = df.index[df[self.name_col].astype(str) == str(name)]
        if len(hits) == 0:
            raise LookupError(f"Unknown {self.label} '{name}'.")
        return int(hits[0])

    def get(self, name: str, df: pd.DataFrame | None = None) -> dict:
        df = self.load() if df is None else df
        return df.loc[self.index_of(df, name)].to_dict()

    def search(self, df: pd.DataFrame, query: str, columns: list[str] | None = None,
               op: str = tables.SEARCH_CONTAINS) -> tuple[pd.DataFrame, str]:
        return tables.search(df, query, columns, op, noun=f"{self.label}s")

    # --- writes ----------------------------------------------------------
    def save(self, df: pd.DataFrame, principal: Principal) -> pd.DataFrame:
        authorize(principal, self.table)
        df = tables.reset(df)
        save_csv(df, self.path)
        return df

    def validate(self, data: dict) -> dict:
        """Record dict (CSV columns) for ``data``; ``ValueError`` when invalid."""
        if self.record is None:
            return dict(data)
        try:
            return self.record.model_validate(data).model_dump(by_alias=True)
        except ValidationError as exc:
            raise ValueError(validation_message(exc)) from None

    def check_values(self, df: pd.DataFrame, values: dict) -> None:
        """``ValueError`` unless every value in ``values`` {column: value} is storable:
        a known column, a scalar, finite where numeric, and valid for the record's field."""
        known = list(df.columns) or self.columns
        unknown = [c for c in values if c not in known]
        if unknown:
            raise ValueError(f"Unknown column(s): {', '.join(unknown)}")
        fields = {}
        for field_name, info in (self.record.model_fields if self.record else {}).items():
            fields[info.alias or field_name] = info
        for col, value in values.items():
            label = tables.friendly(col)
            if isinstance(value, (dict, list, tuple, set)):
                raise ValueError(f"{label}: enter a single value.")
            blank = value is None or (isinstance(value, str) and not value.strip())
            info = fields.get(col)
            if blank:
                if info is not None and info.is_required():
                    raise ValueError(f"{label}: a value is required.")
                continue
            # Numbers, and text going into a numeric column ("inf"), must be finite; free text
            # such as a note reading "inf" is left alone.
            numeric_col = col in df.columns and pd.api.types.is_numeric_dtype(df[col].dtype)
            if isinstance(value, (int, float)) or numeric_col:
                try:
                    number = float(value)
                except (TypeError, ValueError):
                    number = 0.0
                if not math.isfinite(number):
                    raise ValueError(f"{label}: enter a finite number.")
            if info is not None:
                annotation = Annotated[(info.annotation, *info.metadata)] if info.metadata \
                    else info.annotation
                try:
                    TypeAdapter(annotation).validate_python(value)
                except ValidationError as exc:
                    msg = str(exc.errors()[0].get("msg", "invalid value"))
                    raise ValueError(f"{label}: {msg.removeprefix('Value error, ')}") from None

    def create(self, df: pd.DataFrame, data: dict, principal: Principal) -> pd.DataFrame:
        authorize(principal, self.table)
        name = str(data.get(self.name_col) or "").strip()
        if not name:
            raise ValueError(f"Enter a {self.label} name.")
        self.check_values(df, data)
        if self.reserved and (msg := self.reserved(name)):
            raise ValueError(msg)
        if tables.name_taken(df, self.name_col, name):
            raise ValueError(f"A {self.label} named '{name}' already exists.")
        row = self.validate({**data, self.name_col: name})
        return self.save(pd.concat([df, pd.DataFrame([row])], ignore_index=True), principal)

    def edit(self, df: pd.DataFrame, payload: dict, principal: Principal) -> pd.DataFrame:
        """Inline cell edit ``{"index", "col", "value"}`` (index = row position)."""
        authorize(principal, self.table)
        return self.save(tables.apply_edit(df.copy(), payload), principal)

    def update(self, df: pd.DataFrame, name: str, changes: dict,
               principal: Principal) -> pd.DataFrame:
        """Set several columns of the row named ``name``."""
        authorize(principal, self.table)
        self.check_values(df, changes)
        idx = self.index_of(df, name)
        if self.name_col in changes:
            new_name = str(changes[self.name_col]).strip()
            others = df.drop(index=idx)
            if new_name.lower() != str(name).strip().lower() and tables.name_taken(
                    others, self.name_col, new_name):
                raise ValueError(f"A {self.label} named '{new_name}' already exists.")
            if self.reserved and (msg := self.reserved(new_name)):
                raise ValueError(msg)
            changes = {**changes, self.name_col: new_name}
        out = df.copy()
        for col, value in changes.items():
            out = tables.apply_edit(out, {"index": idx, "col": col, "value": value})
        return self.save(out, principal)

    def delete(self, df: pd.DataFrame, payload: dict, principal: Principal) -> pd.DataFrame:
        authorize(principal, self.table)
        return self.save(tables.delete_row(df.copy(), payload), principal)

    def add_blank(self, df: pd.DataFrame, principal: Principal,
                  values: dict | None = None) -> pd.DataFrame:
        """Append a blank row (0.0 numeric / "" text), with ``values`` preset."""
        authorize(principal, self.table)
        out = tables.add_blank(df.copy(), list(df.columns) or self.columns)
        for col, value in (values or {}).items():
            out.loc[out.index[-1], col] = value
        return self.save(out, principal)

    def backup(self) -> Path | None:
        """Copy the current file to ``<data>/bkp/<table>_<timestamp>.csv``; None if absent."""
        if not self.path.exists():
            return None
        target = self.path.parent / "bkp" / f"{self.path.stem}_{datetime.now():%Y%m%d_%H%M%S}.csv"
        target.parent.mkdir(exist_ok=True)
        shutil.copy2(self.path, target)
        return target

    def replace(self, new_df: pd.DataFrame, principal: Principal) -> pd.DataFrame:
        """Replace the whole table (CSV import), keeping a backup of the old file.

        The upload must look like this table: the name column, no unknown columns, at
        least one named row and no duplicate names.
        """
        authorize(principal, self.table)
        df = tables.reset(new_df)
        if self.name_col not in df.columns:
            raise ValueError(f"The file has no '{self.name_col}' column, so it is not a "
                             f"{self.label} table.")
        allowed = set(self.columns) | set(self.load().columns)
        unknown = [c for c in df.columns if c not in allowed]
        if unknown:
            raise ValueError(f"Unknown column(s) in the file: {', '.join(map(str, unknown))}")
        names = df[self.name_col].dropna().astype(str).str.strip()
        names = names[names != ""]
        if names.empty:
            raise ValueError(f"The file has no {self.label} rows.")
        if len(names) != len(df):
            raise ValueError(f"Every row needs a {self.label} name.")
        df[self.name_col] = names  # stored without padding, so lookups by name match
        duplicates = sorted(set(names[names.str.lower().duplicated()]))
        if duplicates:
            raise ValueError(f"Duplicate {self.label} name(s): {', '.join(duplicates)}")
        self.backup()
        return self.save(self.normalize(df) if self.normalize else df, principal)


def normalize_reactions(df: pd.DataFrame) -> pd.DataFrame:
    """Ensure imported/legacy reaction data has a normalized ``class`` flag (yes/no)."""
    result = df.copy()
    if "class" not in result.columns:
        insert_at = result.columns.get_loc("notes") if "notes" in result else len(result.columns)
        result.insert(insert_at, "class", "no")
    result["class"] = (result["class"].fillna("no").astype(str).str.strip().str.lower()
                       .replace({"": "no"}))
    return result


class ReactorRepository(Repository):
    """Vessels keep generated ``reactor_id`` / ``search_name`` columns in step."""

    def load(self) -> pd.DataFrame:
        """Load, assigning IDs / search names to rows added by editing the CSV directly."""
        with table_lock:
            df = super().load()
            out, assigned = vimport.assign_missing_reactor_ids(df)
            out = vimport.fill_missing_search_names(out)
            # A row with nothing to build a search name from stays blank: not a change.
            before = df["search_name"].fillna("").astype(str) if "search_name" in df else None
            changed = before is None or not out["search_name"].fillna("").astype(str).equals(before)
            if assigned or changed:
                out = tables.reset(out)
                save_csv(out, self.path)
            return out

    GENERATED = ("reactor_id", "search_name")

    def _no_generated(self, values: dict) -> None:
        given = [c for c in self.GENERATED if c in values]
        if given:
            raise ValueError(f"{', '.join(given)} is generated by the app and cannot be set.")

    def create(self, df, data, principal):
        self._no_generated(data)
        out, _ = vimport.assign_missing_reactor_ids(super().create(df, data, principal))
        return self.save(vimport.fill_missing_search_names(out), principal)

    def edit(self, df, payload, principal):
        authorize(principal, self.table)
        out = vimport.refresh_search_names(tables.apply_edit(df.copy(), payload))
        return self.save(out, principal)

    def update(self, df, name, changes, principal):
        self._no_generated(changes)
        out = super().update(df, name, changes, principal)
        return self.save(vimport.refresh_search_names(out), principal)

    def add_blank(self, df, principal, values=None):
        authorize(principal, self.table)
        out, _ = vimport.assign_missing_reactor_ids(
            tables.add_blank(df.copy(), list(df.columns) or self.columns))
        return self.save(vimport.refresh_search_names(out), principal)

    def import_changes(self, df: pd.DataFrame, new_df: pd.DataFrame) -> list[dict]:
        """Reviewable per-field changes of an uploaded vessel table (merge, not replace)."""
        return vimport.build_import_changes(df, new_df, label=tables.friendly)

    def apply_import(self, working: pd.DataFrame,
                     principal: Principal) -> tuple[pd.DataFrame, int]:
        """Persist an import's working frame; (frame, number of new reactor IDs)."""
        authorize(principal, self.table)
        out, assigned = vimport.assign_missing_reactor_ids(working)
        # Renames / owner changes in the import must reach the search names too.
        return self.save(vimport.refresh_search_names(out), principal), assigned


class SessionResults:
    """Saved assessment results, kept in memory for the browser session that saved them.

    Nothing is written to disk: a session's results disappear when it has been idle for
    ``IDLE_S`` or when the server stops. Sessions are identified by the ``X-Session-Id`` the
    web app sends (one per browser tab).
    """

    IDLE_S = 12 * 3600
    MAX_SESSIONS = 200
    MAX_ROWS = 5000

    def __init__(self, columns: list[str], record: type[BaseModel]):
        self.columns, self.record = columns, record
        self._lock = threading.Lock()
        self._sessions: dict[str, tuple[float, pd.DataFrame]] = {}

    def _empty(self) -> pd.DataFrame:
        return pd.DataFrame(columns=self.columns)

    def _prune(self, now: float) -> None:
        stale = [k for k, (seen, _df) in self._sessions.items() if now - seen > self.IDLE_S]
        for key in stale:
            del self._sessions[key]
        while len(self._sessions) >= self.MAX_SESSIONS:  # drop the least recently used
            del self._sessions[min(self._sessions, key=lambda k: self._sessions[k][0])]

    def load(self, session: str) -> pd.DataFrame:
        with self._lock:
            now = time.monotonic()
            entry = self._sessions.get(session)
            if entry is None:
                return self._empty()
            self._sessions[session] = (now, entry[1])
            return entry[1].copy()

    def validate(self, data: dict) -> dict:
        try:
            return self.record.model_validate(data).model_dump(by_alias=True)
        except ValidationError as exc:
            raise ValueError(validation_message(exc)) from None

    def append(self, rows: list[dict], session: str) -> int:
        """Validate and add results to the session; returns its record count."""
        new = pd.DataFrame([self.validate(r) for r in rows], columns=self.columns)
        with self._lock:
            now = time.monotonic()
            self._prune(now)
            old = self._sessions.get(session, (now, self._empty()))[1]
            if len(old) + len(new) > self.MAX_ROWS:
                raise ValueError(f"A session holds at most {self.MAX_ROWS} results - export and "
                                 "clear them first.")
            df = new if old.empty else pd.concat([old, new], ignore_index=True)
            self._sessions[session] = (now, df)
            return len(df)

    def clear(self, session: str) -> None:
        with self._lock:
            self._sessions.pop(session, None)


def filter_results(df: pd.DataFrame, reactors=None, reactions=None, fluids=None) -> pd.DataFrame:
    out = df
    for col, sel in (("reactor", reactors), ("reaction", reactions), ("fluid", fluids)):
        if sel and col in out.columns:
            out = out[out[col].astype(str).isin([str(s) for s in sel])]
    return out


def result_counts(df: pd.DataFrame) -> tuple[int, int, int]:
    """(reaction-limited, potentially sensitive, mixing-sensitive/limited) records."""
    if "Assessment" not in df.columns or df.empty:
        return 0, 0, 0
    a = df["Assessment"].astype(str)
    limited = a.str.contains("mixing-limited|Mixing-sensitive", case=False)
    potential = ~limited & a.str.contains("Potentially sensitive", case=False)
    n_limited, n_potential = int(limited.sum()), int(potential.sum())
    return len(a) - n_limited - n_potential, n_potential, n_limited


def _library_solvent(name: str) -> str | None:
    if is_known_solvent(name):
        return f"'{name}' is already in the solvent library — no need to add it."
    return None


PARTICLE_COLUMNS = ["particle_name", "rho_p_kg_m3", "d10_um", "d50_um", "d90_um",
                    "shape_description", "shape_factor", "notes"]
REACTION_COLUMNS = ["reaction_name", "type", "order", "k_value", "k_units", "C0_mol_L",
                    "t_rxn_s", "T_C", "solvent", "delta_H_kJ_mol", "class", "notes",
                    "reaction_scheme"]
FLUID_COLUMNS = ["fluid_name", "rho_kg_m3", "mu_Pa_s", "D_mol_m2_s", "surface_tension_N_m",
                 "notes", "Cp_J_per_kgK", "k_W_per_mK", "hsp_d", "hsp_p", "hsp_h", "smiles"]

reactors = ReactorRepository("reactors", DATA_DIR / "reactors.csv", ["reactor_name"],
                             "reactor_name", "vessel", ReactorRecord)
reactions = Repository("reactions", DATA_DIR / "reactions.csv", REACTION_COLUMNS,
                       "reaction_name", "reaction", ReactionRecord,
                       normalize=normalize_reactions)
particles = Repository("particles", DATA_DIR / "particles.csv", PARTICLE_COLUMNS,
                       "particle_name", "particle", ParticleRecord)
fluids = Repository("fluids", DATA_DIR / "fluids.csv", FLUID_COLUMNS, "fluid_name",
                    "custom fluid", FluidRecord, reserved=_library_solvent)
results = SessionResults(RESULT_COLUMNS, RecordedResult)

REPOSITORIES = {r.table: r for r in (reactors, reactions, particles, fluids)}
