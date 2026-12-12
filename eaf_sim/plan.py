"""Turn a practice (mix %, tap target) into charge masses, buckets and flux additions."""
from __future__ import annotations

from dataclasses import dataclass, field

from .thermo import M
from .materials import METAL, expected_yield


@dataclass
class Plan:
    charge: dict                      # material key -> kg of metallics charged
    buckets: list                     # list of {key: kg} (metallics, coal, lime, dolo)
    dri_key: str | None
    dri_kg: float
    dri_lime_kg: float                # lime fed together with DRI
    dri_dolo_kg: float
    lime_kg: float
    dolo_kg: float
    coal_kg: float
    expected_tap_kg: float
    heel_pct: dict = field(default_factory=dict)   # hot-heel metal composition, wt%
    slag_estimate_kg: float = 0.0


def _oxide_sources(lib, charge: dict, inj_kg: float):
    """kg of SiO2, Al2O3, CaO, MgO, MnO the charge will bring to the slag."""
    ox = {"SiO2": 0.0, "Al2O3": 0.0, "CaO": 0.0, "MgO": 0.0, "MnO": 0.0}
    for key, kg in charge.items():
        c = lib[key].comp
        for k in ("SiO2", "Al2O3", "CaO", "MgO"):
            ox[k] += kg * c.get(k, 0.0)
        ox["SiO2"] += kg * c.get("Si", 0.0) * M["SiO2"] / M["Si"]
        ox["MnO"] += kg * c.get("Mn", 0.0) * 0.75 * M["MnO"] / M["Mn"]
    inj = lib["injc"].comp
    for k in ("SiO2", "Al2O3", "CaO", "MgO"):
        ox[k] += inj_kg * inj.get(k, 0.0)
    return ox


def flux_requirement(lib, charge, inj_kg, B2, MgO_pct, FeO_frac=0.30):
    """Lime and burnt dolomite (kg) for a CaO/SiO2 target and MgO saturation target."""
    ox = _oxide_sources(lib, charge, inj_kg)
    L, D = lib["lime"].comp, lib["dolo"].comp
    lime = dolo = 0.0
    for _ in range(40):
        S = ox["SiO2"] + L.get("SiO2", 0) * lime + D.get("SiO2", 0) * dolo
        lime = max(0.0, (B2 * S - ox["CaO"] - D["CaO"] * dolo) / L["CaO"])
        W = (S + ox["Al2O3"] + L.get("Al2O3", 0) * lime + D.get("Al2O3", 0) * dolo
             + ox["CaO"] + L["CaO"] * lime + D["CaO"] * dolo
             + ox["MgO"] + L.get("MgO", 0) * lime + D["MgO"] * dolo + ox["MnO"]) / (1.0 - FeO_frac)
        dolo = max(0.0, (MgO_pct / 100.0 * W - ox["MgO"] - L.get("MgO", 0) * lime) / D["MgO"])
    return lime, dolo, W


def make_plan(furnace, practice, lib) -> Plan:
    tap_kg = furnace.tap_t * 1000.0
    mix = {k: v for k, v in practice.mix.items() if v > 0}
    s = sum(mix.values())
    mix = {k: v / s for k, v in mix.items()}
    y = sum(f * expected_yield(lib[k]) for k, f in mix.items())
    total = tap_kg / y
    charge = {k: f * total for k, f in mix.items()}

    dri_key = next((k for k in charge if lib[k].kind == "dri"), None)
    dri_kg = charge.get(dri_key, 0.0) if dri_key else 0.0
    bucket_mat = {k: v for k, v in charge.items() if k != dri_key}
    split = [x for x in practice.bucket_split if x > 0] if bucket_mat else []
    ssum = sum(split) or 1.0
    split = [x / ssum for x in split]

    inj_est = 0.5 * practice.C_inj_max_kg_t * furnace.tap_t
    lime, dolo, W = flux_requirement(lib, charge, inj_est, practice.B2_target,
                                     practice.MgO_target_pct)
    lime = max(lime, practice.lime_min_kg_t * furnace.tap_t)
    coal = practice.coal_kg_t * furnace.tap_t if split else 0.0

    met_total = sum(charge.values())
    bucket_share = sum(bucket_mat.values()) / met_total if met_total else 0.0
    buckets = []
    for frac in split:
        b = {k: v * frac for k, v in bucket_mat.items()}
        if coal:
            b["coal"] = coal * frac
        b["lime"] = lime * bucket_share * frac
        b["dolo"] = dolo * bucket_share * frac
        buckets.append(b)

    # steady-state hot heel: tramp elements equal what the charge delivers per tonne tapped
    heel = {"C": practice.C_aim_pct, "Si": 0.0, "Mn": 0.08, "P": 0.010, "S": 0.025}
    for el in ("Cu", "Ni", "Mo", "Sn", "Cr"):
        kg = sum(v * lib[k].comp.get(el, 0.0) for k, v in charge.items())
        heel[el] = 100.0 * kg / tap_kg * (0.6 if el == "Cr" else 1.0)
    heel["Fe"] = 100.0 - sum(heel.values())

    return Plan(charge=charge, buckets=buckets, dri_key=dri_key, dri_kg=dri_kg,
                dri_lime_kg=lime * (1 - bucket_share), dri_dolo_kg=dolo * (1 - bucket_share),
                lime_kg=lime, dolo_kg=dolo, coal_kg=coal, expected_tap_kg=tap_kg,
                heel_pct=heel, slag_estimate_kg=W)
