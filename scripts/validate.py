"""Calibration report: simulator vs published anchors.

    python scripts/validate.py          -> docs/validation.md and twin/validation.json
"""
from __future__ import annotations

import copy
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from eaf_sim import default_library, preset, with_dri_params  # noqa: E402
from eaf_sim.model import HeatSim  # noqa: E402
from eaf_sim.thermo import L_SLAG, DHF, M, H_oxide, shomate_H  # noqa: E402

SRC = {
    "ispat": ("IspatGuru, Use of DRI in EAF",
              "https://www.ispatguru.com/use-of-direct-reduced-iron-in-electric-arc-furnace/"),
    "kirschen": ("Kirschen et al. 2011, Energy",
                 "https://www.sciencedirect.com/science/article/abs/pii/S036054421100524X"),
    "midrex": ("Midrex, Impact of hydrogen DRI on EAF steelmaking",
               "https://www.midrex.com/tech-article/impact-of-hydrogen-dri-on-eaf-steelmaking/"),
    "hbi": ("Metals 2020, 10(3), 311 (HBI-charged EAF)", "https://mdpi.com/2075-4701/10/3/311/htm"),
    "kohle": ("Koehle model, Metals article PDF", "https://d-nb.info/124325095X/34"),
    "losses": ("Energy 2012, electrical and cooling losses in EAFs",
               "https://www.sciencedirect.com/science/article/abs/pii/S0360544212002150"),
    "nist": ("NIST Chemistry WebBook (JANAF)", "https://webbook.nist.gov/chemistry/"),
    "wiki": ("Wikipedia, Electric arc furnace", "https://en.wikipedia.org/wiki/Electric_arc_furnace"),
}


def run(fur, pr, env, eco, lib=None):
    return HeatSim(fur, pr, env, eco, lib=lib).run()


def sized_turkey(tap_t: float, p_max: float, heel_t: float):
    """Turkey preset rescaled to another furnace size; lance, injection and burner flows scale with tap."""
    fur, pr, env, eco = preset("turkey")
    k = (tap_t / fur.tap_t) ** (2.0 / 3.0)
    for name in ("P_wall_on_MW", "P_wall_off_MW", "P_roof_open_MW", "air_on_Nm3_min", "air_off_Nm3_min"):
        setattr(fur, name, getattr(fur, name) * k)
    s = tap_t / fur.tap_t
    fur.tap_t, fur.P_max_MW, fur.heel_t, fur.P_min_MW = tap_t, p_max, heel_t, 0.125 * p_max
    pr.O2_Nm3_min *= s
    pr.C_inj_kg_min *= s
    pr.NG_Nm3_min *= s
    return fur, pr, env, eco


def kohle(r, lib) -> float:
    """Koehle's empirical electric-energy benchmark for the same heat (no furnace factor)."""
    GA = r["tap_t"]
    ch = r["charged_kg"]
    met = sum(v for k, v in ch.items() if lib[k].is_metallic) / 1000.0
    dri = sum(v for k, v in ch.items() if lib[k].kind in ("dri", "hbi")) / 1000.0
    shr = ch.get("shred", 0.0) / 1000.0
    gz = (ch.get("lime", 0.0) + ch.get("dolo", 0.0)) / 1000.0
    return (375 + 400 * (met / GA - 1) + 80 * dri / GA - 50 * shr / GA + 1000 * gz / GA
            + 0.3 * (r["T_tap_C"] - 1600) + 1.0 * r["tap_to_tap_min"] - 8 * r["NG_Nm3_t"]
            - 4.3 * r["O2_lance_Nm3_t"])


def main():
    rows = []
    lib = default_library()

    def add(name, model, published, lo, hi, src, unit):
        ok = lo <= model <= hi
        near = (lo - 0.15 * abs(hi - lo) - 1e-9) <= model <= (hi + 0.15 * abs(hi - lo) + 1e-9)
        rows.append({"name": name, "model": round(model, 2), "published": published,
                     "unit": unit, "status": "within" if ok else ("near" if near else "outside"),
                     "source": SRC[src][0], "url": SRC[src][1]})

    # thermodynamic anchors
    h_fe = shomate_H("Fe_l", 1873.15) / M["Fe"] / 3.6
    add("Liquid iron enthalpy at 1600 degC", h_fe, "~375 kWh/t", 370, 380, "nist", "kWh/t")
    comp = {"FeO": 0.30, "CaO": 0.35, "SiO2": 0.15, "MgO": 0.10, "Al2O3": 0.06, "MnO": 0.04}
    hs = sum(w * (H_oxide(sp, 1873.15, sp == "FeO") - DHF[sp]) / M[sp] for sp, w in comp.items())
    hs = (hs + L_SLAG * (1 - comp["FeO"])) / 3.6
    add("Slag melting + heating to 1600 degC", hs, "~530 kWh/t", 480, 580, "ispat", "kWh/t")

    h_melt = (shomate_H("Fe_l", 1811.0) - shomate_H("Fe_s", 298.15)) / M["Fe"] / 3.6
    rows.append({"name": "Heat and melt iron at its melting point (theoretical minimum)",
                 "model": round(h_melt, 1), "published": "300 kWh/t quoted for scrap steel", "unit": "kWh/t",
                 "status": "info", "source": SRC["wiki"][0], "url": SRC["wiki"][1]})

    # Turkey scrap reference
    fur, pr, env, eco = preset("turkey")
    tr = run(fur, pr, env, eco)
    add("Typical EAF electrical energy", tr["kWh_t"], "about 440 kWh/t", 400, 480, "wiki", "kWh/t")
    add("Scrap heat, electrical energy", tr["kWh_t"], "400-435 kWh/t (100 % cold scrap)", 400,
        435, "ispat", "kWh/t")
    rows.append({"name": "Koehle's generic regression for the same heat (reference)",
                 "model": round(kohle(tr, lib), 1), "published": f"simulator: {tr['kWh_t']:.0f}",
                 "unit": "kWh/t", "status": "info", "source": SRC["kohle"][0],
                 "url": SRC["kohle"][1]})
    add("Tap-to-tap time", tr["tap_to_tap_min"], "45-69 min (5 industrial EAFs)", 45, 69,
        "kohle", "min")
    r90 = run(*sized_turkey(90.0, 51.0, 15.0))
    add("Tap-to-tap, 90 t furnace with a 60 MVA transformer", r90["tap_to_tap_min"], "60-70 min", 60, 70,
        "wiki", "min")
    r80 = run(*sized_turkey(80.0, 60.0, 13.0))
    add("Tap-to-tap, mid-sized 80 t furnace", r80["tap_to_tap_min"], "about 50 min", 45, 55, "wiki", "min")
    r300 = run(*sized_turkey(300.0, 255.0, 50.0))
    add("Energy to melt a 300 t heat at 300 MVA", r300["MWh"], "about 132 MWh", 120, 145, "wiki", "MWh")
    add("Power-on time, 300 t heat at 300 MVA", r300["power_on_min"], "about 37 min", 31.5, 42.5, "wiki", "min")
    el_loss = tr["energy_kWh_t"]["out"]["electrical_losses"]
    tot_in = sum(tr["energy_kWh_t"]["in"].values())
    add("Electrical losses, share of total input", 100 * el_loss / tot_in, "5.5-9 %", 5.5, 9.0,
        "losses", "%")
    cool = tr["energy_kWh_t"]["out"]["cooling"]
    add("Cooling losses, share of total input", 100 * cool / tot_in, "10-40 %", 10, 40,
        "losses", "%")
    p2 = copy.deepcopy(pr)
    p2.T_tap_C += 20
    d = (run(fur, p2, env, eco)["kWh_t"] - tr["kWh_t"]) / 20
    add("Tapping temperature sensitivity", d, "+0.3 kWh/t per degC", 0.2, 0.4, "kohle", "kWh/t/degC")
    p2 = copy.deepcopy(pr)
    p2.NG_Nm3_min *= 1.5
    r2 = run(fur, p2, env, eco)
    d = (r2["kWh_t"] - tr["kWh_t"]) / (r2["NG_Nm3_t"] - tr["NG_Nm3_t"])
    add("Burner gas sensitivity", d, "-8 kWh/t per Nm3/t", -10, -6, "kohle", "kWh per Nm3")

    # Iran DRI references
    fur, pr, env, eco = preset("iran")
    ir = run(fur, pr, env, eco)
    base = {}
    for x in (0.0, 1.0):
        p2 = copy.deepcopy(pr)
        p2.mix = {k: v for k, v in {"dri": x, "shred": 1 - x}.items() if v > 0}
        p2.bucket_split = [0.6, 0.4] if x < 0.5 else [1.0]
        p2.coal_kg_t = 10.0 * (1 - x)
        base[x] = run(fur, p2, env, eco)
    add("~100 % DRI heat, electrical energy", base[1.0]["kWh_t"],
        "635 kWh/t at 98 % DRI; range 310-640", 550, 650, "ispat", "kWh/t")
    add("DRI penalty, 0 -> 100 % DRI vs clean scrap", base[1.0]["kWh_t"] - base[0.0]["kWh_t"],
        "+129 (HBI, 1.29 per %) to +145 (14.5 per 10 %)", 100, 160, "hbi", "kWh/t")
    p2 = copy.deepcopy(pr)
    p2.dri_T_C = 600
    d = (run(fur, p2, env, eco)["kWh_t"] - ir["kWh_t"]) / 5.75 / 0.85
    add("Hot DRI charging, per 100 degC (100 % DRI basis)", d, "-20 to -30 kWh/t", -30, -20,
        "midrex", "kWh/t per 100 degC")
    lib2 = default_library()
    lib2["dri"] = with_dri_params(lib2["dri"], SiO2=0.028 + 0.0055, Al2O3=0.012 + 0.0025,
                                  CaO=0.007 + 0.0014, MgO=0.003 + 0.0006)
    d = (run(fur, pr, env, eco, lib2)["kWh_t"] - ir["kWh_t"]) / 1.0 / 0.85
    add("Gangue +1 % (100 % DRI basis)", d, "~+10-20 kWh/t (rule of thumb)", 10, 20, "ispat",
        "kWh/t per %")
    add("DRI feed rate used", pr.dri_feed_kg_min_MW, "27-35 kg/min per MW", 27, 35, "kirschen",
        "kg/min/MW")

    out_md = os.path.join(ROOT, "docs", "validation.md")
    os.makedirs(os.path.dirname(out_md), exist_ok=True)
    with open(out_md, "w") as fh:
        fh.write("# Simulator calibration vs published anchors\n\n")
        fh.write("| Check | Model | Published | Status | Source |\n|---|---|---|---|---|\n")
        for r in rows:
            fh.write(f"| {r['name']} | {r['model']} {r['unit']} | {r['published']} | "
                     f"{r['status']} | [{r['source']}]({r['url']}) |\n")
    with open(os.path.join(ROOT, "twin", "validation.json"), "w") as fh:
        json.dump(rows, fh, indent=1)
    for r in rows:
        print(f"{r['status']:8s} {r['name']:52s} {r['model']:>9} {r['unit']:18s} | {r['published']}")


if __name__ == "__main__":
    main()
