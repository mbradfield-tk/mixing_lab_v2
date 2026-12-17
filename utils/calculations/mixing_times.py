"""Mixing time calculations: blend time, micromixing, mesomixing, length scales.

UNIT CONVENTION
---------------
The turbulence dissipation rate ``epsilon`` MUST be supplied in W/kg (= m^2/s^3),
i.e. epsilon = (P/V)/rho, NOT the volumetric P/V in W/m^3.  All length scales
return metres, all times return seconds.

REFERENCES (per function)
-------------------------
The micromixing / mesomixing / turbulence-length-scale relations are due to
Baldyga & Bourne and are summarised in the context source:
    Myerson (ed.), *Handbook of Industrial Crystallization*, 3rd ed. (2019),
    Ch. 8 "Mixing and Crystallization" (J. Baldyga).  [in context/]
Primary source: Baldyga & Bourne, *Turbulent Mixing and Chemical Reactions*,
Wiley (1999).

    micromixing_time_engulfment, micromixing_time_local (t_E = 17.3 (nu/eps)^0.5)
        Ref: Baldyga & Bourne (1999); Myerson (2019) Ch. 8.  [in context/]
    mesomixing_time (t_meso = 1.2 (d_feed^2/eps)^(1/3))
        Ref: Baldyga, Bourne & Hearn (1997), Chem. Eng. Sci. 52, 457
        (doi:10.1016/S0009-2509(96)00430-7); Myerson (2019) Ch. 8.  The feed-pipe
        diameter stands in for the integral scale Lambda_C.
    feed_plume_scale, mesomixing_time_disintegration, mesomixing_time_dispersion
        (Lambda_c = (Q_B/(pi u))^(1/2); t_S = A (Lambda_c^2/eps)^(1/3); t_D = Q_B/(u D_t))
        The two mesomixing mechanisms with the plume scale from the feed rate Q_B and the
        local velocity u.  Ref: Baldyga, Bourne & Hearn (1997), as above; Baldyga, Bourne &
        Zimmermann (1993) for the feed-pipe / back-mixing effect.
    turbulent_diffusivity (D_t = 0.1 k^2/eps with k = (eps L)^(2/3))
        k-epsilon eddy diffusivity (C_mu/Sc_t ~ 0.1) with the turbulence energy
        from the integral scale L.  Order-of-magnitude estimate.  [heuristic closure]
    kolmogorov_length (eta = (nu^3/eps)^(1/4))
        Ref: Myerson (2019) Ch. 8 (Baldyga).  [in context/]
    blend_time_turbulent (theta_95 = 5.2 T^1.5 H^0.5 / (Po^(1/3) N D^2))
        Grenville turbulent blend-time correlation (equivalent to
        N theta_95 = 5.2 Po^(-1/3) (T/D)^2 (H/T)^0.5); valid for H/T ~ 1 and
        fully turbulent flow.  Ref: Grenville (1992); Handbook of Industrial
        Mixing (2004), Ch. 9.
    epsilon_max_estimate (eps_max = 1.04 x Po^(3/4) N^3 D^2, x = 15 -> ~15.6)
        Ref: Grenville, Giacomelli, Brown & Padron (2017), Chem. Eng. 124(8), 42;
        the order of eps_max/eps_avg is consistent with Kresta & Wood (1993),
        Chem. Eng. Sci. 48, 1761 (doi:10.1016/0009-2509(93)80346-R).
    average_shear_rate (Camp-Stein G = sqrt(P/(mu V)))
        Ref: Camp & Stein (1943), J. Boston Soc. Civ. Eng. 30, 219.
        [NOT in context/ - verify]
    maximum_shear_rate (gamma_max = sqrt(eps_max/nu))
        Standard turbulence dissipation identity eps = nu * gamma^2 evaluated
        at eps_max.  Ref: Tennekes & Lumley (1972), A First Course in
        Turbulence, Ch. 3.  [textbook]
    shear_stress (tau = mu * gamma)
        Newton's law of viscosity.  [definition]
"""

import numpy as np

# Named constants for literature correlations
GRENVILLE_CONSTANT = 5.2        # Grenville (1992) blend-time coefficient
ENGULFMENT_CONSTANT = 17.3      # Baldyga & Bourne engulfment model constant
MESOMIXING_CONSTANT = 1.2       # Baldyga & Bourne mesomixing (inertial-convective) constant
TURBULENT_DIFFUSIVITY_COEFF = 0.1   # C_mu / Sc_t of the k-epsilon eddy diffusivity
EPSILON_MAX_COEFF = 1.04
EPSILON_MAX_X_DEFAULT = 15.0


def blend_time_turbulent(
    Np: float, N: float, D: float, T: float, H: float,
) -> float:
    """
    Macro-blend time to 95% homogeneity in the turbulent regime.

    Po^(1/3) N theta_95 D^2 / (T^1.5 H^0.5) = 5.20
    """
    denominator = Np ** (1.0 / 3.0) * N * D**2
    if denominator == 0:
        return np.inf
    return GRENVILLE_CONSTANT * T**1.5 * H**0.5 / denominator


def micromixing_time_engulfment(epsilon: float, nu: float) -> float:
    """
    Engulfment micro-mixing time (Baldyga & Bourne).
    t_E = 17.3 (ν / ε)^0.5

    epsilon must be in W/kg (= m²/s³), NOT W/m³.
    """
    if epsilon <= 0:
        return np.inf
    return ENGULFMENT_CONSTANT * np.sqrt(nu / epsilon)


def micromixing_time_local(epsilon_max: float, nu: float) -> float:
    """
    Engulfment micro-mixing time evaluated at the local maximum
    energy-dissipation rate near the impeller.
    t_E_local = 17.3 · (ν / ε_max)^0.5
    """
    if epsilon_max <= 0:
        return np.inf
    return ENGULFMENT_CONSTANT * np.sqrt(nu / epsilon_max)


def mesomixing_time(epsilon: float, d_feed: float) -> float:
    """Mesomixing (turbulent dispersion) time constant.
    t_meso = 1.2 · (d_feed² / ε)^(1/3)
    """
    if epsilon <= 0 or d_feed <= 0:
        return np.inf
    return MESOMIXING_CONSTANT * (d_feed**2 / epsilon) ** (1.0 / 3.0)


def feed_plume_scale(Q_B: float, u: float) -> float:
    """Integral scale of the feed plume  Λ_c = (Q_B / (π u))^(1/2)  (m).

    ``Q_B`` is the volumetric feed rate (m³/s) and ``u`` the local mean velocity past the
    feed point (m/s).
    """
    if Q_B <= 0 or u <= 0:
        return 0.0
    return float(np.sqrt(Q_B / (np.pi * u)))


def mesomixing_time_disintegration(Q_B: float, u: float, epsilon: float,
                                   A: float = MESOMIXING_CONSTANT) -> float:
    """Inertial-convective disintegration of the feed plume.
    t_S = A · (Λ_c² / ε)^(1/3) with Λ_c = (Q_B/(π u))^(1/2);  A ≈ 1–2.
    """
    lam = feed_plume_scale(Q_B, u)
    if epsilon <= 0 or lam <= 0:
        return np.inf if epsilon <= 0 else 0.0
    return A * (lam**2 / epsilon) ** (1.0 / 3.0)


def turbulent_diffusivity(epsilon: float, L: float) -> float:
    """Turbulent diffusivity estimate  D_t = 0.1 k²/ε  with  k = (ε L)^(2/3),
    i.e. D_t = 0.1 ε^(1/3) L^(4/3)  (m²/s); ``L`` is the turbulence integral scale (m)."""
    if epsilon <= 0 or L <= 0:
        return 0.0
    return TURBULENT_DIFFUSIVITY_COEFF * epsilon ** (1.0 / 3.0) * L ** (4.0 / 3.0)


def mesomixing_time_dispersion(Q_B: float, u: float, D_t: float) -> float:
    """Turbulent dispersion of the feed plume.  t_D = Q_B / (u · D_t)."""
    if Q_B <= 0:
        return 0.0
    if u <= 0 or D_t <= 0:
        return np.inf
    return Q_B / (u * D_t)


def kolmogorov_length(nu: float, epsilon: float) -> float:
    """η = (ν³ / ε)^(1/4).  epsilon must be in W/kg (= m²/s³)."""
    if epsilon <= 0:
        return np.inf
    return (nu**3 / epsilon)**0.25


def epsilon_max_estimate(
    Np: float, N: float, D: float, x: float = EPSILON_MAX_X_DEFAULT,
) -> float:
    """
    Local maximum energy-dissipation rate near the impeller.

    epsilon_max = 1.04 x Np^(3/4) N^3 D^2
    """
    if Np <= 0 or N <= 0 or D <= 0 or x <= 0:
        return 0.0
    return EPSILON_MAX_COEFF * x * Np**0.75 * N**3 * D**2


def average_shear_rate(P: float, mu: float, V: float) -> float:
    """Root-mean-square (Camp-Stein) average shear rate.  γ̇_avg = √(P / (μ · V))"""
    if mu <= 0 or V <= 0:
        return 0.0
    return np.sqrt(P / (mu * V))


def maximum_shear_rate(epsilon_max: float, nu: float) -> float:
    """Maximum shear rate near the impeller.  γ̇_max = √(ε_max / ν)"""
    if nu <= 0 or epsilon_max <= 0:
        return 0.0
    return np.sqrt(epsilon_max / nu)


def shear_stress(mu: float, gamma_dot: float) -> float:
    """Newtonian shear stress  τ = μ · γ̇  (Pa)."""
    return mu * gamma_dot
