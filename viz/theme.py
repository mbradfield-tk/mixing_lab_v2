"""Takeda chart theme: one colour set and layout for every web chart and PDF figure.

Builders pick colours from the constants here; :func:`apply` adds the shared layout
(fonts, axes, legend outside the plot area so it never covers data) and the minimum
line width at output time. Every colour comes from the Takeda palette (:data:`TAKEDA`).
The web dark theme swaps these colours via ``DARK_COLORS`` in ``web/src/theme.ts``.
"""
from __future__ import annotations

import plotly.graph_objects as go

# Takeda corporate palette: family -> shade -> hex.
TAKEDA = {
    "red": {"lighter_80": "#F9D3D4", "lighter_60": "#F3A7AA", "lighter_40": "#ED7C7F",
            "base": "#E1242A", "darker_25": "#AC181C", "darker_50": "#731013"},
    "dark_red": {"lighter_80": "#F6C2C2", "lighter_60": "#EC8585", "lighter_40": "#E34848",
                 "base": "#891515", "darker_25": "#671010", "darker_50": "#440B0B"},
    "charcoal": {"lighter_80": "#D4D6DB", "lighter_60": "#A8ADB8", "lighter_40": "#7D8394",
                 "base": "#34373F", "darker_25": "#27292F", "darker_50": "#1A1C20"},
    "warm_gray": {"lighter_80": "#DCDADA", "lighter_60": "#B9B6B5", "lighter_40": "#95918F",
                  "base": "#4C4948", "darker_25": "#393736", "darker_50": "#262424"},
    "slate_blue": {"lighter_80": "#E9EBF1", "lighter_60": "#D4D8E2", "lighter_40": "#BEC4D4",
                   "base": "#939DB7", "darker_25": "#637194", "darker_50": "#424B63"},
    "blue_gray": {"lighter_80": "#ECEFF3", "lighter_60": "#D9E0E7", "lighter_40": "#C7D0DB",
                  "base": "#A1B1C3", "darker_25": "#6B84A0", "darker_50": "#45586D"},
    "light_blue_gray": {"base": "#D1D8E0", "darker_10": "#B7C2CF", "darker_25": "#90A1B4",
                        "darker_50": "#576B81", "darker_75": "#2C3541", "darker_90": "#11151A"},
    "very_light_blue": {"base": "#EDF2F4", "darker_10": "#CFDCE2", "darker_25": "#A2BCC6",
                        "darker_50": "#5B8595", "darker_75": "#2E424B", "darker_90": "#121B1E"},
    "white": {"base": "#FFFFFF", "darker_5": "#F2F2F2", "darker_15": "#D9D9D9",
              "darker_25": "#BFBFBF", "darker_35": "#A6A6A6", "darker_50": "#808080"},
}

# Ordered series colours. The palette is two hue families (reds, blue-greys), so the order
# alternates hue and lightness: every colour is >= 3:1 against white and any two differ
# by CIEDE2000 >= 11 (>= 15 for the first six).
SERIES = [
    TAKEDA["red"]["base"],
    TAKEDA["charcoal"]["base"],
    TAKEDA["slate_blue"]["darker_25"],
    TAKEDA["warm_gray"]["lighter_40"],
    TAKEDA["dark_red"]["darker_25"],
    TAKEDA["very_light_blue"]["darker_50"],
    TAKEDA["red"]["darker_25"],
    TAKEDA["blue_gray"]["darker_50"],
]

PRIMARY = SERIES[0]      # Takeda red
SLATE = SERIES[1]        # charcoal: secondary series and reference lines
BLUE = SERIES[2]         # slate blue: coolant / jacket
CAUTION = SERIES[3]      # warm grey: transitional regimes, short of a limit
DARK_RED = SERIES[4]
TEAL = SERIES[5]         # blue-teal: targets
TEXT = TAKEDA["charcoal"]["darker_25"]
MUTED = TAKEDA["light_blue_gray"]["darker_50"]
AXIS = TAKEDA["light_blue_gray"]["darker_10"]
GRID = TAKEDA["blue_gray"]["lighter_80"]
SCENE_BG = TAKEDA["very_light_blue"]["base"]
PAPER = TAKEDA["white"]["base"]
FONT = "Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"

# Plot lines are never thinner than 2 pt (Plotly widths are px; 1 pt = 4/3 px).
LINE_WIDTH = 2 * 4 / 3

# Damköhler regime thresholds (0.1 transitional, 1 mixing-limited) and other limits.
DA_THRESHOLDS = ((0.1, CAUTION), (1.0, PRIMARY))
LIMIT = PRIMARY
REFERENCE = SLATE

# The current operating point is always a red star with a dark outline.
OP_MARKER = {"symbol": "star", "size": 15, "color": PRIMARY, "line": {"width": 1, "color": TEXT}}
OP_MARKER_3D = {"symbol": "diamond", "size": 6, "color": PRIMARY, "line": {"width": 1, "color": TEXT}}

# Sequential scale for surfaces / heatmaps: slate blue (low) through rose to Takeda red and dark red
# (high). No near-white stop, so low values stay visible against the light scene background.
SEQUENTIAL = [[0.0, TAKEDA["slate_blue"]["darker_50"]], [0.3, TAKEDA["slate_blue"]["base"]],
              [0.55, TAKEDA["red"]["lighter_40"]], [0.78, TAKEDA["red"]["base"]],
              [1.0, TAKEDA["red"]["darker_50"]]]

_LEGEND = {
    "orientation": "v", "x": 1.02, "xanchor": "left", "y": 1.0, "yanchor": "top",
    "bgcolor": "rgba(255,255,255,0)", "borderwidth": 0,
    "font": {"size": 11, "color": TEXT}, "itemsizing": "constant", "tracegroupgap": 4,
}
_AXIS = {
    "showline": True, "linecolor": AXIS, "linewidth": 1, "mirror": False,
    "gridcolor": GRID, "gridwidth": 1, "zeroline": False,
    "ticks": "outside", "tickcolor": AXIS, "ticklen": 4,
    "tickfont": {"size": 11, "color": MUTED}, "title": {"font": {"size": 12, "color": SLATE}, "standoff": 8},
    "automargin": True,
}
_SCENE_AXIS = {"backgroundcolor": SCENE_BG, "gridcolor": AXIS, "zerolinecolor": AXIS,
               "showbackground": True, "tickfont": {"size": 10, "color": MUTED},
               "title": {"font": {"size": 11, "color": SLATE}}}


def apply(fig: go.Figure) -> go.Figure:
    """Apply the shared Takeda layout in place (and return the figure)."""
    lay = fig.layout
    has_title = bool(lay.title and lay.title.text)
    scenes_only = bool(fig.data) and all(t.type in ("surface", "scatter3d", "mesh3d") for t in fig.data)
    legend_title = lay.legend.title.text if lay.legend and lay.legend.title else None
    margin = ({"l": 10, "r": 10, "t": 60 if has_title else 40, "b": 10} if scenes_only
              else {"l": 60, "r": 20, "t": 64 if has_title else 40, "b": 50})
    fig.update_layout(
        template="plotly_white",
        font={"family": FONT, "size": 12, "color": TEXT},
        paper_bgcolor=PAPER, plot_bgcolor=PAPER,
        colorway=SERIES,
        margin={**margin, "pad": 2},
        legend={**_LEGEND, "title": {"text": legend_title, "font": {"size": 11, "color": SLATE}}},
        hoverlabel={"bgcolor": PAPER, "bordercolor": AXIS, "font": {"family": FONT, "color": TEXT}},
        modebar={"bgcolor": "rgba(255,255,255,0)", "color": MUTED, "activecolor": PRIMARY},
    )
    if has_title:
        fig.update_layout(title={"x": 0.0, "xref": "paper", "xanchor": "left", "y": 0.98, "yanchor": "top",
                                 "font": {"size": 15, "color": TEXT}})
    fig.update_xaxes(**_AXIS)
    fig.update_yaxes(**_AXIS)
    # Log axes: decades as powers of ten; in-between ticks stay unlabelled.
    log = {"exponentformat": "power", "minorloglabels": "none"}
    fig.update_xaxes(**log, selector={"type": "log"})
    fig.update_yaxes(**log, selector={"type": "log"})
    fig.update_scenes(xaxis=_SCENE_AXIS, yaxis=_SCENE_AXIS, zaxis=_SCENE_AXIS)
    for scene in fig.select_scenes():
        for ax in (scene.xaxis, scene.yaxis, scene.zaxis):
            if ax.type == "log":
                ax.update(dtick=1, exponentformat="power")
    for ann in fig.layout.annotations or ():
        ann.font.family = FONT
        if ann.font.color is None:
            ann.font.color = TEXT
        if ann.font.size is None:
            ann.font.size = 12
    _min_line_widths(fig)
    for trace in fig.data:
        colorbar = getattr(trace, "colorbar", None)
        if colorbar is not None and getattr(trace, "showscale", None) is not False:
            # Keep a colour bar clear of the legend column.
            colorbar.update(thickness=14, outlinewidth=0, tickfont={"size": 10, "color": MUTED},
                            x=1.0 if not any(t.showlegend for t in fig.data) else 1.18)
    return fig


def _min_line_widths(fig: go.Figure) -> None:
    """Raise every drawn plot line (trace lines and line shapes) to at least :data:`LINE_WIDTH`.

    Width 0 (fill-only polygons, borderless rects) is left alone.
    """
    for trace in fig.data:
        line = getattr(trace, "line", None)
        mode = getattr(trace, "mode", None)
        if line is None or (mode is not None and "lines" not in mode):
            continue
        if line.width is None or 0 < line.width < LINE_WIDTH:
            line.width = LINE_WIDTH
    for shape in fig.layout.shapes or ():
        width = shape.line.width
        if (width is None and shape.type == "line") or (width is not None and 0 < width < LINE_WIDTH):
            shape.line.width = LINE_WIDTH
