"""Induction furnace, practice and economics, plus the two presets.

Numbers marked (cal) are calibration parameters; scripts/validate_cif.py lists the published
anchors they are tuned against. The power environment (grid cap, outage windows, hourly price)
is the EAF model's Environment class.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from eaf_sim.config import TR_PRICE, Environment


@dataclass
class IFurnace:
    name: str = "30 t medium-frequency steel furnace"
    cap_t: float = 30.0              # rated liquid capacity at working level, new lining
    P_rated_MW: float = 18.0         # converter rating (600 kW/t)
    f_rated_Hz: float = 250.0        # resonant frequency with a full liquid crucible
    eta_ps: float = 0.97             # converter + transformer + busbars (GPG 50: 3-5 % loss)
    eta_coil: float = 0.815          # (cal) coil efficiency, full liquid crucible, new lining
    HD: float = 1.30                 # working height / crucible diameter
    rho_liq: float = 7.00            # t/m3 liquid metal
    freeboard: float = 0.15          # crucible height above working level, share
    lining: str = "spinel"           # refractory: spinel (neutral) | silica (acid)
    t0_m: float = 0.15               # new wall thickness
    t_min_m: float = 0.06            # reline when the slag line reaches this
    k_lin: float = 2.5               # W/(m K), hot refractory
    rho_lin: float = 2.9             # t/m3 rammed
    cp_lin: float = 1.10             # kJ/(kg K)
    R_ins: float = 0.035             # m2 K/W, coil grout (~10 mm) + insulation sheet
    node: float = 0.2                # (cal) lining thermal node depth from the hot face, share
    lining_price: float = 900.0      # $/t dry ramming mass
    reline_cost: float = 2500.0      # $ per reline (labour, sintering, lost production)
    eps_bath: float = 0.22           # (cal) effective emissivity x view factor, open bath
    lid_closed: float = 0.10         # radiation with the lid closed / open (GPG 50: 13/130 kW)
    T_water_C: float = 35.0
    wear_mm_h: float = 2.698         # (cal) wall wear at the reference temperature, full power
    T_wear_ref_C: float = 1650.0
    wear_theta_K: float = 72.0       # wear x e per 72 K (doubles about every 50 K)
    feeder_t_min: float = 2.0        # vibrating-feeder charging rate
    P_min_frac: float = 0.03         # converter drops out below this share of rating
    T_lin_hot_C: float = 1145.0      # (cal) lining node temperature at heat start, hot furnace
    wear_default: float = 0.35       # lining wear state for single heats (0 new, 1 reline)


@dataclass
class IPractice:
    mix: dict = field(default_factory=lambda: {"shred": 0.50, "hms1": 0.25, "ps": 0.15,
                                               "turn": 0.10})
    pack_factor: float = 1.0         # compaction of the charge (1 = cut scrap, loose)
    heel_frac: float = 0.0           # liquid heel kept after tapping, share of capacity
    fill: float = 1.0                # liquid in the furnace at tap / rated capacity
    power_level: float = 1.0         # melting power, share of converter rating
    lid_open_frac: float = 0.6       # share of melt/hold time the lid is left open
    T_tap_C: float = 1650.0
    T_hold_C: float = 1580.0         # hold temperature while deslagging, sampling, waiting
    hold_min: float = 0.0            # planned wait for the caster / moulding line
    t_first_charge_min: float = 4.0  # crane charging of the first basket, power off
    t_deslag_min: float = 3.0
    t_sample_min: float = 4.0        # sample to the spectrometer and back
    t_trim_min: float = 2.0          # mixing after the alloy additions
    t_tap_min: float = 4.0
    t_turnaround_min: float = 6.0    # lining inspection, cleaning, preparing the next charge
    grade: str = "rebar"
    carb_early_frac: float = 0.0     # share of the carburizer need charged with the scrap
    trim: bool = True
    rec_C: float = 0.90              # carburizer recovery (IspatGuru: 85-95 %)
    rec_Si: float = 0.92
    rec_Mn: float = 0.92
    charge_T_C: float = 25.0


@dataclass
class IEconomics:
    product_price: float = 560.0     # $/t liquid metal value (billet equivalent)
    co2_price: float = 0.0           # $/t CO2 on the CBAM boundary
    price_override: dict = field(default_factory=dict)


IR_FLAT = [20.0] * 24


def preset(name: str):
    """(furnace, practice, environment, economics) for 'steel' or 'iron'."""
    if name == "steel":
        return (IFurnace(), IPractice(), Environment(price=list(IR_FLAT), grid_ef=0.60),
                IEconomics(product_price=560.0))
    if name == "iron":
        f = IFurnace(name="8 t medium-frequency iron foundry furnace", cap_t=8.0, P_rated_MW=5.0,
                     f_rated_Hz=250.0, eta_coil=0.775, rho_liq=6.90, lining="silica", t0_m=0.10,
                     t_min_m=0.04, k_lin=1.6, rho_lin=2.1, cp_lin=1.05, lining_price=350.0,
                     reline_cost=900.0, wear_mm_h=1.458, T_wear_ref_C=1500.0,
                     feeder_t_min=0.8, T_lin_hot_C=1044.0)
        p = IPractice(mix={"bush": 0.30, "returns": 0.50, "fpig": 0.20}, lid_open_frac=0.3,
                      T_tap_C=1500.0, T_hold_C=1450.0, t_first_charge_min=3.0, t_deslag_min=3.0,
                      t_sample_min=4.0, t_trim_min=2.0, t_tap_min=3.0, t_turnaround_min=3.0,
                      grade="grey", carb_early_frac=0.85, hold_min=5.0)
        return f, p, Environment(price=list(TR_PRICE), grid_ef=0.42), IEconomics(product_price=700.0)
    raise ValueError(name)
