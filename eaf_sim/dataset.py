"""Synthetic heat generator for phase 2 (surrogate training).

    python -m eaf_sim.dataset --n 2000 --seed 7 --out data/synthetic_heats.csv

Each row is one simulated heat: sampled inputs (charge mix, DRI quality, practice,
power environment) followed by simulated outputs. Sampling ranges are wide on purpose
so a surrogate sees both markets, hot and cold DRI, power caps and outages.
"""
from __future__ import annotations

import argparse
import csv
import os
import random
from concurrent.futures import ProcessPoolExecutor

from .config import preset
from .materials import default_library, with_dri_params
from .model import HeatSim

SCRAP_TR = ("hms", "shred", "ps", "bush", "rebar", "turn")
SCRAP_IR = ("local", "hms", "shred")


def _dirichlet(rng, keys):
    w = [rng.gammavariate(1.0, 1.0) for _ in keys]
    s = sum(w)
    return {k: x / s for k, x in zip(keys, w)}


def sample_case(seed: int):
    rng = random.Random(seed)
    market = rng.choice(("iran", "turkey"))
    fur, pr, env, eco = preset(market)
    lib = default_library()
    if market == "iran":
        dri = rng.uniform(0.5, 1.0)
        scrap = _dirichlet(rng, SCRAP_IR)
        pig = 0.0
    else:
        dri = rng.choice((0.0, 0.0, 0.0, rng.uniform(0.05, 0.4)))
        scrap = _dirichlet(rng, SCRAP_TR)
        pig = rng.choice((0.0, rng.uniform(0.0, 0.15)))
    met = min(0.96, max(0.88, rng.gauss(0.93, 0.012)))
    c = rng.uniform(0.012, 0.035)
    gangue = rng.uniform(0.035, 0.07)
    lib["dri"] = with_dri_params(lib["dri"], met=met, C=c, SiO2=0.55 * gangue,
                                 Al2O3=0.25 * gangue, CaO=0.14 * gangue, MgO=0.06 * gangue)
    rest = 1.0 - dri - pig
    mix = {k: v * rest for k, v in scrap.items()}
    if dri > 0:
        mix["dri"] = dri
    if pig > 0:
        mix["pig"] = pig
    pr.mix = {k: v for k, v in mix.items() if v > 1e-4}
    pr.bucket_split = [0.6, 0.4] if rest > 0.5 else [1.0]
    pr.coal_kg_t = rng.uniform(4.0, 12.0) * rest
    pr.dri_T_C = 25.0 if rng.random() < 0.7 else rng.uniform(400.0, 650.0)
    pr.O2_Nm3_min *= rng.uniform(0.7, 1.3)
    pr.C_inj_kg_min *= rng.uniform(0.6, 1.4)
    pr.NG_Nm3_min *= rng.uniform(0.0, 1.5)
    pr.T_tap_C = rng.uniform(1610.0, 1670.0)
    pr.C_aim_pct = rng.uniform(0.04, 0.12)
    env.clock_start_h = rng.uniform(0.0, 24.0)
    cap = fur.P_max_MW if rng.random() < 0.6 else rng.uniform(0.5, 0.95) * fur.P_max_MW
    env.cap_MW = cap
    out_start = out_dur = 0.0
    if rng.random() < 0.3:
        out_start = rng.uniform(0.15, 0.9)
        out_dur = rng.uniform(5.0, 45.0)
        a = (env.clock_start_h + out_start) % 24.0
        env.windows = [(a, (a + out_dur / 60.0) % 24.0, 0.0)]
    inputs = {"seed": seed, "market": market, "dri_share": dri, "pig_share": pig,
              **{f"scrap_{k}": mix.get(k, 0.0) for k in sorted(set(SCRAP_TR + SCRAP_IR))},
              "dri_met": met, "dri_C": c, "dri_gangue": gangue, "dri_T_C": pr.dri_T_C,
              "coal_kg_t": pr.coal_kg_t, "O2_Nm3_min": pr.O2_Nm3_min,
              "Cinj_kg_min": pr.C_inj_kg_min, "NG_Nm3_min": pr.NG_Nm3_min,
              "T_tap_set_C": pr.T_tap_C, "C_aim_pct": pr.C_aim_pct, "P_max_MW": fur.P_max_MW,
              "cap_MW": cap, "outage_start_h": out_start, "outage_min": out_dur,
              "clock_start_h": env.clock_start_h, "tap_nominal_t": fur.tap_t,
              "heel_t": fur.heel_t}
    return fur, pr, env, eco, lib, inputs


def run_case(seed: int) -> dict:
    fur, pr, env, eco, lib, row = sample_case(seed)
    r = HeatSim(fur, pr, env, eco, lib=lib).run()
    row.update({
        "kWh_t": r["kWh_t"], "MWh": r["MWh"], "power_on_min": r["power_on_min"],
        "tap_to_tap_min": r["tap_to_tap_min"], "outage_hit_min": r["outage_min"],
        "tap_t": r["tap_t"], "yield_pct": r["yield_pct"], "T_tap_C": r["T_tap_C"],
        **{f"tap_{k}_pct": r["chem_pct"].get(k, 0.0)
           for k in ("C", "Mn", "P", "S", "Cu", "Sn", "Ni", "Cr", "Mo")},
        "slag_kg_t": r["slag_kg_t"], "slag_FeO_pct": r["slag_FeO_pct"], "slag_B2": r["slag_B2"],
        "O2_Nm3_t": r["O2_Nm3_t"], "Cinj_kg_t": r["Cinj_kg_t"],
        "electrode_kg_t": r["electrode_kg_t"], "co2_direct_t_t": r["co2_t_t"]["direct"],
        "co2_precursor_t_t": r["co2_t_t"]["precursors"],
        "co2_electricity_t_t": r["co2_t_t"]["electricity"],
        "cost_usd_t": r["cost_total_usd_t"], "margin_usd_t": r["margin_usd_t"],
        "flags": "|".join(r["flags"]),
    })
    return row


def generate(n: int, seed: int, out: str, workers: int = 0) -> int:
    seeds = [seed * 1_000_003 + i for i in range(n)]
    workers = workers or max(1, (os.cpu_count() or 1))
    with ProcessPoolExecutor(max_workers=workers) as ex:
        rows = list(ex.map(run_case, seeds, chunksize=8))
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    return len(rows)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--n", type=int, default=1000)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--out", default="data/synthetic_heats.csv")
    ap.add_argument("--workers", type=int, default=0)
    a = ap.parse_args()
    print(generate(a.n, a.seed, a.out, a.workers), "heats written to", a.out)
