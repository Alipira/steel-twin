"""Monte Carlo over charge uncertainty for the induction furnace.

The plan (charge masses, early carburizer) is made on nominal materials; every heat melts one
random realisation. C, Si and Mn are trimmed after the sample, so they land on aim unless the
charge already overshoots; P, S and the residuals cannot be corrected in an induction furnace,
so their spread is what the charge planner has to cover.
"""
from __future__ import annotations

import random
import statistics

from eaf_sim.montecarlo import _pct

from .materials import GRADES, library, sample_material
from .model import HeatSim, make_plan

ELEMENTS = ("C", "Si", "Mn", "P", "S", "Cu", "Sn", "Ni", "Cr", "Mo")


def monte_carlo(furnace, practice, env, econ, n=200, seed=1, lib=None, keep=False):
    rng = random.Random(seed)
    base = lib or library()
    plan = make_plan(furnace, practice, base)
    g = GRADES.get(practice.grade, GRADES["rebar"])
    rows = []
    for _ in range(n):
        lib_i = {k: sample_material(m, rng) for k, m in base.items()}
        rows.append(HeatSim(furnace, practice, env, econ, lib=lib_i, plan=plan).run())
    out = {"n": n, "grade": practice.grade, "limits": dict(g["max"]), "aim": dict(g["aim"])}
    for key in ("kWh_t", "tap_t", "yield_pct", "tap_to_tap_min", "cost_total_usd_t"):
        xs = [r[key] for r in rows]
        out[key] = {"mean": statistics.fmean(xs), "p05": _pct(xs, 0.05), "p50": _pct(xs, 0.5),
                    "p95": _pct(xs, 0.95)}
    out["elements"] = {}
    for el in ELEMENTS:
        xs = [r["chem_pct"].get(el, 0.0) for r in rows]
        d = {"mean": statistics.fmean(xs), "p05": _pct(xs, 0.05), "p50": _pct(xs, 0.5),
             "p95": _pct(xs, 0.95)}
        if el in g["max"]:
            d["limit"] = g["max"][el]
            d["p_offspec"] = sum(x > g["max"][el] for x in xs) / n
        if el in g["aim"]:
            d["p_offspec"] = sum((el + " high") in r["off_spec"] or (el + " low") in r["off_spec"]
                                 for r in rows) / n
        out["elements"][el] = d
    out["p_any_offspec"] = sum(bool(r["off_spec"]) for r in rows) / n
    if keep:
        out["rows"] = rows
    return out
