"""Induction furnace model vs published anchors.

    python scripts/validate_cif.py   -> docs/validation_cif.md and twin/induction/validation.json

Rows marked "info" are shown for reference: the source describes a different furnace or
practice, or quotes a figure the model does not reproduce (the note says why).
"""
from __future__ import annotations

import copy
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from cif_sim import HeatSim, LiningState, library, preset  # noqa: E402
from cif_sim.materials import bulk_density  # noqa: E402
from cif_sim.model import K, SIGMA, geometry  # noqa: E402
from eaf_sim.materials import scrap_comp  # noqa: E402
from eaf_sim.model import h_l, h_s  # noqa: E402
from eaf_sim.thermo import M  # noqa: E402

SRC = {
    "gpg": ("GPG 50, Efficient melting in coreless induction furnaces (2000)",
            "https://s3.us-east-1.amazonaws.com/foundrygate-uploads/artigo_1678129865682_Efficient"
            "%20melting%20in%20coreless%20induction%20furnaces.pdf"),
    "oj": ("Otto Junker and Init Inuatek, Foundry Planet 2024",
           "https://www.foundry-planet.com/d/saving-energy-when-melting-metals-in-induction-furnaces"
           "-through-practical-measures-and-by-analyzing-digital-melting-process-data/"),
    "ispat": ("IspatGuru, Steelmaking by induction furnace",
              "https://www.ispatguru.com/steelmaking-by-induction-furnace/"),
    "ispat2": ("IspatGuru, Production of steel in induction furnace",
               "https://www.ispatguru.com/production-of-steel-in-induction-furnace/"),
    "bedarkar": ("Bedarkar 2024, J. Powder Metall. Min. (Electrotherm)",
                 "https://www.omicsonline.org/open-access/carbon-flow-and-co2-emission-in-induction"
                 "-furnace-steelmaking-132886.html"),
    "domelt": ("DoMelting 2017, Steel making by induction furnace",
               "https://www.domelting.com/single-post/2017/12/30/steel-making-by-induction-furnace"),
    "wiki": ("Wikipedia, Induction furnace", "https://en.wikipedia.org/wiki/Induction_furnace"),
}


def run(name, f_kw=None, p_kw=None, lib=None, lining=None):
    f, p, e, c = preset(name)
    for obj, kw in ((f, f_kw), (p, p_kw)):
        for k, v in (kw or {}).items():
            setattr(obj, k, v)
    sim = HeatSim(f, p, e, c, lib=lib, lining=lining)
    return sim.run(), sim


def scaled_iron(cap_t: float, kw_per_t: float = 625.0):
    """The iron preset furnace resized: power per tonne kept, lining ~ size^(1/3)."""
    f, p, e, c = preset("iron")
    s = cap_t / f.cap_t
    f.cap_t = cap_t
    f.P_rated_MW = kw_per_t * cap_t / 1000.0
    f.t0_m *= s ** (1.0 / 3.0)
    f.t_min_m *= s ** (1.0 / 3.0)
    f.feeder_t_min *= s
    return f, p, e, c


def holding_kw_per_t(cap_t: float) -> float:
    """Grid power to hold a full furnace at 1450 degC, lid closed, once the lining has come to
    a steady state (average over the last hour of a 4 h hold; the converter cycles near its
    minimum power)."""
    f, p, e, c = scaled_iron(cap_t)
    p.hold_min, p.lid_open_frac, p.T_hold_C = 240.0, 0.0, 1450.0
    sim = HeatSim(f, p, e, c)
    while not (sim.phase == "hold" and sim.hold_left <= 3600.0):
        sim.step()
    e0, t0 = sim.L["el_in"], sim.t
    while sim.phase == "hold":
        sim.step()
    return (sim.L["el_in"] - e0) / (sim.t - t0) / cap_t  # kJ/s = kW


def radiation_kw(cap_t: float, T_C: float, closed: bool) -> float:
    f, _, _, _ = scaled_iron(cap_t)
    D = geometry(f)["D0"]
    q = f.eps_bath * SIGMA * math.pi * D * D / 4.0 * K["meniscus"] * ((T_C + 273.15) ** 4 - K["T_amb"] ** 4)
    return q * (f.lid_closed if closed else 1.0)


def main():
    rows = []

    def add(name, model, published, lo, hi, src, unit):
        ok = lo <= model <= hi
        near = (lo - 0.15 * abs(hi - lo) - 1e-9) <= model <= (hi + 0.15 * abs(hi - lo) + 1e-9)
        rows.append({"name": name, "model": round(model, 2), "published": published, "unit": unit,
                     "status": "within" if ok else ("near" if near else "outside"),
                     "source": SRC[src][0], "url": SRC[src][1]})

    def info(name, model, published, src, unit, note):
        rows.append({"name": name, "model": round(model, 2), "published": published, "unit": unit,
                     "status": "info", "note": note, "source": SRC[src][0], "url": SRC[src][1]})

    st, _ = run("steel")
    ir, _ = run("iron")

    # theoretical heat content
    T = 1773.15
    pct = st["chem_pct"]
    h1500 = sum(10.0 * pct[sp] / M[sp] * (h_l(sp, T) - h_s(sp, 298.15)) for sp in pct) / 3600.0
    info("Heat steel scrap to liquid at 1500 degC (theoretical)", h1500, "396 kWh/t", "ispat",
         "kWh/t", "Model uses NIST-JANAF enthalpies for Fe-0.2C; the article does not give its basis.")

    # steel mini-mill preset
    add("Steel scrap heat, electricity at the furnace (30 t, 18 MW)", st["kWh_t"],
        "540-550 kWh/t", 540, 550, "domelt", "kWh/t")
    info("Electrotherm figure for 100 % scrap", st["kWh_t"], "510 kWh/t melting + 40 auxiliaries",
         "bedarkar", "kWh/t", "The steel preset is set to typical practice (DoMelting), not the "
         "maker's best case.")
    tot = sum(st["energy_kWh_t"]["in"].values())
    add("Coil losses, share of input (steel)", 100 * st["energy_kWh_t"]["out"]["coil"] / tot,
        "17-23 %", 17, 23, "gpg", "%")
    add("Refractory consumption (cal)", st["lining"]["refractory_kg_t"], "3.4-3.6 kg/t", 3.4, 3.6,
        "domelt", "kg/t")
    add("Slag (cal: scrap dirt)", st["slag_kg_t"], "11-15 kg/t", 11, 15, "domelt", "kg/t")
    add("Direct CO2 from the furnace (steel)", 1000 * st["co2_t_t"]["direct"], "3-5 kg/t", 3, 5,
        "bedarkar", "kg/t")
    info("Last scrap charged, share of time to tap", st["last_charge_pct"],
         "within 65-70 % of the melt cycle (recommended)", "ispat2", "%",
         "Model charges whenever a portion fits; the crucible stays full to the end of melting.")

    # iron foundry preset
    add("Grey iron heat, electricity at the furnace (8 t, 5 MW)", ir["kWh_t"],
        "500-560 kWh/t (ferrous, modern furnaces)", 500, 560, "oj", "kWh/t")
    info("GPG 50 optimum for 2-10 t furnaces", ir["kWh_t"], "571-618 kWh/t", "gpg", "kWh/t",
         "Late-1990s UK furnaces, many at mains frequency; the preset is a modern MF furnace.")
    tot = sum(ir["energy_kWh_t"]["in"].values())
    add("Coil losses, share of input (iron)", 100 * ir["energy_kWh_t"]["out"]["coil"] / tot,
        "17-23 %", 17, 23, "gpg", "%")
    f, p, e, c = preset("iron")
    rows_c = []
    lin = LiningState.worn(f, f.wear_default, T_C=f.T_water_C)
    from cif_sim.model import campaign
    rows_c = campaign(f, p, e, c, 10, lining=lin, reline=False)
    add("Cold start: first heat vs a hot furnace", 100 * (rows_c[0]["kWh_t"] / rows_c[-1]["kWh_t"] - 1),
        "about +10 %", 7, 13, "gpg", "%")
    add("Holding power, 10 t furnace, lid closed", holding_kw_per_t(10.0), "10-15 kW/t", 10, 15,
        "gpg", "kW/t")
    add("Holding power, 6 t furnace, lid closed", holding_kw_per_t(6.0), "15-20 kW/t", 15, 20,
        "gpg", "kW/t")
    add("Holding power, 3 t furnace, lid closed", holding_kw_per_t(3.0), "20-30 kW/t", 20, 30,
        "gpg", "kW/t")
    add("Radiation, 10 t furnace at 1475 degC, lid open", radiation_kw(10.0, 1475.0, False),
        "130 kW", 110, 150, "gpg", "kW")
    add("Radiation, 10 t furnace at 1475 degC, lid closed", radiation_kw(10.0, 1475.0, True),
        "13 kW", 11, 15, "gpg", "kW")
    hot, _ = run("iron", p_kw={"T_tap_C": p.T_tap_C + 50.0})
    add("Tapping 50 K hotter (iron)", hot["kWh_t"] - ir["kWh_t"], "about +20 kWh/t", 15, 25, "oj",
        "kWh/t")
    rb = bulk_density(p.mix)
    lo, _ = run("iron", p_kw={"pack_factor": 1.3 / rb})
    hi, _ = run("iron", p_kw={"pack_factor": 2.0 / rb})
    add("Charge packing 2.0 -> 1.3 t/m3 (cal)", lo["kWh_t"] - hi["kWh_t"], "+25 kWh/t", 20, 30,
        "oj", "kWh/t")
    heel, _ = run("iron", p_kw={"heel_frac": 0.5})
    add("Sump-free batch melting vs a 50 % heel", 100 * (1 - ir["kWh_t"] / heel["kWh_t"]),
        "about 5 % less energy", 3, 7, "oj", "%")
    lib = library()
    ch = lib["carb"].comp
    e_kg = sum(1.0 * w / M[sp] * (h_l("C" if sp == "Ccoal" else sp, 1773.15) - h_s(sp, 298.15))
               for sp, w in ch.items()) / 3600.0
    add("Carburizer dissolved in the bath, per kg (at the meter)", e_kg / (f.eta_ps * f.eta_coil),
        "1-2 kWh/kg", 1, 2, "oj", "kWh/kg")
    f1, p1, e1, c1 = scaled_iron(1.0, 750.0)
    p1.hold_min = 0.0
    r1 = HeatSim(f1, p1, e1, c1).run()
    add("1 t furnace (750 kW), hot lining: cold charge to tap", r1["tap_time_min"],
        "within an hour", 0, 60, "wiki", "min")

    # published effects the model does not fully reproduce
    q = radiation_kw(8.0, 1450.0, False) * (1 - f.lid_closed) / 3.0  # kWh in 20 min
    info("Lid left open for 20 min (8 t, 1450 degC)", q / ir["tap_t"] / (f.eta_ps * f.eta_coil),
         "+15 kWh/t", "oj", "kWh/t", "Model counts bath radiation only; an open furnace also "
         "loses heat to the extraction air and chills the slag.")
    half, _ = run("iron", p_kw={"power_level": 0.5})
    info("Melting at half power density", half["kWh_t"] - ir["kWh_t"], "+20 kWh/t", "oj", "kWh/t",
         "Model's time-dependent losses (lining, radiation with the lid mostly closed) are "
         "smaller than the published furnace's.")
    lib = library()
    m = lib["returns"]
    kw = dict(m.scrap)
    share = p.mix["returns"]
    kw["dirt"] += 0.025 / share
    kw["metallic"] -= 0.025 / share
    m.scrap, m.comp = kw, scrap_comp(**kw)
    sand, _ = run("iron", lib=lib)
    info("25 kg/t more sand on the returns", sand["kWh_t"] - ir["kWh_t"], "+25 kWh/t", "oj",
         "kWh/t", "Model heats and melts the sand and loses the entrained metal; deslagging time "
         "is not extended.")
    f3, p3, e3, c3 = scaled_iron(3.0)
    new = HeatSim(f3, p3, e3, c3, lining=LiningState.worn(f3, 0.0)).run()
    worn = HeatSim(f3, p3, e3, c3, lining=LiningState.worn(f3, 0.8)).run()
    info("New lining -> worn lining, 3 t furnace", 100 * (worn["kWh_t"] / new["kWh_t"] - 1),
         "656 -> 598 kWh/t (-9 %) after 3 weeks", "gpg", "%",
         "In the model's MF furnace the better coupling of a thin lining is offset by more "
         "conduction; the published furnace likely ran at mains frequency, where coupling "
         "matters more.")

    out_md = os.path.join(ROOT, "docs", "validation_cif.md")
    os.makedirs(os.path.dirname(out_md), exist_ok=True)
    with open(out_md, "w") as fh:
        fh.write("# Induction furnace model vs published anchors\n\n")
        fh.write("| Check | Model | Published | Status | Source |\n|---|---|---|---|---|\n")
        for r in rows:
            note = f" ({r['note']})" if r.get("note") else ""
            fh.write(f"| {r['name']} | {r['model']} {r['unit']} | {r['published']} | "
                     f"{r['status']}{note} | [{r['source']}]({r['url']}) |\n")
    os.makedirs(os.path.join(ROOT, "twin", "induction"), exist_ok=True)
    with open(os.path.join(ROOT, "twin", "induction", "validation.json"), "w") as fh:
        json.dump(rows, fh, indent=1)
    for r in rows:
        print(f"{r['status']:8s} {r['name']:58s} {r['model']:>9} {r['unit']:8s} | {r['published']}")


if __name__ == "__main__":
    main()
