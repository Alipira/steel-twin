"""Charge materials, grades and liquidus for the coreless induction furnace (CIF) model.

Species and helpers come from the EAF model (eaf_sim.materials). An induction furnace cannot
refine, so its charge has to be cleaner than EAF scrap: the scrap grades below carry less rust
and dirt than the EAF library, and every scrap also has a spread on P and S (Monte Carlo),
because nothing in the furnace removes them.

All values are ASSUMED TYPICAL figures for a simulator, not supplier data; scrap dirt is
set so the steel preset's slag matches the 11-15 kg/t reported for IF steelmaking. Prices are
illustrative ($/t). Bulk densities are as-charged (cut to size, not baled), t/m3. Cutting
oil on turnings burns off in the crucible mouth and is not modelled.
"""
from __future__ import annotations

import copy

from eaf_sim.materials import (FEO_PER_FE, METAL, RESIDUALS, Material, _norm, _scrap, clamp,
                               default_library, sample_material)
from eaf_sim.thermo import M

# t/m3 as charged into the crucible (IspatGuru: aim for >= 1.3 t/m3)
BULK = {"shred": 1.40, "hms1": 1.20, "ps": 1.60, "bush": 1.60, "turn": 0.90, "pig": 3.50,
        "fpig": 3.50, "returns": 2.00, "dri": 1.70, "carb": 0.70, "fesi": 1.60, "femn": 3.20}

# Heat of solution of alloys relative to the model's dissolved-element states at 298 K,
# kJ per kg of alloy (true enthalpy of the alloy minus the model's species sum).
#   FeSi75: Si mostly free + FeSi2 (dHf ~ -81 kJ/mol) -> +1870 kJ/kg (dissolving is exothermic)
#   FeMn HC: carbides (Mn7C3, ~ -37 kJ per mol C) -> -406 kJ/kg (endothermic, chills the bath)
DH_ALLOY = {"fesi": 1870.0, "femn": -406.0}


def library() -> dict:
    """Material library for induction melting (steel mini-mill and iron foundry)."""
    eaf = default_library()
    sd = lambda cu, sn, ni, cr, mo, p, s: {"Cu": cu, "Sn": sn, "Ni": ni, "Cr": cr, "Mo": mo,
                                           "P": p, "S": s}
    lib = [
        _scrap("shred", "Shredded (E40)", 385.0, sd(0.04, 0.004, 0.02, 0.025, 0.005, 0.004, 0.005),
               0.008, metallic=0.988, rust=0.008, dirt=0.004, C=0.12, Si=0.08, Mn=0.40, P=0.015,
               S=0.020, Cu=0.20, Sn=0.015, Ni=0.08, Cr=0.09, Mo=0.015),
        _scrap("hms1", "HMS 1, cut", 378.0, sd(0.05, 0.005, 0.025, 0.03, 0.007, 0.005, 0.006),
               0.012, metallic=0.977, rust=0.015, dirt=0.008, C=0.18, Si=0.15, Mn=0.55, P=0.020,
               S=0.025, Cu=0.20, Sn=0.016, Ni=0.09, Cr=0.10, Mo=0.020),
        _scrap("ps", "Plate & structural, cut", 392.0, sd(0.04, 0.003, 0.02, 0.02, 0.006, 0.004,
                                                           0.004),
               0.010, metallic=0.982, rust=0.012, dirt=0.006, C=0.18, Si=0.20, Mn=0.80, P=0.018,
               S=0.020, Cu=0.18, Sn=0.010, Ni=0.08, Cr=0.08, Mo=0.020),
        _scrap("bush", "Busheling / punchings", 415.0, sd(0.01, 0.0015, 0.01, 0.01, 0.003, 0.002,
                                                          0.002),
               0.006, metallic=0.992, rust=0.005, dirt=0.003, C=0.06, Si=0.02, Mn=0.25, P=0.012,
               S=0.012, Cu=0.04, Sn=0.004, Ni=0.03, Cr=0.04, Mo=0.008),
        _scrap("turn", "Turnings (E5M)", 300.0, sd(0.07, 0.007, 0.06, 0.08, 0.015, 0.005, 0.008),
               0.020, metallic=0.964, rust=0.030, dirt=0.006, C=0.35, Si=0.20,
               Mn=0.70, P=0.025, S=0.040, Cu=0.30, Sn=0.025, Ni=0.20, Cr=0.30, Mo=0.050),
        _scrap("returns", "Foundry returns (grey iron)", 350.0,
               sd(0.05, 0.004, 0.01, 0.03, 0.005, 0.008, 0.012), 0.006,
               metallic=0.985, rust=0.003, dirt=0.012, C=3.30, Si=2.00, Mn=0.60, P=0.05,
               S=0.08, Cu=0.30, Sn=0.02, Ni=0.03, Cr=0.15, Mo=0.02),
        copy.deepcopy(eaf["pig"]),
        Material("fpig", "Foundry pig iron", "pig",
                 _norm({"C": 0.040, "Si": 0.022, "Mn": 0.006, "P": 0.0007, "S": 0.00025,
                        "Cu": 0.0001, "Sn": 0.00001, "Ni": 0.0002, "Cr": 0.0003, "Mo": 0.00005,
                        "Fe": 1 - 0.040 - 0.022 - 0.006 - 0.0007 - 0.00025 - 0.0001 - 0.00001
                        - 0.0002 - 0.0003 - 0.00005}),
                 450.0, 1.90, {}, 0.0),
        copy.deepcopy(eaf["dri"]),
        Material("carb", "Carburizer (graphite)", "carb",
                 _norm({"Ccoal": 0.985, "S": 0.0005, "SiO2": 0.008, "Al2O3": 0.004,
                        "CaO": 0.002, "MgO": 0.0005}), 700.0),
        Material("fesi", "FeSi 75", "alloy",
                 _norm({"Si": 0.75, "Fe": 0.235, "C": 0.002, "Al2O3": 0.013}), 1500.0),
        Material("femn", "FeMn HC", "alloy",
                 _norm({"Mn": 0.75, "C": 0.07, "Fe": 0.17, "Si": 0.01}), 1100.0, 1.40),
    ]
    out = {m.key: m for m in lib}
    out["pig"].name = "Pig iron (basic)"
    return out


# Illustrative product specifications, wt%. "aim" is hit by trimming after the sample (an
# element above aim + tol cannot be removed in an induction furnace); "max" limits cannot be
# corrected at all.
GRADES = {
    "rebar": {"name": "Rebar billet", "family": "steel",
              "aim": {"C": 0.22, "Si": 0.20, "Mn": 0.80},
              "tol": {"C": 0.04, "Si": 0.06, "Mn": 0.10},
              "max": {"P": 0.050, "S": 0.050, "Cu": 0.40, "Sn": 0.040, "Ni": 0.30, "Cr": 0.30,
                      "Mo": 0.10}},
    "wire": {"name": "Low-carbon wire rod", "family": "steel",
             "aim": {"C": 0.10, "Si": 0.15, "Mn": 0.50},
             "tol": {"C": 0.03, "Si": 0.05, "Mn": 0.08},
             "max": {"P": 0.025, "S": 0.025, "Cu": 0.20, "Sn": 0.020, "Ni": 0.15, "Cr": 0.15,
                     "Mo": 0.05}},
    "grey": {"name": "Grey iron (EN-GJL-250 type)", "family": "iron",
             "aim": {"C": 3.30, "Si": 2.00, "Mn": 0.60},
             "tol": {"C": 0.06, "Si": 0.10, "Mn": 0.10},
             "max": {"P": 0.10, "S": 0.12, "Cr": 0.30, "Sn": 0.10, "Cu": 1.00, "Ni": 1.00,
                     "Mo": 0.20}},
    "ductile": {"name": "Ductile base iron (EN-GJS-400 type)", "family": "iron",
                "aim": {"C": 3.60, "Si": 1.60, "Mn": 0.25},
                "tol": {"C": 0.06, "Si": 0.10, "Mn": 0.08},
                "max": {"P": 0.05, "S": 0.020, "Cr": 0.08, "Sn": 0.02, "Cu": 0.80, "Ni": 0.50,
                        "Mo": 0.05}},
}


def liquidus_K(C: float, Si: float = 0.0, Mn: float = 0.0, P: float = 0.0) -> float:
    """Liquidus of Fe-C melts from steel to hypoeutectic cast iron (wt%).

    Steel (C <= 1 %): 1809 - 88 C - 8 Si - 5 Mn  (same as the EAF model).
    Cast iron (C >= 2 %): Heine, T_L = 1569 - 97.3 (C + 0.25 Si + 0.5 P) degC, CE capped at 4.3.
    Linear blend between 1 and 2 %C.
    """
    steel = 1809.0 - 88.0 * C - 8.0 * Si - 5.0 * Mn
    if C <= 1.0:
        return steel
    ce = min(C + 0.25 * Si + 0.5 * P, 4.3)
    iron = 1569.0 - 97.3 * ce + 273.15
    if C >= 2.0:
        return iron
    w = C - 1.0
    return (1.0 - w) * steel + w * iron


def expected_yield(mat: Material) -> float:
    """Planning estimate of liquid metal per kg charged (no oxygen blowing: C and Si stay)."""
    c = mat.comp
    if mat.kind in ("scrap", "pig"):
        met = sum(c.get(k, 0.0) for k in METAL)
        return (met + 0.3 * c.get("FeO", 0.0) / FEO_PER_FE) * 0.985
    if mat.kind in ("dri", "hbi"):
        fe_in_feo = c["FeO"] / FEO_PER_FE
        reducible = min(fe_in_feo, c["C"] / M["C"] * M["Fe"])
        return (c["Fe"] + 0.9 * reducible) * 0.98
    return 0.0


def bulk_density(mix: dict) -> float:
    """t/m3 of a mix (volume-additive) - mix given as mass shares."""
    s = sum(v for v in mix.values() if v > 0)
    inv = sum(v / s / BULK.get(k, 1.5) for k, v in mix.items() if v > 0)
    return 1.0 / inv if inv > 0 else 1.5


__all__ = ["BULK", "DH_ALLOY", "GRADES", "library", "liquidus_K", "expected_yield",
           "bulk_density", "sample_material", "RESIDUALS", "METAL", "clamp"]
