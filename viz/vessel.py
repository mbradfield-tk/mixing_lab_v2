"""Operating-envelope and response-surface figures (Vessel Assessment / Comparison)."""
from __future__ import annotations

import numpy as np
import plotly.graph_objects as go
from plotly.subplots import make_subplots

from core.schemas import KLA_LABELS
from viz import theme

DA_THRESHOLDS = theme.DA_THRESHOLDS
# Damköhler numbers: log axes with the 0.1 / 1 regime thresholds.
LOG_PARAMS = frozenset({"Da_macro", "Da_micro", "Da_meso", "Da_GL", "Da_SL"})
# Panel note when a parameter has no valid point in the plotted window.
NOT_APPLICABLE = {
    "kLa_drawdown (1/s)": "No gas drawdown in this window<br>(headspace gas only, N ≥ N_min)",
}
PALETTE = theme.SERIES
# Stirred-tank flow regimes: laminar below Re = 10, turbulent above Re = 10^4.
RE_TRANSITIONS = ((10.0, "Laminar → transitional (Re = 10)", theme.BLUE),
                  (1e4, "Transitional → turbulent (Re = 10⁴)", theme.CAUTION))


def re_regime(re_value: float) -> str:
    if re_value < RE_TRANSITIONS[0][0]:
        return "laminar"
    return "transitional" if re_value < RE_TRANSITIONS[1][0] else "turbulent"


def _surface_title(p: str, zp) -> str:
    """Subplot title; the Re panel also names the flow regime(s) it spans."""
    if p != "Re":
        return KLA_LABELS.get(p, p)
    lo, hi = re_regime(float(np.nanmin(zp))), re_regime(float(np.nanmax(zp)))
    return f"Re ({lo})" if lo == hi else f"Re ({lo} → {hi})"
DISPLAY_NAMES = {
    "Da_macro": "Macromixing (Da_macro)",
    "Da_micro": "Micromixing (Da_micro)",
    "Da_meso": "Mesomixing (Da_meso)",
    "Da_GL": "Gas–liquid transfer (Da_GL)",
    "Da_SL": "Solid–liquid transfer (Da_SL)",
    "Q_gen/Q_cool (%)": "Heat capacity (Q_gen/Q_cool %)",
    **KLA_LABELS,
}


def display_name(p: str) -> str:
    return DISPLAY_NAMES.get(p, p)


def _grid(n: int, max_cols: int) -> tuple[int, int, list[tuple[int, int]]]:
    cols = min(max_cols, n)
    rows = int(np.ceil(n / cols))
    return rows, cols, [(i // cols + 1, i % cols + 1) for i in range(n)]


def _thresholds(fig: go.Figure, r: int, c: int) -> None:
    for thr, col_ in DA_THRESHOLDS:
        fig.add_hline(y=thr, line={"dash": "dash", "color": col_, "width": theme.LINE_WIDTH}, row=r, col=c)


def assessment_envelope(n_rpm, curves_hi: dict, curves_lo: dict, v_min: float, v_max: float,
                        params: list[str], op_rpm: float, op_values: dict,
                        log_params=(), bands: dict | None = None) -> tuple[go.Figure, int]:
    """(figure, subplot rows): per-parameter RPM sweeps bounded by V_max (solid) and
    V_min (dotted), the region between shaded, and the operating point starred.
    ``bands`` maps a parameter to the (lower, upper) curves to shade instead, for
    parameters whose range is not bounded by the V_max / V_min curves."""
    bands = bands or {}
    n = len(params)
    rows, cols, positions = _grid(n, 3)
    # Inter-row gap must fit the lower row's x title and the next row's subplot title.
    vspace = min(0.22, 0.6 / max(rows - 1, 1))
    fig = make_subplots(rows=rows, cols=cols, subplot_titles=[KLA_LABELS.get(p, p) for p in params],
                        vertical_spacing=vspace, horizontal_spacing=0.08)
    for p, (r, c) in zip(params, positions):
        first = (p == params[0])
        y_hi, y_lo = curves_hi[p], curves_lo[p]
        band_lo, band_hi = bands.get(p, (y_lo, y_hi))
        # Shade only where both bounds exist (e.g. the drawdown kLa above N_min).
        both = np.isfinite(band_hi) & np.isfinite(band_lo)
        if not (np.isfinite(y_hi).any() or np.isfinite(y_lo).any()):
            fig.add_annotation(text=NOT_APPLICABLE.get(p, "Not available in this window"),
                               showarrow=False, xref="x domain", yref="y domain", x=0.5, y=0.5,
                               font={"color": theme.SLATE}, row=r, col=c)
        fig.add_trace(go.Scatter(
            x=np.concatenate([n_rpm[both], n_rpm[both][::-1]]),
            y=np.concatenate([band_hi[both], band_lo[both][::-1]]),
            fill="toself", fillcolor="rgba(147,157,183,0.25)",
            line={"width": 0}, hoverinfo="skip", showlegend=False), row=r, col=c)
        fig.add_trace(go.Scatter(
            x=n_rpm, y=y_hi, mode="lines", line={"width": theme.LINE_WIDTH, "color": theme.SLATE},
            name=f"V_max = {v_max:.3g} L", legendgroup="vmax",
            showlegend=first), row=r, col=c)
        fig.add_trace(go.Scatter(
            x=n_rpm, y=y_lo, mode="lines",
            line={"width": theme.LINE_WIDTH, "color": theme.SLATE, "dash": "dot"},
            name=f"V_min = {v_min:.3g} L", legendgroup="vmin",
            showlegend=first), row=r, col=c)
        y_op = op_values.get(p, np.nan)
        fig.add_trace(go.Scatter(
            x=[op_rpm] if np.isfinite(y_op) else [], y=[y_op] if np.isfinite(y_op) else [],
            mode="markers", marker=theme.OP_MARKER, name="Operating point", legendgroup="op",
            showlegend=first), row=r, col=c)
        fig.update_xaxes(title_text="N (RPM)", row=r, col=c)
        if p in log_params:
            fig.update_yaxes(type="log", row=r, col=c)
            _thresholds(fig, r, c)
    fig.update_layout(height=max(360, rows * 340))
    return fig, rows


def assessment_envelope_caption(v_min: float, v_max: float) -> str:
    return f"**Operating envelope** — RPM sweep across V = {v_min:.3g}–{v_max:.3g} L"


def assessment_surfaces(n_rpm, v_l, z: dict, params: list[str], op_rpm: float, op_v: float,
                        op_values: dict, log_params=()) -> tuple[go.Figure, int]:
    """(figure, subplot rows): 3D surfaces z = f(N, V) per parameter, with the
    operating point marked and translucent Da threshold planes on log panels."""
    n = len(params)
    rows, cols, _ = _grid(n, 3)
    titles = [_surface_title(p, z[p]) for p in params]
    fig = make_subplots(
        rows=rows, cols=cols, subplot_titles=titles,
        specs=[[{"type": "surface"}] * cols for _ in range(rows)],
        vertical_spacing=0.06, horizontal_spacing=0.03)
    for idx, p in enumerate(params):
        r, c = idx // cols + 1, idx % cols + 1
        zp = z[p]
        log_z = p in log_params and bool(np.all(zp > 0))
        fig.add_trace(go.Surface(
            x=n_rpm, y=v_l, z=zp, colorscale=theme.SEQUENTIAL, showscale=False,
            opacity=0.9, name=p, showlegend=False,
            hovertemplate=("N = %{x:.0f} RPM<br>V = %{y:.3g} L<br>"
                           + p + " = %{z:.3g}<extra></extra>"),
            contours={"z": {"show": True, "usecolormap": True,
                            "project": {"z": True}}},
        ), row=r, col=c)
        if log_z:
            for thr, col_ in DA_THRESHOLDS:
                fig.add_trace(go.Surface(
                    x=n_rpm, y=v_l, z=np.full_like(zp, thr),
                    colorscale=[[0, col_], [1, col_]], showscale=False,
                    opacity=0.25, hoverinfo="skip", showlegend=False), row=r, col=c)
        if p == "Re":
            z_lo, z_hi = float(np.nanmin(zp)), float(np.nanmax(zp))
            for thr, label, col_ in RE_TRANSITIONS:
                if z_lo <= thr <= z_hi:  # only planes the surface actually crosses
                    fig.add_trace(go.Surface(
                        x=n_rpm, y=v_l, z=np.full_like(zp, thr),
                        colorscale=[[0, col_], [1, col_]], showscale=False, opacity=0.3,
                        name=label, legendgroup=label, showlegend=True,
                        hovertemplate=label + "<extra></extra>"), row=r, col=c)
        fig.add_trace(go.Scatter3d(
            x=[op_rpm], y=[op_v], z=[op_values.get(p, np.nan)], mode="markers",
            marker=theme.OP_MARKER_3D,
            name="Operating point", legendgroup="op", showlegend=(idx == 0),
        ), row=r, col=c)
        fig.update_scenes(
            xaxis={"title": "N (RPM)"}, yaxis={"title": "V (L)"},
            zaxis={"title": p, "type": "log" if log_z else "linear"},
            camera={"eye": {"x": 1.6, "y": -1.6, "z": 0.9}},
            row=r, col=c)
    fig.update_layout(height=max(360, rows * 360))
    return fig, rows


def assessment_surfaces_caption(n_rpm, v_min: float, v_max: float, n_pts: int, v_pts: int) -> str:
    return (f"**Response surfaces** — N = {n_rpm[0]:.0f}–{n_rpm[-1]:.0f} RPM × "
            f"V = {v_min:.3g}–{v_max:.3g} L ({n_pts}×{v_pts} grid)")


def comparison_envelope(curve_data: dict, reactors: list[str], params: list[str],
                        log_params=()) -> tuple[go.Figure, int]:
    """(figure, subplot rows): one shaded V_min–V_max band per vessel and parameter
    against stir speed as % of each vessel's max RPM."""
    n = len(params)
    rows, cols, positions = _grid(n, 2)
    vspace = min(0.22, 0.6 / max(rows - 1, 1))
    fig = make_subplots(rows=rows, cols=cols, subplot_titles=[display_name(p) for p in params],
                        vertical_spacing=vspace, horizontal_spacing=0.08)
    for pi, (param, (r, c)) in enumerate(zip(params, positions)):
        first_param = (pi == 0)
        for i, name in enumerate(reactors):
            color = PALETTE[i % len(PALETTE)]
            curves = curve_data[name]
            pct = curves["pct_arr"]
            y_hi = curves["maxV"][param]
            y_lo = curves["minV"][param]
            poly_x = np.concatenate([pct, pct[::-1], [pct[0]]])
            poly_y = np.concatenate([y_hi, y_lo[::-1], [y_hi[0]]])
            fig.add_trace(go.Scatter(
                x=poly_x, y=poly_y, fill="toself", fillcolor=color, opacity=0.18,
                line={"width": 0}, mode="lines", legendgroup=name,
                showlegend=False, hoverinfo="skip"), row=r, col=c)
            fig.add_trace(go.Scatter(
                x=pct, y=y_hi, mode="lines", line={"color": color, "width": theme.LINE_WIDTH},
                name=name, legendgroup=name, showlegend=first_param,
                hoverinfo="skip"), row=r, col=c)
            fig.add_trace(go.Scatter(
                x=pct, y=y_lo, mode="lines",
                line={"color": color, "width": theme.LINE_WIDTH, "dash": "dot"},
                legendgroup=name, showlegend=False, hoverinfo="skip"), row=r, col=c)
        fig.update_xaxes(title_text="Stir speed (% of max RPM)", range=[0, 105], row=r, col=c)
        if param in log_params:
            fig.update_yaxes(type="log", row=r, col=c)
            _thresholds(fig, r, c)
        if param == "N/N_js":
            fig.add_hline(y=1.0, line={"dash": "dash", "color": theme.LIMIT, "width": theme.LINE_WIDTH}, row=r, col=c)
        if param == "Q_gen/Q_cool (%)":
            fig.add_hline(y=100.0, line={"dash": "dash", "color": theme.LIMIT, "width": theme.LINE_WIDTH}, row=r, col=c)
    fig.update_layout(height=max(360, rows * 340), legend={"title": {"text": "Vessel"}})
    return fig, rows
