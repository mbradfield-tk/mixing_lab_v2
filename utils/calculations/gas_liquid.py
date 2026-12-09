"""Gas-liquid mass transfer: kLa correlations.

UNIT CONVENTION
---------------
P_V is the volumetric specific power P/V in W/m^3 (NOT W/kg); v_s is the
superficial gas velocity in m/s; kLa is returned in 1/s.  NOTE: these
empirical correlations carry dimensional constants and are only valid with
the SI inputs above.

REFERENCES (per function)
-------------------------
    kla_vant_riet (kLa = 0.026 (P/V)^0.4 v_s^0.5, coalescing)
        Ref: van 't Riet (1979), Ind. Eng. Chem. Process Des. Dev. 18, 357.
        [NOT in context/ - verify]   <-- requires P/V in W/m^3
    kla_surface (free-surface kL from surface renewal)
        Ref: Lamont & Scott (1970), AIChE J. 16, 513.
    n_min_drawdown, kla_drawdown_power, kla_drawdown_submergence,
    drawdown_gas_demand (headspace gas drawdown by the upper impeller)
        Ref: Dynochem "Equations Reference for Mixing and Heat Transfer
        Calculations", section 7 (Gas-Liquid Drawdown Mixing Calculations).
        eps here is P/M in W/kg (ungassed power / liquid mass).
"""

import numpy as np

# Dynochem drawdown constants: kLa = A eps^b and kLa = C eps^d (H/D)^e.
DRAWDOWN_A = 0.07
DRAWDOWN_B = 0.53
DRAWDOWN_C = 0.07
DRAWDOWN_D = 0.56
DRAWDOWN_E = 0.08
# Critical Froude number Fr = N^2 D^2 / (g H_sub) at which gas drawdown begins.
FR_CRIT_VORTEXING = 0.15
FR_CRIT_SELF_ASPIRATING = 0.2
_R_GAS = 8.314462618
_G = 9.81


def kla_vant_riet(P_V_W_m3: float, v_s: float, coalescing: bool = True) -> float:
    """Van 't Riet (1979) kLa (1/s) for aerated stirred tanks.

    ``P_V_W_m3`` is the gassed power per unit liquid volume in **W/m³** (not
    W/kg — passing ε in W/kg under-predicts kLa by ~ρ^0.4 ≈ 16× for water);
    ``v_s`` is the superficial gas velocity in m/s. Coalescing (water-like):
    kLa = 0.026 (P/V)^0.4 v_s^0.5; non-coalescing (electrolyte):
    kLa = 0.002 (P/V)^0.7 v_s^0.2. Fitted for 500 < P/V < 10 000 W/m³.
    """
    if v_s <= 0 or P_V_W_m3 <= 0:
        return 0.0
    if coalescing:
        return 0.026 * P_V_W_m3**0.4 * v_s**0.5
    return 0.002 * P_V_W_m3**0.7 * v_s**0.2


def kla_surface(epsilon: float, nu: float, D_mol: float,
                D_tank: float, V: float) -> float:
    """Headspace-only (free-surface) kLa – Lamont & Scott (1970)."""
    if epsilon <= 0 or nu <= 0 or D_mol <= 0 or D_tank <= 0 or V <= 0:
        return 0.0
    kL = 0.4 * np.sqrt(D_mol) * (epsilon / nu) ** 0.25
    A_surface = np.pi / 4 * D_tank**2
    a = A_surface / V
    return kL * a


def upper_impeller_submergence(impellers, H_liq: float) -> tuple[float, float] | None:
    """(H_sub, D) of the upper submerged impeller, or None when none is submerged.

    ``impellers`` holds (D, z) pairs, z being the impeller reference height (blade
    centre, or underside when the blade height is unknown) above the vessel bottom,
    on the same datum as the liquid height ``H_liq``.
    """
    submerged = [(H_liq - z, d) for d, z in impellers if d > 0 and z < H_liq]
    return min(submerged) if submerged else None


def n_min_drawdown(H_sub: float, D: float, Fr_crit: float = FR_CRIT_VORTEXING) -> float:
    """Minimum speed (1/s) for headspace gas drawdown, N_min = (Fr g H_sub / D^2)^0.5."""
    if H_sub <= 0 or D <= 0 or Fr_crit <= 0:
        return 0.0
    return float(np.sqrt(Fr_crit * _G * H_sub / D**2))


def kla_drawdown_power(eps_kg: float, A: float = DRAWDOWN_A, b: float = DRAWDOWN_B) -> float:
    """Drawdown kLa_c (1/s) from power input only: A (P/M)^b, P/M in W/kg."""
    if eps_kg <= 0:
        return 0.0
    return A * eps_kg**b


def kla_drawdown_submergence(eps_kg: float, H_sub: float, D: float,
                             C: float = DRAWDOWN_C, d: float = DRAWDOWN_D,
                             e: float = DRAWDOWN_E) -> float:
    """Drawdown kLa_c (1/s) from power and submergence: C (P/M)^d (H_sub/D)^e."""
    if eps_kg <= 0 or H_sub <= 0 or D <= 0:
        return 0.0
    return C * eps_kg**d * (H_sub / D) ** e


def drawdown_gas_demand(kla: float, V_m3: float, C_star_mol_L: float,
                        T_K: float, P_Pa: float) -> dict:
    """Mass-transfer-controlled gas uptake for a dissolved-gas saturation C*.

    mt rate = kLa V C* (mol/s); N_mol,gas = V C* (mol); t_mt = N_mol,gas / mt rate (s);
    Q_g,min = mt rate R T / P (m^3/s at the vessel T and P).
    """
    c_star = max(C_star_mol_L, 0.0) * 1000.0
    rate = kla * V_m3 * c_star
    n_mol = V_m3 * c_star
    return {
        "mt_rate": rate,
        "N_mol_gas": n_mol,
        "t_mt": n_mol / rate if rate > 0 else float("inf"),
        "Q_g_min": rate * _R_GAS * T_K / P_Pa if P_Pa > 0 else 0.0,
    }
