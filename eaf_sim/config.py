"""Furnace, practice, power environment and economics, plus Iran / Turkey presets.

Numbers marked (cal) are calibration parameters of the simulator; see
scripts/validate.py for the published anchors they are tuned against.
Market figures are illustrative defaults - replace them with plant data.
"""
from __future__ import annotations

import copy
from dataclasses import dataclass, field


@dataclass
class Furnace:
    tap_t: float = 150.0            # nominal tap weight
    heel_t: float = 25.0            # liquid hot heel kept after tapping
    P_max_MW: float = 120.0         # active-power limit of the furnace transformer
    P_min_MW: float = 15.0          # below this the arcs are switched off
    eta_el: float = 0.92            # transformer + secondary circuit efficiency
    eta_arc_cov: float = 0.92       # (cal) arc heat to charge, arcs buried in scrap
    eta_arc_open: float = 0.55      # (cal) flat bath, no foaming slag
    eta_arc_foam: float = 0.90      # (cal) flat bath, fully foamed slag
    P_wall_on_MW: float = 4.0       # (cal) panel/roof losses not caused by arc radiation
    P_wall_off_MW: float = 1.8      # (cal) losses with power off, roof closed
    P_roof_open_MW: float = 6.0     # (cal) radiation while the roof is swung open
    air_on_Nm3_min: float = 120.0   # (cal) air ingress while arcing
    air_off_Nm3_min: float = 30.0
    T_offgas_C: float = 1300.0      # (cal) off-gas temperature leaving the furnace
    eta_fb_melt: float = 0.45       # (cal) freeboard heat to charge with scrap present
    eta_fb_flat: float = 0.25       # (cal) freeboard heat to charge, flat bath
    r_pc: float = 0.20              # (cal) fraction of CO post-combusted in the furnace
    eta_O2: float = 0.92            # lance O2 absorbed by the bath
    dust_frac: float = 0.005        # metallic charge lost to dust
    electrode_kg_MWh: float = 4.0   # graphite electrode consumption
    slag_max_frac: float = 0.08     # slag overflows the door above this share of tap weight

    def scaled(self, tap_t: float) -> "Furnace":
        """Same furnace design scaled to another tap weight (losses ~ area ~ tap^(2/3))."""
        f = copy.deepcopy(self)
        s = (tap_t / self.tap_t) ** (2.0 / 3.0)
        f.tap_t = tap_t
        for k in ("P_wall_on_MW", "P_wall_off_MW", "P_roof_open_MW", "air_on_Nm3_min",
                  "air_off_Nm3_min"):
            setattr(f, k, getattr(self, k) * s)
        return f


@dataclass
class Practice:
    mix: dict = field(default_factory=lambda: {"hms": 0.55, "shred": 0.25, "ps": 0.10,
                                               "bush": 0.05, "pig": 0.05})
    bucket_split: list = field(default_factory=lambda: [0.6, 0.4])
    dri_T_C: float = 25.0           # DRI charge temperature (hot DRI ~ 600)
    dri_feed_kg_min_MW: float = 30.0
    dri_feed_T_set_C: float = 1570.0
    O2_Nm3_min: float = 160.0       # lance oxygen, nominal
    C_inj_kg_min: float = 40.0
    C_inj_max_kg_t: float = 18.0
    coal_kg_t: float = 10.0         # charge carbon in the buckets
    coal_dissolve: float = 0.6      # share of charge carbon that dissolves (rest burns off)
    NG_Nm3_min: float = 40.0        # burners
    burner_min: float = 8.0         # burner time after each bucket
    B2_target: float = 2.0          # CaO/SiO2
    MgO_target_pct: float = 7.0
    lime_min_kg_t: float = 25.0
    T_tap_C: float = 1630.0
    C_aim_pct: float = 0.08
    t_charge_min: float = 2.5
    t_bore_min: float = 3.0
    t_tap_min: float = 3.0
    t_turnaround_min: float = 5.0
    next_bucket_frac: float = 0.30  # charge next bucket when this share of the last is left
    grade: str = "rebar"


@dataclass
class Environment:
    clock_start_h: float = 8.0      # heat starts at 08:00
    cap_MW: float = 1.0e9           # standing cap on EAF active power (quota)
    windows: list = field(default_factory=list)  # [(start_h, end_h, cap_MW)], 0 = outage
    price: list = field(default_factory=lambda: [75.0] * 24)  # $/MWh by clock hour
    grid_ef: float = 0.42           # tCO2/MWh (Scope 2; not in CBAM for EAF steel)

    def cap_at(self, t_s: float) -> float:
        h = (self.clock_start_h + t_s / 3600.0) % 24.0
        cap = self.cap_MW
        for (a, b, c) in self.windows:
            inside = (a <= h < b) if a <= b else (h >= a or h < b)
            if inside and c < cap:
                cap = c
        return cap

    def price_at(self, t_s: float) -> float:
        h = int((self.clock_start_h + t_s / 3600.0) % 24.0)
        return self.price[h]


@dataclass
class Economics:
    O2_per_Nm3: float = 0.06
    NG_per_Nm3: float = 0.30
    electrode_per_t: float = 4500.0
    steel_price: float = 560.0      # $/t liquid steel equivalent (billet)
    co2_price: float = 0.0          # $/tCO2 applied to CBAM-boundary emissions
    price_override: dict = field(default_factory=dict)  # material key -> $/t


# Illustrative Turkish day-ahead-like hourly shape ($/MWh): night low, solar dip, evening peak
TR_PRICE = [62, 58, 55, 54, 55, 60, 72, 84, 86, 78, 64, 52, 46, 45, 50, 60, 78, 104,
            118, 112, 96, 84, 74, 66]


def preset(market: str):
    """Return (furnace, practice, environment, economics) for 'turkey' or 'iran'."""
    if market == "turkey":
        fur = Furnace()
        pr = Practice()
        env = Environment(price=list(TR_PRICE), grid_ef=0.42, cap_MW=1.0e9)
        eco = Economics(steel_price=560.0, NG_per_Nm3=0.35,
                        co2_price=0.0)
        return fur, pr, env, eco
    if market == "iran":
        fur = Furnace(heel_t=40.0, P_max_MW=140.0).scaled(180.0)
        fur.heel_t = 40.0
        pr = Practice(mix={"dri": 0.85, "local": 0.15}, bucket_split=[1.0], dri_T_C=25.0,
                      O2_Nm3_min=110.0, C_inj_kg_min=40.0, coal_kg_t=0.0, NG_Nm3_min=30.0,
                      burner_min=5.0, B2_target=1.9, lime_min_kg_t=20.0, T_tap_C=1640.0,
                      C_aim_pct=0.06, next_bucket_frac=0.3)
        env = Environment(price=[20.0] * 24, grid_ef=0.60, cap_MW=1.0e9)
        eco = Economics(steel_price=470.0, NG_per_Nm3=0.05, O2_per_Nm3=0.04,
                        price_override={"dri": 250.0, "local": 260.0})
        return fur, pr, env, eco
    raise ValueError(market)
