"""Write twin/parity_cases.json: case definitions + Python reference outputs."""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from eaf_sim import HeatSim, default_library, preset, with_dri_params  # noqa: E402

CASES = [
    {"name": "turkey_default", "market": "turkey"},
    {"name": "iran_default", "market": "iran"},
    {"name": "iran_hot_dri", "market": "iran", "practice": {"dri_T_C": 600.0}},
    {"name": "iran_quota_outage", "market": "iran",
     "env": {"cap_MW": 90.0, "windows": [[8.4, 8.75, 0.0]]}},
    {"name": "turkey_cap_outage_evening", "market": "turkey",
     "env": {"clock_start_h": 17.5, "cap_MW": 85.0, "windows": [[17.9, 18.2, 0.0]]}},
    {"name": "iran_low_met_high_C", "market": "iran", "dri": {"met": 0.90, "C": 0.030}},
    {"name": "turkey_clean_wire", "market": "turkey",
     "practice": {"mix": {"bush": 0.6, "shred": 0.4}, "grade": "wire"}},
    {"name": "iran_half_dri", "market": "iran",
     "practice": {"mix": {"dri": 0.5, "local": 0.5}, "bucket_split": [0.6, 0.4], "coal_kg_t": 5.0}},
]
KPIS = ["tap_t", "yield_pct", "tap_to_tap_min", "power_on_min", "outage_min", "kWh_t", "MWh",
        "T_tap_C", "slag_kg_t", "slag_FeO_pct", "slag_B2", "O2_Nm3_t", "Cinj_kg_t", "NG_Nm3_t",
        "lime_kg_t", "electrode_kg_t", "cost_total_usd_t", "margin_usd_t", "closure_rel"]
SERIES = ["t_min", "P_MW", "T_C", "solid_t", "metal_t", "C_pct", "FeO_pct", "foam", "kWh_t"]


def build(case):
    fur, pr, env, eco = preset(case["market"])
    for k, v in case.get("furnace", {}).items():
        setattr(fur, k, v)
    for k, v in case.get("practice", {}).items():
        setattr(pr, k, v)
    for k, v in case.get("env", {}).items():
        setattr(env, k, [tuple(w) for w in v] if k == "windows" else v)
    lib = default_library()
    if "dri" in case:
        lib["dri"] = with_dri_params(lib["dri"], **case["dri"])
    return fur, pr, env, eco, lib


out = []
for case in CASES:
    fur, pr, env, eco, lib = build(case)
    sim = HeatSim(fur, pr, env, eco, lib=lib)
    r = sim.run()
    exp = {k: r[k] for k in KPIS}
    exp["chem"] = r["chem_pct"]
    exp["energy_in"] = r["energy_kWh_t"]["in"]
    exp["series"] = {k: sim.log[k] for k in SERIES}
    exp["phase"] = sim.log["phase"]
    exp["flags"] = r["flags"]
    out.append({"case": case, "expected": exp})
    print(f"{case['name']:28s} kWh/t {r['kWh_t']:7.2f}  t2t {r['tap_to_tap_min']:6.2f}  flags {r['flags']}")
with open(os.path.join(ROOT, "twin", "parity_cases.json"), "w") as fh:
    json.dump(out, fh)
