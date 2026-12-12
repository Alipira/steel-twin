import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cif_sim import HeatSim, LiningState, library, preset  # noqa: E402
from cif_sim.materials import GRADES, bulk_density, liquidus_K  # noqa: E402
from cif_sim.model import campaign  # noqa: E402
from cif_sim.montecarlo import monte_carlo  # noqa: E402


def heat(name="steel", mutate=None, lib=None, lining=None):
    f, p, e, c = preset(name)
    if mutate:
        mutate(f, p, e, c)
    sim = HeatSim(f, p, e, c, lib=lib, lining=lining)
    return sim.run(), sim


@pytest.fixture(scope="module")
def st():
    return heat("steel")


@pytest.fixture(scope="module")
def ir():
    return heat("iron")


# --- conservation ------------------------------------------------------------------------
@pytest.mark.parametrize("which", ["st", "ir"])
def test_energy_balance_closes(which, request):
    r, _ = request.getfixturevalue(which)
    assert abs(r["closure_rel"]) < 1e-9
    assert abs(r["hess_gap_rel"]) < 1e-9
    ins = sum(r["energy_kWh_t"]["in"].values())
    outs = sum(r["energy_kWh_t"]["out"].values())
    assert abs(ins - outs) / ins < 1e-9


def _atoms(mol, el):
    table = {"Fe": {"Fe": 1, "FeO": 1}, "C": {"C": 1, "Ccoal": 1, "CO": 1, "CO2": 1},
             "Cu": {"Cu": 1}, "Si": {"Si": 1, "SiO2": 1}, "P": {"P": 1, "P2O5": 2},
             "S": {"S": 1, "S_slag": 1}}[el]
    return sum(n * table.get(sp, 0) for sp, n in mol.items())


@pytest.mark.parametrize("which", ["st", "ir"])
@pytest.mark.parametrize("el", ["Fe", "C", "Cu", "Si", "S"])
def test_mass_balance_closes(which, el, request):
    _, sim = request.getfixturevalue(which)
    a_in = _atoms(sim.mol0, el) + _atoms(sim.mol_in, el)
    a_out = _atoms(sim.storage_mol(), el) + _atoms(sim.mol_out, el)
    assert abs(a_in - a_out) / a_in < 1e-9


# --- calibration ranges -------------------------------------------------------------------
def test_presets_in_published_ranges(st, ir):
    r, _ = st
    assert 530 <= r["kWh_t"] <= 560 and 80 <= r["tap_to_tap_min"] <= 100
    assert 95 <= r["yield_pct"] <= 99 and 11 <= r["slag_kg_t"] <= 16
    assert 3.3 <= r["lining"]["refractory_kg_t"] <= 3.7 and not r["off_spec"]
    r, _ = ir
    assert 495 <= r["kWh_t"] <= 560 and 60 <= r["tap_to_tap_min"] <= 80
    assert not r["off_spec"] and not r["flags"]


def test_liquidus_steel_and_cast_iron():
    assert abs(liquidus_K(0.2) - (1809 - 17.6)) < 1e-9
    grey = liquidus_K(3.3, 2.0, 0.6, 0.05) - 273.15   # Heine: ~1197 degC
    assert 1190 < grey < 1205


# --- no refining ---------------------------------------------------------------------------
def test_phosphorus_and_sulphur_pass_to_the_metal(st):
    r, sim = st
    for el in ("P", "S"):
        a_in = _atoms(sim.mol_in, el)
        steel = sim.tap["chem"][el] / 100 * sim.tap["kg"] / {"P": 0.030974, "S": 0.03206}[el]
        assert steel > 0.95 * a_in * 0.98  # all of it reaches the tap (minus metal in the slag)


def test_trim_hits_aims(st, ir):
    for (r, _), grade in ((st, "rebar"), (ir, "grey")):
        aim, tol = GRADES[grade]["aim"], GRADES[grade]["tol"]
        for el in ("C", "Si", "Mn"):
            assert abs(r["chem_pct"][el] - aim[el]) <= tol[el]


def test_ductile_from_grey_returns_fails_on_sulphur():
    r, _ = heat("iron", lambda f, p, e, c: setattr(p, "grade", "ductile"))
    assert "S" in r["off_spec"]


# --- physics directions -----------------------------------------------------------------
def test_hotter_tap_costs_energy_and_lining():
    base = heat("iron")[0]
    hot = heat("iron", lambda f, p, e, c: setattr(p, "T_tap_C", p.T_tap_C + 50))[0]
    assert 12 < hot["kWh_t"] - base["kWh_t"] < 25
    assert hot["lining"]["wear_sl_mm"] > 1.4 * base["lining"]["wear_sl_mm"]


def test_loose_charge_costs_energy_and_time():
    f, p, _, _ = preset("iron")
    rb = bulk_density(p.mix)
    lo = heat("iron", lambda f, p, e, c: setattr(p, "pack_factor", 1.3 / rb))[0]
    hi = heat("iron", lambda f, p, e, c: setattr(p, "pack_factor", 2.0 / rb))[0]
    assert 18 < lo["kWh_t"] - hi["kWh_t"] < 32 and lo["tap_to_tap_min"] > hi["tap_to_tap_min"]


def test_open_lid_costs_energy():
    shut = heat("steel", lambda f, p, e, c: setattr(p, "lid_open_frac", 0.0))[0]
    open_ = heat("steel", lambda f, p, e, c: setattr(p, "lid_open_frac", 1.0))[0]
    assert open_["kWh_t"] > shut["kWh_t"] + 2


def test_cold_lining_costs_energy():
    f = preset("iron")[0]
    hot = heat("iron")[0]
    cold = heat("iron", lining=LiningState.worn(f, f.wear_default, T_C=f.T_water_C))[0]
    assert 1.04 < cold["kWh_t"] / hot["kWh_t"] < 1.12


def test_grid_cap_and_outage_slow_the_heat():
    base = heat("steel")[0]
    capped = heat("steel", lambda f, p, e, c: setattr(e, "cap_MW", 10.0))[0]
    assert capped["tap_to_tap_min"] > base["tap_to_tap_min"] + 20
    cut = heat("steel", lambda f, p, e, c: setattr(e, "windows", [(8.5, 8.8333, 0.0)]))[0]
    assert cut["outage_min"] > 18 and cut["tap_to_tap_min"] > base["tap_to_tap_min"] + 15


def test_clean_scrap_lowers_copper():
    dirty = heat("steel", lambda f, p, e, c: setattr(p, "mix", {"turn": 1.0}))[0]
    clean = heat("steel", lambda f, p, e, c: setattr(p, "mix", {"bush": 1.0}))[0]
    assert clean["chem_pct"]["Cu"] < 0.2 * dirty["chem_pct"]["Cu"]


def test_campaign_relines_and_heel_carries_over():
    f, p, e, c = preset("steel")
    rows = campaign(f, p, e, c, 80, lining=LiningState.new(f))
    heats = [r["lining"]["heats"] for r in rows]
    assert 65 <= heats.index(max(heats)) + 1 <= 80 and heats[-1] < max(heats)
    p.heel_frac = 0.3
    rows = campaign(f, p, e, c, 3)
    assert all(abs(r["closure_rel"]) < 1e-9 for r in rows)
    assert rows[1]["tap_to_tap_min"] < 75


def test_monte_carlo_smoke():
    f, p, e, c = preset("steel")
    p.grade = "wire"
    mc = monte_carlo(f, p, e, c, n=10, seed=3)
    cu = mc["elements"]["Cu"]
    assert cu["p05"] <= cu["p50"] <= cu["p95"] and 0.0 <= cu["p_offspec"] <= 1.0
    assert mc["elements"]["C"]["p_offspec"] <= 0.5
