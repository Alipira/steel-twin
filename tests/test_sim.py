import copy
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from eaf_sim import HeatSim, default_library, preset, with_dri_params  # noqa: E402
from eaf_sim.montecarlo import monte_carlo  # noqa: E402
from eaf_sim.thermo import M, shomate_H  # noqa: E402


def heat(market="turkey", mutate=None, lib=None):
    fur, pr, env, eco = preset(market)
    if mutate:
        mutate(fur, pr, env, eco)
    sim = HeatSim(fur, pr, env, eco, lib=lib)
    return sim.run(), sim


@pytest.fixture(scope="module")
def tr():
    return heat("turkey")


@pytest.fixture(scope="module")
def ir():
    return heat("iran")


# --- thermochemistry against JANAF values ---------------------------------------------
@pytest.mark.parametrize("sp,dH1500", [("CO", 38.85), ("CO2", 61.71), ("N2", 38.40),
                                        ("O2", 40.60), ("H2O", 48.15)])
def test_gas_enthalpy_matches_janaf(sp, dH1500):
    assert abs(shomate_H(sp, 1500) - shomate_H(sp, 298.15) - dH1500) < 0.05


def test_iron_fusion_and_liquid_enthalpy():
    assert abs(shomate_H("Fe_l", 1809) - shomate_H("Fe_s", 1809) - 13.81) < 0.05
    assert 370 < shomate_H("Fe_l", 1873.15) / M["Fe"] / 3.6 < 380  # kWh/t


# --- conservation ------------------------------------------------------------------------
@pytest.mark.parametrize("which", ["tr", "ir"])
def test_energy_balance_closes(which, request):
    r, _ = request.getfixturevalue(which)
    assert abs(r["closure_rel"]) < 1e-9
    assert abs(r["hess_gap_rel"]) < 1e-9
    ins = sum(r["energy_kWh_t"]["in"].values())
    outs = sum(r["energy_kWh_t"]["out"].values())
    assert abs(ins - outs) / ins < 1e-9


def _atoms(mol, el):
    fe = {"Fe": 1, "FeO": 1}
    c = {"C": 1, "Ccoal": 1, "CO": 1, "CO2": 1, "CH4": 1}
    table = {"Fe": fe, "C": c, "Cu": {"Cu": 1}}[el]
    return sum(n * table.get(sp, 0) for sp, n in mol.items())


@pytest.mark.parametrize("which", ["tr", "ir"])
@pytest.mark.parametrize("el", ["Fe", "C", "Cu"])
def test_mass_balance_closes(which, el, request):
    _, sim = request.getfixturevalue(which)
    a_in = _atoms(sim.mol0, el) + _atoms(sim.mol_in, el)
    a_out = _atoms(sim.storage_mol(), el) + _atoms(sim.mol_out, el)
    assert abs(a_in - a_out) / a_in < 1e-9


# --- plausibility -------------------------------------------------------------------------
def test_reference_heats_in_published_ranges(tr, ir):
    r, _ = tr
    assert 400 <= r["kWh_t"] <= 460 and 40 <= r["tap_to_tap_min"] <= 65
    assert 88 <= r["yield_pct"] <= 95 and 1620 <= r["T_tap_C"] <= 1645
    r, _ = ir
    assert 520 <= r["kWh_t"] <= 620 and 83 <= r["yield_pct"] <= 91
    assert not r["flags"]


# --- physics direction checks ------------------------------------------------------------
def test_more_dri_needs_more_energy():
    def mix(x):
        def m(f, p, e, c):
            p.mix = {k: v for k, v in {"dri": x, "shred": 1 - x}.items() if v > 0}
            p.bucket_split = [0.6, 0.4] if x < 0.5 else [1.0]
            p.coal_kg_t = 10.0 * (1 - x)
        return m
    e = [heat("iran", mix(x))[0]["kWh_t"] for x in (0.0, 0.5, 1.0)]
    assert e[0] < e[1] < e[2]


def test_hot_dri_saves_energy():
    cold = heat("iran")[0]["kWh_t"]
    hot = heat("iran", lambda f, p, e, c: setattr(p, "dri_T_C", 600.0))[0]["kWh_t"]
    assert 80 < cold - hot < 160


def test_lower_metallization_costs_energy_and_yield():
    lib = default_library()
    lib["dri"] = with_dri_params(lib["dri"], met=0.90)
    base = heat("iran")[0]
    low = heat("iran", lib=lib)[0]
    assert low["kWh_t"] > base["kWh_t"] + 10 and low["yield_pct"] < base["yield_pct"]


def test_hotter_tap_costs_energy():
    base = heat("turkey")[0]["kWh_t"]
    hot = heat("turkey", lambda f, p, e, c: setattr(p, "T_tap_C", p.T_tap_C + 30))[0]["kWh_t"]
    assert 5 < hot - base < 20


def test_power_quota_slows_the_heat():
    base = heat("iran")[0]
    capped = heat("iran", lambda f, p, e, c: setattr(e, "cap_MW", 90.0))[0]
    assert capped["power_on_min"] > base["power_on_min"] + 10
    assert capped["productivity_t_h"] < base["productivity_t_h"]


def test_outage_extends_tap_to_tap():
    base = heat("turkey")[0]
    def cut(f, p, e, c):
        e.windows = [(8.5, 8.8333, 0.0)]  # 20 min outage 30 min into the heat
    hit = heat("turkey", cut)[0]
    assert hit["outage_min"] > 15 and hit["tap_to_tap_min"] > base["tap_to_tap_min"] + 12


def test_clean_scrap_lowers_copper():
    dirty = heat("turkey", lambda f, p, e, c: setattr(p, "mix", {"rebar": 1.0}))[0]
    clean = heat("turkey", lambda f, p, e, c: setattr(p, "mix", {"bush": 1.0}))[0]
    assert clean["chem_pct"]["Cu"] < 0.2 * dirty["chem_pct"]["Cu"]


def test_monte_carlo_smoke():
    fur, pr, env, eco = preset("turkey")
    pr.grade = "wire"
    mc = monte_carlo(fur, pr, env, eco, n=12, seed=3)
    cu = mc["residuals"]["Cu"]
    assert cu["p05"] <= cu["p50"] <= cu["p95"] and 0.0 <= cu["p_offspec"] <= 1.0
