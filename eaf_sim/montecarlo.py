"""Monte Carlo over charge-material uncertainty (scrap residuals and yield, DRI quality).

The planner sees nominal materials (what the buyer thinks arrived); each simulated heat
melts one random realisation. That gap is what a chance-constrained charge optimiser
has to cover.
"""
from __future__ import annotations

import random
import statistics

from .materials import GRADES, RESIDUALS, default_library, sample_material
from .model import HeatSim
from .plan import make_plan


def _pct(xs, q):
    xs = sorted(xs)
    if not xs:
        return float("nan")
    k = (len(xs) - 1) * q
    f = int(k)
    c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)


def monte_carlo(furnace, practice, env, econ, n=200, seed=1, lib=None, keep=False):
    rng = random.Random(seed)
    base = lib or default_library()
    plan = make_plan(furnace, practice, base)
    grade = GRADES.get(practice.grade, GRADES["rebar"])
    rows = []
    for _ in range(n):
        lib_i = {k: sample_material(m, rng) for k, m in base.items()}
        res = HeatSim(furnace, practice, env, econ, lib=lib_i, plan=plan).run()
        rows.append(res)
    out = {"n": n, "grade": practice.grade, "limits": {e: grade[e] for e in RESIDUALS}}
    for key in ("kWh_t", "tap_t", "yield_pct", "tap_to_tap_min", "cost_total_usd_t"):
        xs = [r[key] for r in rows]
        out[key] = {"mean": statistics.fmean(xs), "p05": _pct(xs, 0.05), "p50": _pct(xs, 0.5),
                    "p95": _pct(xs, 0.95)}
    out["residuals"] = {}
    for el in RESIDUALS + ("P",):
        xs = [r["chem_pct"].get(el, 0.0) for r in rows]
        d = {"mean": statistics.fmean(xs), "p05": _pct(xs, 0.05), "p50": _pct(xs, 0.5),
             "p95": _pct(xs, 0.95)}
        if el in grade:
            d["p_offspec"] = sum(x > grade[el] for x in xs) / n
        out["residuals"][el] = d
    out["p_any_offspec"] = sum(bool(r["off_spec"]) for r in rows) / n
    if keep:
        out["rows"] = rows
    return out
