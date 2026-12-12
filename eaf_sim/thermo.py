"""Thermochemistry for the EAF heat model.

Every function returns the ABSOLUTE molar enthalpy H(T) in kJ/mol, referenced to
the elements in their standard states at 298.15 K. So H(298.15) = standard
enthalpy of formation, and reaction heats fall out of plain species bookkeeping.

Sources
-------
* Shomate fits (Fe, FeO, CaO, MgO, Al2O3, CO, CO2, N2, O2, H2O, CH4):
  NIST-JANAF Thermochemical Tables, 4th ed. (Chase 1998), via the NIST
  Chemistry WebBook. With NIST's convention the absolute enthalpy is
  H(T) = A t + B t^2/2 + C t^3/3 + D t^4/4 - E/t + F, with t = T/1000.
* SiO2 and graphite: piecewise-linear tables consistent with JANAF values
  (SiO2 anchored at 298 K and at its melting point, 1996 K).
* MnO, Cr2O3, P2O5 and dissolved elements [Si], [Mn], [P], [S], [Cr]:
  simplified linear fits around steelmaking temperatures (minor species).
"""
from __future__ import annotations

import bisect

# Molar masses, kg/mol
M = {
    "Fe": 0.055845, "C": 0.012011, "Si": 0.0280855, "Mn": 0.054938, "P": 0.030974,
    "S": 0.03206, "Cr": 0.051996, "Ni": 0.058693, "Cu": 0.063546, "Mo": 0.09595,
    "Sn": 0.11871, "O2": 0.031998, "N2": 0.028014, "CO": 0.028010, "CO2": 0.044010,
    "H2O": 0.018015, "CH4": 0.016043, "FeO": 0.071844, "SiO2": 0.060084,
    "CaO": 0.056077, "MgO": 0.040304, "Al2O3": 0.101961, "MnO": 0.070937,
    "P2O5": 0.141944, "Cr2O3": 0.151990, "Ccoal": 0.012011,
}

MOL_PER_NM3 = 44.615  # ideal gas, 0 degC and 1 atm
T_REF = 298.15
L_SLAG = 300.0  # kJ/kg, enthalpy of forming liquid slag from the non-FeO oxides.
# Chosen so a typical EAF slag holds ~1.9 MJ/kg (~530 kWh/t) at 1600 degC.

# ---------------------------------------------------------------------------
# Shomate segments: (Tmin, Tmax, A, B, C, D, E, F)
SHOMATE = {
    "Fe_s": [
        (298.0, 700.0, 18.42868, 24.64301, -8.913720, 9.664706, -0.012643, -6.573022),
        (700.0, 1042.0, -57767.65, 137919.7, -122773.2, 38682.42, 3993.080, 24078.67),
        (1042.0, 1100.0, -325.8859, 28.92876, 0.0, 0.0, 411.9629, 745.8231),
        (1100.0, 1809.0, -776.7387, 919.4005, -383.7184, 57.08148, 242.1369, 697.6234),
    ],
    "Fe_l": [(1809.0, 3133.345, 46.02400, -1.884667e-8, 6.094750e-9, -6.640301e-10,
              -8.246121e-9, -10.80543)],
    "FeO_s": [(298.0, 1650.0, 45.75120, 18.78553, -5.952201, 0.852779, -0.081265, -286.7429)],
    "FeO_l": [(1650.0, 5000.0, 68.19920, -4.501232e-10, 1.195227e-10, -1.064302e-11,
               -3.092680e-10, -281.4326)],
    "CaO": [(298.0, 3200.0, 49.95403, 4.887916, -0.352056, 0.046187, -0.825097, -652.9718)],
    "MgO": [(298.0, 3105.0, 47.25995, 5.681621, -0.872665, 0.104300, -1.053955, -619.1316)],
    "Al2O3": [(298.0, 2327.0, 102.4290, 38.74980, -15.91090, 2.628181, -3.007551, -1717.930)],
    "CO": [
        (298.0, 1300.0, 25.56759, 6.096130, 4.054656, -2.671301, 0.131021, -118.0089),
        (1300.0, 6000.0, 35.15070, 1.300095, -0.205921, 0.013550, -3.282780, -127.8375),
    ],
    "CO2": [
        (298.0, 1200.0, 24.99735, 55.18696, -33.69137, 7.948387, -0.136638, -403.6075),
        (1200.0, 6000.0, 58.16639, 2.720074, -0.492289, 0.038844, -6.447293, -425.9186),
    ],
    "N2": [
        (100.0, 500.0, 28.98641, 1.853978, -9.647459, 16.63537, 0.000117, -8.671914),
        (500.0, 2000.0, 19.50583, 19.88705, -8.598535, 1.369784, 0.527601, -4.935202),
        (2000.0, 6000.0, 35.51872, 1.128728, -0.196103, 0.014662, -4.553760, -18.97091),
    ],
    "O2": [
        (100.0, 700.0, 31.32234, -20.23531, 57.86644, -36.50624, -0.007374, -8.903471),
        (700.0, 2000.0, 30.03235, 8.772972, -3.988133, 0.788313, -0.741599, -11.32468),
        (2000.0, 6000.0, 20.91111, 10.72071, -2.020498, 0.146449, 9.245722, 5.337651),
    ],
    "H2O": [
        (500.0, 1700.0, 30.09200, 6.832514, 6.793435, -2.534480, 0.082139, -250.8810),
        (1700.0, 6000.0, 41.96426, 8.622053, -1.499780, 0.098119, -11.15764, -272.1797),
    ],
    "CH4": [
        (298.0, 1300.0, -0.703029, 108.4773, -42.52157, 5.862788, 0.678565, -76.84376),
        (1300.0, 6000.0, 85.81217, 11.26467, -2.114146, 0.138190, -26.42221, -153.5327),
    ],
}
_SHOMATE_EDGES = {k: [seg[1] for seg in v[:-1]] for k, v in SHOMATE.items()}


def _shomate_seg(name: str, T: float):
    segs = SHOMATE[name]
    if len(segs) == 1:
        return segs[0]
    return segs[bisect.bisect_right(_SHOMATE_EDGES[name], T)]


def _seg_H(seg, T: float) -> float:
    _, _, A, B, C, D, E, F = seg
    t = T / 1000.0
    return A * t + B * t * t / 2.0 + C * t * t * t / 3.0 + D * t * t * t * t / 4.0 - E / t + F


def _seg_Cp(seg, T: float) -> float:
    _, _, A, B, C, D, E, _ = seg
    t = T / 1000.0
    return (A + B * t + C * t * t + D * t * t * t + E / (t * t)) / 1000.0


BLEND_K = 10.0  # NIST segment fits jump by up to 0.4 kJ/mol at their edges; blend +-10 K


def _blend(name: str, T: float):
    """Return (lower_seg, upper_seg, w) when T sits inside a blend window, else None."""
    edges = _SHOMATE_EDGES[name]
    for i, Tb in enumerate(edges):
        if Tb - BLEND_K < T < Tb + BLEND_K:
            segs = SHOMATE[name]
            return segs[i], segs[i + 1], (T - (Tb - BLEND_K)) / (2.0 * BLEND_K)
    return None


def shomate_H(name: str, T: float) -> float:
    b = _blend(name, T) if len(SHOMATE[name]) > 1 else None
    if b is None:
        return _seg_H(_shomate_seg(name, T), T)
    lo, hi, w = b
    return (1.0 - w) * _seg_H(lo, T) + w * _seg_H(hi, T)


def shomate_Cp(name: str, T: float) -> float:
    """kJ/(mol K); exact derivative of shomate_H, including the blend."""
    b = _blend(name, T) if len(SHOMATE[name]) > 1 else None
    if b is None:
        return _seg_Cp(_shomate_seg(name, T), T)
    lo, hi, w = b
    return ((1.0 - w) * _seg_Cp(lo, T) + w * _seg_Cp(hi, T)
            + (_seg_H(hi, T) - _seg_H(lo, T)) / (2.0 * BLEND_K))


# ---------------------------------------------------------------------------
# Piecewise-linear sensible tables: (T [K], H - H298 [kJ/mol]), plus formation enthalpy
TABLES = {
    # SiO2: quartz/cristobalite, anchored at the JANAF melting point value (119.6 at 1996 K)
    "SiO2": (-910.86, [(298.15, 0.0), (400.0, 4.9), (500.0, 10.4), (600.0, 16.4), (700.0, 22.8),
                       (847.0, 32.5), (1000.0, 44.1), (1200.0, 59.3), (1400.0, 74.4),
                       (1600.0, 89.6), (1800.0, 104.7), (2000.0, 119.9)]),
    # Graphite, JANAF
    "Cgr": (0.0, [(298.15, 0.0), (400.0, 1.05), (500.0, 2.365), (600.0, 3.943), (700.0, 5.709),
                  (800.0, 7.625), (900.0, 9.667), (1000.0, 11.814), (1100.0, 14.049),
                  (1200.0, 16.359), (1300.0, 18.735), (1400.0, 21.167), (1500.0, 23.649),
                  (1600.0, 26.174), (1700.0, 28.738), (1800.0, 31.338), (1900.0, 33.969),
                  (2000.0, 36.629)]),
    # Minor slag oxides: linear Cp approximations
    "MnO": (-385.22, [(298.15, 0.0), (1000.0, 36.5), (1500.0, 64.0), (2000.0, 92.0)]),
    "Cr2O3": (-1139.7, [(298.15, 0.0), (1000.0, 85.5), (1500.0, 146.0), (2000.0, 208.0)]),
    "P2O5": (-1492.0, [(298.15, 0.0), (1000.0, 105.0), (1500.0, 180.0), (2000.0, 255.0)]),
}
_TABLE_T = {k: [p[0] for p in v[1]] for k, v in TABLES.items()}


def table_H(name: str, T: float) -> float:
    dHf, pts = TABLES[name]
    Ts = _TABLE_T[name]
    i = bisect.bisect_right(Ts, T) - 1
    i = 0 if i < 0 else (len(pts) - 2 if i > len(pts) - 2 else i)
    (T0, H0), (T1, H1) = pts[i], pts[i + 1]
    return dHf + H0 + (H1 - H0) * (T - T0) / (T1 - T0)


def table_Cp(name: str, T: float) -> float:
    _, pts = TABLES[name]
    Ts = _TABLE_T[name]
    i = bisect.bisect_right(Ts, T) - 1
    i = 0 if i < 0 else (len(pts) - 2 if i > len(pts) - 2 else i)
    (T0, H0), (T1, H1) = pts[i], pts[i + 1]
    return (H1 - H0) / (T1 - T0)


# ---------------------------------------------------------------------------
# Dissolved elements in iron (1 wt% standard state), linear around 1873 K:
# (H at 1873 K [kJ/mol], Cp [kJ/(mol K)]). Values assemble the element's sensible
# heat, fusion and the dissolution enthalpy (e.g. Si(l)->[Si] -131.5 kJ/mol).
DISSOLVED = {
    "Si": (-40.1, 0.0272),
    "Mn": (77.4, 0.046),
    "P": (-21.4, 0.030),
    "S": (-42.0, 0.030),
    "Cr": (66.5, 0.037),
}
H_DISS_C = 22.59  # C(graphite) -> [C], kJ/mol

INERT = ("Ni", "Cu", "Mo", "Sn")  # never oxidized; treated with iron's molar enthalpy


def H_metal(sp: str, T: float, liquid: bool) -> float:
    """Enthalpy of a metal-phase species (iron solvent or a dissolved element)."""
    if sp == "Fe" or sp in INERT:
        return shomate_H("Fe_l" if liquid else "Fe_s", T)
    if sp == "C":
        return table_H("Cgr", T) + H_DISS_C
    H0, cp = DISSOLVED[sp]
    return H0 + cp * (T - 1873.0)


def Cp_metal(sp: str, T: float, liquid: bool) -> float:
    if sp == "Fe" or sp in INERT:
        return shomate_Cp("Fe_l" if liquid else "Fe_s", T)
    if sp == "C":
        return table_Cp("Cgr", T)
    return DISSOLVED[sp][1]


def H_oxide(sp: str, T: float, liquid: bool) -> float:
    """Oxide enthalpy. `liquid` only switches FeO between its solid and liquid fits;
    the slag-formation term L_SLAG is added by the zone, not here."""
    if sp == "FeO":
        return shomate_H("FeO_l" if liquid else "FeO_s", T)
    if sp in ("CaO", "MgO", "Al2O3"):
        return shomate_H(sp, T)
    return table_H(sp, T)


def Cp_oxide(sp: str, T: float, liquid: bool) -> float:
    if sp == "FeO":
        return shomate_Cp("FeO_l" if liquid else "FeO_s", T)
    if sp in ("CaO", "MgO", "Al2O3"):
        return shomate_Cp(sp, T)
    return table_Cp(sp, T)


def H_gas(sp: str, T: float) -> float:
    return shomate_H(sp, T)


# Formation enthalpies at 298.15 K (kJ/mol), used for the Hess energy-balance breakdown
DHF = {
    "FeO": shomate_H("FeO_s", T_REF), "SiO2": -910.86, "CaO": shomate_H("CaO", T_REF),
    "MgO": shomate_H("MgO", T_REF), "Al2O3": shomate_H("Al2O3", T_REF), "MnO": -385.22,
    "P2O5": -1492.0, "Cr2O3": -1139.7, "CO": shomate_H("CO", T_REF),
    "CO2": shomate_H("CO2", T_REF), "H2O": -241.826, "CH4": shomate_H("CH4", T_REF),
}
# Lower heating value of methane at 298 K (kJ/mol), from the same data
LHV_CH4 = DHF["CH4"] - DHF["CO2"] - 2.0 * DHF["H2O"]


def liquidus_K(C_pct: float, Si_pct: float = 0.0, Mn_pct: float = 0.0) -> float:
    """Approximate liquidus of a low-alloy Fe-C melt (valid up to ~1 %C)."""
    return 1809.0 - 88.0 * C_pct - 8.0 * Si_pct - 5.0 * Mn_pct
