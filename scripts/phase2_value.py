"""Price the melt-shop pain points with the phase 1 simulator.

    python scripts/phase2_value.py      -> docs/phase2_value.md and docs/phase2_value.json

Every number is a model estimate for the default presets (Turkey scrap EAF, Iran DRI EAF),
not a plant measurement. Annual values use 1 Mt of tapped steel per year.
"""
from __future__ import annotations

import copy
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from eaf_sim import default_library, preset  # noqa: E402
from eaf_sim.model import HeatSim  # noqa: E402
from eaf_sim.montecarlo import monte_carlo  # noqa: E402

TONNES_PER_YEAR = 1.0e6


def run(market, fur_kw=None, pr_kw=None, env_kw=None, lib=None):
    fur, pr, env, eco = preset(market)
    for obj, kw in ((fur, fur_kw), (pr, pr_kw), (env, env_kw)):
        for k, v in (kw or {}).items():
            setattr(obj, k, v)
    return HeatSim(fur, pr, env, eco, lib=lib).run(), (fur, pr, env, eco)


def kpis(r):
    return {"kWh_t": r["kWh_t"], "t2t": r["tap_to_tap_min"], "power_on": r["power_on_min"],
            "t_h": r["productivity_t_h"], "cost": r["cost_total_usd_t"], "yield": r["yield_pct"],
            "elec_cost": r["cost_usd_t"]["electricity"], "electrode": r["electrode_kg_t"]}


def delta(a, b):
    return {k: b[k] - a[k] for k in a if k in b}


def main():
    out = {}
    base = {}
    for m in ("turkey", "iran"):
        r, (fur, pr, env, eco) = run(m)
        base[m] = kpis(r)
        base[m]["avg_price"] = r["cost_usd_t"]["electricity"] * r["tap_t"] / r["MWh"]
    out["base"] = base

    # 1. tap temperature safety margin: operators aim above target because the bath is measured
    #    only a few times per heat. A soft sensor lets the margin shrink from +20 to +5 degC.
    rows = {}
    for m in ("turkey", "iran"):
        T0 = preset(m)[1].T_tap_C
        hi = kpis(run(m, pr_kw={"T_tap_C": T0 + 20})[0])
        lo = kpis(run(m, pr_kw={"T_tap_C": T0 + 5})[0])
        rows[m] = delta(hi, lo)
    out["tap_margin_20_to_5"] = rows

    # 2. foamy slag: arc efficiency on a flat bath (0.90 fully foamed) degraded to 0.80,
    #    and carbon injection switched off (the foam then depends on DRI/decarb CO only)
    rows = {}
    for m in ("turkey", "iran"):
        poor = kpis(run(m, fur_kw={"eta_arc_foam": 0.80})[0])
        noinj = kpis(run(m, pr_kw={"C_inj_kg_min": 0.0})[0])
        rows[m] = {"arc_eff_0.80": delta(base[m], poor), "no_carbon_injection": delta(base[m], noinj)}
    out["foam"] = rows

    # 3. chemical energy: lance oxygen -20 % / +20 %
    rows = {}
    for m in ("turkey", "iran"):
        o0 = preset(m)[1].O2_Nm3_min
        rows[m] = {f"O2 {s:+d}%": delta(base[m], kpis(run(m, pr_kw={"O2_Nm3_min": o0 * (1 + s / 100)})[0]))
                   for s in (-20, 20)}
    out["oxygen"] = rows

    # 4. DRI feed-rate control (Iran): feed temperature setpoint and specific feed rate
    rows = {}
    for sp in (1550.0, 1590.0):
        rows[f"feed T set {sp:.0f}"] = delta(base["iran"], kpis(run("iran", pr_kw={"dri_feed_T_set_C": sp})[0]))
    for rate in (27.0, 33.0):
        rows[f"feed {rate:.0f} kg/min/MW"] = delta(base["iran"], kpis(run("iran", pr_kw={"dri_feed_kg_min_MW": rate})[0]))
    out["dri_feed"] = rows

    # 5. power quota (Iran, 90 MW) and what practice can win back under it
    q = kpis(run("iran", env_kw={"cap_MW": 90.0})[0])
    q_hot = kpis(run("iran", env_kw={"cap_MW": 90.0}, pr_kw={"dri_T_C": 600.0})[0])
    q_o2 = kpis(run("iran", env_kw={"cap_MW": 90.0}, pr_kw={"O2_Nm3_min": 140.0})[0])
    out["quota_90MW"] = {"vs_base": delta(base["iran"], q), "hot_DRI_600C_under_quota": delta(q, q_hot),
                         "O2_140_under_quota": delta(q, q_o2), "quota": q}

    # 6. a 20 min outage in mid-melt
    rows = {}
    for m, start in (("turkey", 8.25), ("iran", 8.30)):
        o = kpis(run(m, env_kw={"windows": [(start, start + 20 / 60, 0.0)]})[0])
        rows[m] = delta(base[m], o)
    out["outage_20min"] = rows

    # 7. residual copper for wire rod (Cu <= 0.20 %): nominal plan vs chance constraint
    fur, pr, env, eco = preset("turkey")
    lib = default_library()
    mixes = {
        "default (HMS-heavy)": {"hms": 0.55, "shred": 0.25, "ps": 0.10, "bush": 0.05, "pig": 0.05},
        "+10 % busheling": {"hms": 0.45, "shred": 0.25, "ps": 0.10, "bush": 0.15, "pig": 0.05},
        "+20 % busheling": {"hms": 0.35, "shred": 0.25, "ps": 0.10, "bush": 0.25, "pig": 0.05},
        "+20 % busheling, +5 % pig": {"hms": 0.30, "shred": 0.25, "ps": 0.10, "bush": 0.25, "pig": 0.10},
        "+30 % busheling, +10 % pig": {"hms": 0.20, "shred": 0.20, "ps": 0.10, "bush": 0.35, "pig": 0.15},
    }
    rows = {}
    for name, mix in mixes.items():
        p2 = copy.deepcopy(pr)
        p2.mix = mix
        p2.grade = "wire"
        mc = monte_carlo(fur, p2, env, eco, n=200, seed=3, lib=lib)
        r = HeatSim(fur, p2, env, eco, lib=lib).run()
        rows[name] = {"Cu_mean": mc["residuals"]["Cu"]["mean"], "Cu_p95": mc["residuals"]["Cu"]["p95"],
                      "P_Cu_over": mc["residuals"]["Cu"]["p_offspec"], "P_any_over": mc["p_any_offspec"],
                      "metallics_usd_t": r["cost_usd_t"]["metallics"], "kWh_t": r["kWh_t"]}
    out["wire_rod_cu"] = rows

    os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)
    with open(os.path.join(ROOT, "docs", "phase2_value.json"), "w") as fh:
        json.dump(out, fh, indent=1)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
