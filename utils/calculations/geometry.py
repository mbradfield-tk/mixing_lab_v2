"""Bottom-dish geometry helpers and liquid height estimation.

UNIT CONVENTION
---------------
D_tank, H, heights in m; dish volume in m^3; fill volume input in litres
(converted internally to m^3).

REFERENCES (per function)
-------------------------
    Head, bottom_head, dish_geometry
        One head model for the drawing, the capacity curve and the calculations.
        Torispherical heads follow the crown/knuckle construction: ASME F&D
        (Rc = D, rk = 0.06 D; h = 0.169 D), DIN 28011 Klöpper (Rc = D, rk = 0.1 D;
        h = 0.1938 D, V = 0.0990 D^3) and DIN 28013 Korbbogen (Rc = 0.8 D,
        rk = 0.154 D; h = 0.255 D).  Ellipsoidal cap filled to height h of depth c:
        V = pi R^2 h^2 (3c - h) / (3 c^2) (2:1 head: c = D/4, V = pi D^3/24;
        hemisphere: c = R).  Cone: V = pi R^2 h^3 / (3 c^2).  A recorded dish
        height always overrides the depth typical of the label.
        Ref: DIN 28011 / DIN 28013 head geometry; Perry's Handbook 9th ed. Sec. 10.
    liquid_height_from_volume
        Volume-to-height inversion of that profile (exact for cones and
        ellipsoidal heads, numerical for torispherical ones).  [definition]
    parse_cone_angle_deg, cone_depth
        Conical bottom depth from a cone angle (measured from the horizontal)
        parsed from the dish label, e.g. "Conical 60°".  Defaults to 45°
        (depth = D/2, the standard 90°-included cone).  [definition]
"""

import re
from functools import lru_cache

import numpy as np


def parse_cone_angle_deg(dish_type: str, default: float = 45.0) -> float:
    """Cone wall angle from the horizontal (deg), parsed from a dish label.

    A number in the label (``"Conical 60°"``, ``"Cone 30 deg"``) is taken as the
    angle the cone wall makes with the horizontal plane; steeper -> deeper cone.
    Falls back to ``default`` (45° -> depth = D/2) when no valid angle is given.
    """
    s = str(dish_type).lower()
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:°|deg)", s)
    if m is None:
        m = re.search(r"(\d+(?:\.\d+)?)", s)
    if m is not None:
        ang = float(m.group(1))
        if 5.0 <= ang <= 85.0:
            return ang
    return default


def cone_depth(D_tank: float, dish_type: str = "", default_angle_deg: float = 45.0) -> float:
    """Conical bottom depth (m) for a tank ID and its (parsed) cone angle."""
    if D_tank <= 0:
        return 0.0
    ang = parse_cone_angle_deg(dish_type, default_angle_deg)
    return (D_tank / 2.0) * np.tan(np.radians(ang))


def dish_shape(dish_type: str) -> str:
    """Classify the dish profile: 'flat', 'cone' or 'curved'."""
    dt = str(dish_type or "").lower().strip()
    if not dt or "flat" in dt or "none" in dt:
        return "flat"
    if "cone" in dt or "conical" in dt:
        return "cone"
    return "curved"


def dish_kind(dish_type: str) -> str:
    """Detailed head profile: flat | cone | ellipsoidal | hemispherical | torispherical |
    klopper | korbbogen (unknown curved heads are treated as ellipsoidal)."""
    dt = str(dish_type or "").lower().strip()
    shape = dish_shape(dt)
    if shape != "curved":
        return shape
    if "hemi" in dt or "round" in dt:
        return "hemispherical"
    if "korbbogen" in dt or "28013" in dt:
        return "korbbogen"
    if ("klopper" in dt or "kloepper" in dt or "klöpper" in dt
            or "28011" in dt or ("din" in dt and "tori" in dt)):
        return "klopper"
    if "tori" in dt or "asme" in dt or "f&d" in dt or "f & d" in dt or "flanged" in dt:
        return "torispherical"
    return "ellipsoidal"


def default_dish_depth(dish_type: str, radius: float) -> float:
    """Head depth (m) estimated from the dish label when no depth is recorded."""
    dt = str(dish_type or "").lower().strip()
    if not dt or "flat" in dt or "none" in dt:
        return 0.0
    if "cone" in dt or "conical" in dt:
        return radius * float(np.tan(np.radians(parse_cone_angle_deg(dt))))
    if "hemi" in dt or "round" in dt:
        return radius
    if "korbbogen" in dt or "28013" in dt:
        return radius * 0.51
    if ("klopper" in dt or "kloepper" in dt or "klöpper" in dt
            or "28011" in dt or ("din" in dt and "tori" in dt)):
        return radius * 0.39
    if ("tori" in dt or "asme" in dt or "f&d" in dt
            or "f & d" in dt or "flanged" in dt):
        return radius * 0.34
    if "ellip" in dt or "2:1" in dt:
        return radius * 0.50
    return radius * 0.20  # "dished" or an unknown non-flat label -> shallow dish


# Crown radius / knuckle radius as fractions of the tank diameter D.
# ASME F&D (Rc = D, rk = 0.06 D); DIN 28011 Klöpper (Rc = D, rk = 0.1 D);
# DIN 28013 Korbbogen (Rc = 0.8 D, rk = 0.154 D).
_TORI = {"torispherical": (1.0, 0.06), "klopper": (1.0, 0.10), "korbbogen": (0.8, 0.154)}


class Head:
    """Profile of a vessel head of ``depth`` (m) below/above its tangent line.

    Torispherical heads use the standard crown/knuckle construction, scaled
    vertically so the head depth matches the recorded (or estimated) depth.
    The one model behind the cross-section drawing, the capacity curve and the
    liquid height used by the calculations.
    """

    def __init__(self, kind: str, R: float, depth: float, knuckle: float = 0.0):
        self.kind, self.R, self.depth = (kind if depth > 0 else "flat"), R, max(depth, 0.0)
        self._table: tuple[np.ndarray, np.ndarray] | None = None
        if self.kind in _TORI:
            D = 2.0 * R
            crown, kn = _TORI[self.kind]
            rc = crown * D
            rk = knuckle if 0.0 < knuckle < R else kn * D
            centre_gap = np.sqrt(max((rc - rk) ** 2 - (R - rk) ** 2, 0.0))
            self.rc, self.rk = rc, rk
            self.h_nat = rc - centre_gap           # natural (unscaled) head depth
            self.d_c = self.h_nat - rc             # crown centre (depth axis, < 0)
            self.d_t = rk * centre_gap / (rc - rk)  # knuckle/crown junction depth
            self.r_t = (R - rk) * rc / (rc - rk)   # ... and its radius
            self.scale = self.h_nat / self.depth

    def radius(self, d: float) -> float:
        """Interior radius at distance ``d`` (m) from the tangent line into the head."""
        R, depth = self.R, self.depth
        if self.kind == "flat" or d <= 0.0:
            return R
        if d >= depth:
            return 0.0
        if self.kind == "cone":
            return R * (1.0 - d / depth)
        if self.kind in _TORI:
            dn = d * self.scale
            if dn <= self.d_t:
                return (R - self.rk) + float(np.sqrt(max(self.rk ** 2 - dn ** 2, 0.0)))
            return float(np.sqrt(max(self.rc ** 2 - (dn - self.d_c) ** 2, 0.0)))
        return R * float(np.sqrt(max(0.0, 1.0 - (d / depth) ** 2)))

    def drop(self, r: float) -> float:
        """Distance (m) of the head from its tangent line at radius ``r``."""
        R, depth = self.R, self.depth
        if self.kind == "flat":
            return 0.0
        x = min(max(r, 0.0), R)
        if self.kind == "cone":
            return depth * (1.0 - x / R)
        if self.kind in _TORI:
            if x <= self.r_t:
                dn = self.d_c + float(np.sqrt(max(self.rc ** 2 - x * x, 0.0)))
            else:
                dn = float(np.sqrt(max(self.rk ** 2 - (x - (R - self.rk)) ** 2, 0.0)))
            return dn / self.scale
        return depth * float(np.sqrt(max(0.0, 1.0 - (x / R) ** 2)))

    def volume(self, h: float | None = None) -> float:
        """Volume (m³) held by the head (as a bottom head) filled to height ``h`` (m) above
        its lowest point; the whole head when ``h`` is None or at least its depth."""
        R, c = self.R, self.depth
        if self.kind == "flat" or c <= 0:
            return 0.0
        h = c if h is None else min(max(h, 0.0), c)
        if self.kind == "cone":
            return float(np.pi * R**2 * h**3 / (3.0 * c**2))
        if self.kind in _TORI:
            heights, volumes = self._capacity_table()
            return float(np.interp(h, heights, volumes))
        # Ellipsoidal cap (a hemisphere when depth = R).
        return float(np.pi * R**2 * h**2 * (3.0 * c - h) / (3.0 * c**2))

    def height_for_volume(self, volume_m3: float) -> float:
        """Liquid height (m) above the head's lowest point for ``volume_m3`` inside it
        (capped at the head depth)."""
        c = self.depth
        if self.kind == "flat" or c <= 0 or volume_m3 <= 0:
            return 0.0
        full = self.volume()
        if volume_m3 >= full:
            return c
        if self.kind == "cone":
            return float(c * (volume_m3 / full) ** (1.0 / 3.0))
        lo, hi = 0.0, c
        for _ in range(60):
            mid = 0.5 * (lo + hi)
            if self.volume(mid) < volume_m3:
                lo = mid
            else:
                hi = mid
        return 0.5 * (lo + hi)

    def _capacity_table(self) -> tuple[np.ndarray, np.ndarray]:
        """(height above the lowest point, cumulative volume) of a torispherical head."""
        if self._table is None:
            heights = np.linspace(0.0, self.depth, 801)
            dn = (self.depth - heights) * self.scale
            knuckle = (self.R - self.rk) + np.sqrt(np.clip(self.rk**2 - dn**2, 0.0, None))
            crown = np.sqrt(np.clip(self.rc**2 - (dn - self.d_c) ** 2, 0.0, None))
            area = np.pi * np.where(dn <= self.d_t, knuckle, crown) ** 2
            steps = (area[:-1] + area[1:]) / 2.0 * np.diff(heights)
            self._table = (heights, np.concatenate([[0.0], np.cumsum(steps)]))
        return self._table


@lru_cache(maxsize=512)
def bottom_head(D_tank: float, dish_type: str = "", dish_height_m: float = 0.0,
                knuckle_m: float = 0.0) -> Head:
    """Bottom head of a vessel: the recorded dish height when there is one (a depth on a
    blank / flat label is drawn as ellipsoidal), else the depth typical of the dish type."""
    radius = D_tank / 2.0
    depth = dish_height_m if dish_height_m and dish_height_m > 0 else default_dish_depth(
        dish_type, radius)
    kind = dish_kind(dish_type)
    if kind == "flat" and depth > 0:
        kind = "ellipsoidal"
    return Head(kind, radius, depth, knuckle_m)


def dish_geometry(D_tank: float, dish_type: str = "",
                  dish_height_m: float | None = None, knuckle_m: float = 0.0) -> tuple[float, float]:
    """Return (V_dish_m3, h_dish_m) for a vessel bottom dish (see :func:`bottom_head`)."""
    if D_tank <= 0:
        return 0.0, 0.0
    head = bottom_head(float(D_tank), str(dish_type or ""), float(dish_height_m or 0.0),
                       float(knuckle_m or 0.0))
    return head.volume(), head.depth


def liquid_height_from_volume(V_L_litres: float, D_tank: float,
                              H_max: float, dish_type: str = "",
                              dish_height_m: float | None = None, knuckle_m: float = 0.0) -> float:
    """Liquid height (m) above the lowest point of the vessel for a fill volume, from the
    actual profile of the bottom head (cone, ellipsoidal, hemispherical or torispherical)."""
    if D_tank <= 0 or V_L_litres <= 0:
        return 0.0

    V_L_m3 = V_L_litres / 1000.0
    head = bottom_head(float(D_tank), str(dish_type or ""), float(dish_height_m or 0.0),
                       float(knuckle_m or 0.0))
    V_dish = head.volume()
    A_cs = np.pi / 4 * D_tank**2

    if V_L_m3 <= V_dish:
        return head.height_for_volume(V_L_m3)
    H_total = head.depth + (V_L_m3 - V_dish) / A_cs
    return min(H_total, H_max) if H_max > 0 else H_total
