"""Write twin/induction/parity_cases.json: induction cases + Python reference outputs."""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from cif_sim import HeatSim, LiningState, preset  # noqa: E402
from cif_sim.model import campaign  # noqa: E402

CASES = [
    {"name": "steel_default", "preset": "steel"},
    {"name": "iron_default", "preset": "iron"},
    {"name": "steel_cap_outage", "preset": "steel",
     "env": {"cap_MW": 12.0, "windows": [[8.6, 8.9, 0.0]]}},
    {"name": "iron_heel_hold", "preset": "iron", "practice": {"heel_frac": 0.3, "hold_min": 20.0}},
    {"name": "steel_cold_new_lining", "preset": "steel", "lining": {"new": True}},
    {"name": "iron_ductile_loose", "preset": "iron",
     "practice": {"grade": "ductile", "pack_factor": 0.7, "lid_open_frac": 1.0}},
    {"name": "steel_dri_power80", "preset": "steel",
     "practice": {"mix": {"shred": 0.5, "dri": 0.3, "hms1": 0.2}, "power_level": 0.8,
                  "T_tap_C": 1680.0}},
    {"name": "steel_worn_evening", "preset": "steel", "lining": {"omega": 0.95},
     "env": {"clock_start_h": 17.5}},
    {"name": "iron_campaign3_gap", "preset": "iron", "campaign": {"n": 3, "gap_min": 30.0},
     "practice": {"heel_frac": 0.2}},
]
KPIS = ["tap_t", "yield_pct", "tap_to_tap_min", "melt_min", "power_on_min", "outage_min", "kWh_t",
        "MWh", "T_tap_C", "slag_kg_t", "carb_kg_t", "fesi_kg_t", "femn_kg_t", "cost_total_usd_t",
        "closure_rel", "n_charges", "lid_open_min"]
SERIES = ["t_min", "P_MW", "T_C", "solid_t", "metal_t", "C_pct", "f_Hz", "eta_coil", "T_lin_C",
          "kWh_t", "fill_pct"]


def build(case):
    f, p, e, c = preset(case["preset"])
    for k, v in case.get("furnace", {}).items():
        setattr(f, k, v)
    for k, v in case.get("practice", {}).items():
        setattr(p, k, v)
    for k, v in case.get("env", {}).items():
        setattr(e, k, [tuple(w) for w in v] if k == "windows" else v)
    lin = None
    lc = case.get("lining")
    if lc and lc.get("new"):
        lin = LiningState.new(f)
    elif lc:
        lin = LiningState.worn(f, lc["omega"])
    return f, p, e, c, lin


def expected(r, sim):
    exp = {k: r[k] for k in KPIS}
    exp["chem"] = r["chem_pct"]
    exp["energy_in"] = r["energy_kWh_t"]["in"]
    exp["energy_out"] = r["energy_kWh_t"]["out"]
    exp["lining"] = r["lining"]
    exp["flags"] = r["flags"]
    exp["off_spec"] = r["off_spec"]
    if sim is not None:
        exp["series"] = {k: sim.log[k] for k in SERIES}
        exp["phase"] = sim.log["phase"]
    return exp


out = []
for case in CASES:
    f, p, e, c, lin = build(case)
    if "campaign" in case:
        rows = campaign(f, p, e, c, case["campaign"]["n"], lining=lin,
                        gap_min=case["campaign"]["gap_min"])
        exp = {"rows": [expected(r, None) for r in rows]}
        r = rows[-1]
    else:
        sim = HeatSim(f, p, e, c, lining=lin)
        r = sim.run()
        exp = expected(r, sim)
    out.append({"case": case, "expected": exp})
    print(f"{case['name']:24s} kWh/t {r['kWh_t']:7.2f}  t2t {r['tap_to_tap_min']:6.2f}  off {r['off_spec']} flags {r['flags']}")
with open(os.path.join(ROOT, "twin", "induction", "parity_cases.json"), "w") as fh:
    json.dump(out, fh)
