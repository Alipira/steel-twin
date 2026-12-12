"""Charge materials: compositions, prices and uncertainty.

All compositions are mass fractions summing to 1. Species:
  metal   Fe C Si Mn P S Cr Ni Cu Mo Sn   (dissolved in the metallic part)
  oxides  FeO SiO2 CaO MgO Al2O3           (rust, dirt, DRI gangue, ash, fluxes)
  Ccoal   free carbon (charge coal, injection carbon)

Values are ASSUMED TYPICAL figures for a first-principles simulator, not supplier
data. Residual (Cu, Sn, Ni, Cr, Mo) means sit below the EU-27 steel scrap
specification aims (e.g. E3 Cu <= 0.25 %, EHRB Cu <= 0.45 %). Prices are
illustrative defaults; the HMS 1&2 80:20 anchor is SteelOrbis CFR Turkey,
18-23 Aug 2026 ($372/t). Replace all of them with plant data.
"""
from __future__ import annotations

import copy
import math
import random
from dataclasses import dataclass, field

from .thermo import M

METAL = ("Fe", "C", "Si", "Mn", "P", "S", "Cr", "Ni", "Cu", "Mo", "Sn")
OXIDES = ("FeO", "SiO2", "CaO", "MgO", "Al2O3")
RESIDUALS = ("Cu", "Sn", "Ni", "Cr", "Mo")
FEO_PER_FE = M["FeO"] / M["Fe"]  # 1.2865


@dataclass
class Material:
    key: str
    name: str
    kind: str  # scrap | pig | dri | hbi | coal | injc | lime | dolo
    comp: dict
    price: float  # $/t
    co2_precursor: float = 0.0  # tCO2/t embedded upstream (CBAM precursor); assumed
    residual_sd: dict = field(default_factory=dict)  # sd of residuals, wt% of metallic part
    metallic_sd: float = 0.0  # sd of metallic fraction (scrap yield uncertainty)
    dri: dict | None = None  # DRI/HBI recipe (met, C, gangue...) for re-sampling
    scrap: dict | None = None  # scrap recipe for re-sampling

    @property
    def is_metallic(self) -> bool:
        return self.kind in ("scrap", "pig", "dri", "hbi")


def _norm(comp: dict) -> dict:
    s = sum(comp.values())
    return {k: v / s for k, v in comp.items() if v > 0}


def scrap_comp(metallic, rust, dirt, C, Si, Mn, P, S, Cu, Sn, Ni, Cr, Mo, oil_C=0.0):
    """Composition of a scrap grade. Element inputs are wt% of the metallic part."""
    el = {"C": C, "Si": Si, "Mn": Mn, "P": P, "S": S, "Cu": Cu, "Sn": Sn, "Ni": Ni,
          "Cr": Cr, "Mo": Mo}
    comp = {k: metallic * v / 100.0 for k, v in el.items()}
    comp["Fe"] = metallic * (1.0 - sum(el.values()) / 100.0)
    comp["FeO"] = rust
    comp["SiO2"] = dirt * 0.60
    comp["Al2O3"] = dirt * 0.25
    comp["CaO"] = dirt * 0.10
    comp["MgO"] = dirt * 0.05
    if oil_C:
        comp["Ccoal"] = oil_C
    return _norm(comp)


def dri_comp(met, C, SiO2, Al2O3, CaO, MgO, P=0.0005, S=0.00006, Cu=0.00002):
    """DRI/HBI: metallization `met` = Fe_met/Fe_tot. Fractions as mass fractions."""
    minor = C + SiO2 + Al2O3 + CaO + MgO + P + S + Cu
    fe_tot = (1.0 - minor) / (met + (1.0 - met) * FEO_PER_FE)
    comp = {"Fe": met * fe_tot, "FeO": (1.0 - met) * fe_tot * FEO_PER_FE, "C": C,
            "SiO2": SiO2, "Al2O3": Al2O3, "CaO": CaO, "MgO": MgO, "P": P, "S": S, "Cu": Cu}
    return _norm(comp)


def _scrap(key, name, price, sd, msd=0.012, **kw):
    return Material(key, name, "scrap", scrap_comp(**kw), price, 0.0, sd, msd, scrap=kw)


def _dri(key, name, kind, price, co2, **kw):
    return Material(key, name, kind, dri_comp(**kw), price, co2, {}, 0.0, dri=kw)


def default_library() -> dict:
    lib = [
        _scrap("hms", "HMS 1&2 80:20", 372.0,
               {"Cu": 0.05, "Sn": 0.005, "Ni": 0.025, "Cr": 0.03, "Mo": 0.007}, 0.015,
               metallic=0.930, rust=0.040, dirt=0.025, C=0.20, Si=0.15, Mn=0.55, P=0.020,
               S=0.030, Cu=0.22, Sn=0.018, Ni=0.09, Cr=0.10, Mo=0.020),
        _scrap("shred", "Shredded (E40)", 385.0,
               {"Cu": 0.04, "Sn": 0.004, "Ni": 0.02, "Cr": 0.025, "Mo": 0.005}, 0.010,
               metallic=0.955, rust=0.020, dirt=0.020, C=0.12, Si=0.08, Mn=0.40, P=0.015,
               S=0.020, Cu=0.20, Sn=0.015, Ni=0.08, Cr=0.09, Mo=0.015),
        _scrap("bush", "Busheling / new production", 415.0,
               {"Cu": 0.01, "Sn": 0.0015, "Ni": 0.01, "Cr": 0.01, "Mo": 0.003}, 0.006,
               metallic=0.985, rust=0.010, dirt=0.005, C=0.06, Si=0.02, Mn=0.25, P=0.012,
               S=0.012, Cu=0.04, Sn=0.004, Ni=0.03, Cr=0.04, Mo=0.008),
        _scrap("ps", "Plate & structural (E3)", 392.0,
               {"Cu": 0.04, "Sn": 0.003, "Ni": 0.02, "Cr": 0.02, "Mo": 0.006}, 0.010,
               metallic=0.945, rust=0.035, dirt=0.020, C=0.18, Si=0.20, Mn=0.80, P=0.018,
               S=0.020, Cu=0.18, Sn=0.010, Ni=0.08, Cr=0.08, Mo=0.020),
        _scrap("rebar", "Rebar & merchant (EHRB)", 360.0,
               {"Cu": 0.06, "Sn": 0.006, "Ni": 0.03, "Cr": 0.03, "Mo": 0.008}, 0.012,
               metallic=0.945, rust=0.035, dirt=0.020, C=0.25, Si=0.20, Mn=0.70, P=0.025,
               S=0.025, Cu=0.35, Sn=0.025, Ni=0.12, Cr=0.12, Mo=0.030),
        _scrap("turn", "Turnings (E5M)", 300.0,
               {"Cu": 0.07, "Sn": 0.007, "Ni": 0.06, "Cr": 0.08, "Mo": 0.015}, 0.020,
               metallic=0.920, rust=0.050, dirt=0.010, oil_C=0.020, C=0.35, Si=0.20,
               Mn=0.70, P=0.025, S=0.040, Cu=0.30, Sn=0.025, Ni=0.20, Cr=0.30, Mo=0.050),
        _scrap("local", "Domestic mixed scrap", 260.0,
               {"Cu": 0.08, "Sn": 0.008, "Ni": 0.03, "Cr": 0.04, "Mo": 0.008}, 0.020,
               metallic=0.925, rust=0.040, dirt=0.030, C=0.20, Si=0.15, Mn=0.50, P=0.025,
               S=0.035, Cu=0.28, Sn=0.022, Ni=0.10, Cr=0.12, Mo=0.020),
        Material("pig", "Pig iron (cold)", "pig",
                 _norm({"C": 0.043, "Si": 0.006, "Mn": 0.004, "P": 0.0010, "S": 0.0003,
                        "Cu": 0.00005, "Sn": 0.00001, "Ni": 0.0001, "Cr": 0.0002,
                        "Fe": 1 - 0.043 - 0.006 - 0.004 - 0.001 - 0.0003 - 0.00005
                        - 0.00001 - 0.0001 - 0.0002}),
                 400.0, 1.90, {}, 0.0),
        _dri("hbi", "HBI", "hbi", 330.0, 0.60, met=0.935, C=0.012, SiO2=0.020,
             Al2O3=0.009, CaO=0.006, MgO=0.003, P=0.0003),
        _dri("dri", "DRI (gas-based)", "dri", 250.0, 0.60, met=0.930, C=0.020, SiO2=0.028,
             Al2O3=0.012, CaO=0.007, MgO=0.003, P=0.0005),
        Material("coal", "Charge carbon", "coal",
                 _norm({"Ccoal": 0.86, "SiO2": 0.07, "Al2O3": 0.04, "CaO": 0.02,
                        "MgO": 0.01}), 280.0),
        Material("injc", "Injection carbon", "injc",
                 _norm({"Ccoal": 0.88, "SiO2": 0.06, "Al2O3": 0.04, "CaO": 0.01,
                        "MgO": 0.01}), 320.0),
        Material("lime", "Burnt lime", "lime",
                 _norm({"CaO": 0.95, "MgO": 0.02, "SiO2": 0.02, "Al2O3": 0.01}), 120.0),
        Material("dolo", "Burnt dolomite", "dolo",
                 _norm({"CaO": 0.57, "MgO": 0.39, "SiO2": 0.02, "Al2O3": 0.02}), 130.0),
    ]
    return {m.key: m for m in lib}


# Illustrative product residual limits (wt%). Edit to your own specifications.
GRADES = {
    "rebar": {"name": "Rebar billet", "Cu": 0.40, "Sn": 0.040, "Ni": 0.30, "Cr": 0.30,
              "Mo": 0.10},
    "wire": {"name": "Wire rod (drawing)", "Cu": 0.20, "Sn": 0.020, "Ni": 0.15, "Cr": 0.15,
             "Mo": 0.05},
    "flat": {"name": "Flat (deep drawing)", "Cu": 0.10, "Sn": 0.012, "Ni": 0.08, "Cr": 0.08,
             "Mo": 0.03},
}


def with_dri_params(mat: Material, **changes) -> Material:
    """Copy of a DRI/HBI material with changed recipe (met, C, SiO2, ...)."""
    new = copy.deepcopy(mat)
    new.dri.update(changes)
    new.comp = dri_comp(**new.dri)
    return new


def _tnorm(rng: random.Random, mu: float, sd: float, lo: float, hi: float) -> float:
    if sd <= 0:
        return mu
    for _ in range(50):
        x = rng.gauss(mu, sd)
        if lo <= x <= hi:
            return x
    return min(max(mu, lo), hi)


def sample_material(mat: Material, rng: random.Random, dri_sd: dict | None = None) -> Material:
    """One random realisation of a material's composition (for Monte Carlo)."""
    if mat.scrap is not None:
        kw = dict(mat.scrap)
        for el, sd in mat.residual_sd.items():
            kw[el] = _tnorm(rng, kw[el], sd, 0.0, 3.0 * kw[el] + 3 * sd)
        m0 = kw["metallic"]
        m1 = _tnorm(rng, m0, mat.metallic_sd, m0 - 0.06, min(0.995, m0 + 0.04))
        # shift the difference into rust/dirt in their existing proportion
        nonmet = kw["rust"] + kw["dirt"] + kw.get("oil_C", 0.0)
        scale = (1.0 - m1) / nonmet if nonmet > 0 else 1.0
        kw["metallic"] = m1
        kw["rust"] *= scale
        kw["dirt"] *= scale
        if "oil_C" in kw:
            kw["oil_C"] *= scale
        new = copy.deepcopy(mat)
        new.comp = scrap_comp(**kw)
        new.scrap = kw
        return new
    if mat.dri is not None:
        sd = dri_sd or {"met": 0.008, "C": 0.0025, "gangue": 0.08}
        kw = dict(mat.dri)
        kw["met"] = _tnorm(rng, kw["met"], sd["met"], 0.85, 0.97)
        kw["C"] = _tnorm(rng, kw["C"], sd["C"], 0.002, 0.05)
        g = _tnorm(rng, 1.0, sd["gangue"], 0.7, 1.3)
        for k in ("SiO2", "Al2O3", "CaO", "MgO"):
            kw[k] *= g
        new = copy.deepcopy(mat)
        new.dri = kw
        new.comp = dri_comp(**kw)
        return new
    return mat


def molar(comp: dict, mass_kg: float) -> dict:
    """kg of material -> mol of each species."""
    return {sp: mass_kg * w / M[sp] for sp, w in comp.items()}


def metallic_part_pct(comp: dict) -> dict:
    """Composition of the metallic part only, wt%."""
    met = sum(comp.get(k, 0.0) for k in METAL)
    return {k: 100.0 * comp.get(k, 0.0) / met for k in METAL} if met > 0 else {}


def expected_yield(mat: Material) -> float:
    """Planning estimate of liquid steel per kg charged (the simulator computes the real one)."""
    c = mat.comp
    if mat.kind == "scrap":
        met = sum(c.get(k, 0.0) for k in METAL) - c.get("C", 0.0) - c.get("Si", 0.0)
        return met * 0.975
    if mat.kind == "pig":
        return (1.0 - c["C"] - c["Si"] - 0.7 * c["Mn"]) * 0.975
    if mat.kind in ("dri", "hbi"):
        fe_in_feo = c["FeO"] / FEO_PER_FE
        reducible = min(fe_in_feo, c["C"] / M["C"] * M["Fe"] * 0.95)
        return (c["Fe"] + 0.9 * reducible + 0.3 * (fe_in_feo - reducible)) * 0.985
    return 0.0


def clamp(x, lo, hi):
    return lo if x < lo else (hi if x > hi else x)


__all__ = ["Material", "default_library", "GRADES", "METAL", "OXIDES", "RESIDUALS",
           "sample_material", "with_dri_params", "molar", "expected_yield",
           "metallic_part_pct", "scrap_comp", "dri_comp", "clamp", "math"]
