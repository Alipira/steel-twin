"""Time-stepped coreless induction furnace (CIF) heat simulator.

Same thermochemistry and two-zone bookkeeping as the EAF model (eaf_sim.model): a solid
zone (the charge in the crucible, one temperature) and a liquid zone (bath + slag), each
holding its ABSOLUTE enthalpy, so reaction heats fall out of the species bookkeeping and the
energy balance closes exactly. What changes is the physics around them:

* Power chain: grid -> converter/transformer (eta_ps) -> coil -> charge. The load's electrical
  coupling x = R_load/R_coil sets both the coil efficiency x/(1+x) and, at the converter's
  current limit, the power it can deliver, P_rated (1+x)/(1+x_full). x grows with the share of
  the coil height filled by liquid or by solid charge (weighted by bulk density and, below the
  Curie point, by the charge being magnetic) and with lining wear (melt closer to the coil).
* Crucible volume: the charge is top-charged at its bulk density whenever a portion fits.
* No refining: there is no oxygen and no basic slag. Air at the open bath oxidises a little
  Si, C, Mn and Fe; slag FeO (rust) is reduced by the bath. P and S stay in the metal. C, Si
  and Mn are trimmed after the sample with carburizer, FeSi and FeMn.
* Losses: converter, coil (cooling water), conduction through the lining into the coil water
  (one thermal node that also stores heat between heats: cold starts cost energy), radiation
  from the bath (lid open or closed), fume.
* Lining: erosion grows exponentially with bath temperature and with stirring power; eroded
  refractory joins the slag; the slag line sets the campaign length.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from eaf_sim.config import Environment
from eaf_sim.materials import METAL
from eaf_sim.model import H_REF, LIQ, SLAG, SOL, cp_l, cp_s, h_l, h_s, mass, solve_T, zone_Cp, zone_H
from eaf_sim.thermo import DHF, M, T_REF, H_gas

from .config import IEconomics, IFurnace, IPractice
from .materials import DH_ALLOY, GRADES, bulk_density, clamp, expected_yield, library, liquidus_K

SIGMA = 5.670374419e-11  # kW m-2 K-4
SLAG_ALL = SLAG + ("S_slag",)

# Model constants. Shared 1:1 with twin/cif_model.js.
K = {
    "tau_ls": 30.0,      # s, bath -> submerged charge heat transfer (induction stirring)
    "contact_min": 0.4,  # share of the pile in contact with the bath while it rests on the pool
    "dT_sh": 20.0,       # K, bath superheat over liquidus while charge is still melting
    "tau_red": 600.0,    # s, reduction of slag FeO by the bath
    "FeO_eq": 2.0,       # slag %FeO the bath holds = FeO_eq / (%C + 1.5 %Si + 0.1 %Mn)
    "k_ox": 0.08,        # mol O2 per m2 s picked up by an open, stirred bath surface
    "eta_fume": 0.30,    # share of the fume combustion heat radiated back to the bath
    "T_fume": 900.0,     # K, fume leaving the furnace mouth
    "tau_burn": 240.0,   # s, burn-off of unrecovered carburizer
    "rho_solid": 7.80,   # t/m3, solid steel
    "rho_slag": 2.80,    # t/m3
    "meniscus": 1.10,    # bath surface / crucible cross-section (stirring dome)
    "T_curie": 1043.0,   # K
    "dT_curie": 25.0,    # K, width of the magnetic -> non-magnetic transition
    "kap0": 0.0,         # solid-charge coupling = kap0 + kap1 * bulk density (t/m3) ...
    "kap1": 0.50,        # (cal) Otto Junker: 2.0 -> 1.3 t/m3 costs ~25 kWh/t
    "mag_gain": 0.25,    # ... x (0.85 + mag_gain * magnetic share)
    "f_an": 0.35,        # frequency model: inductance drop with a non-magnetic conductive load
    "f_am": 2.0,         # frequency model: inductance rise with a magnetic charge
    "entrain": 0.15,     # kg of metal lost per kg of slag skimmed
    "tap_loss": 0.01,    # share of the tapped metal lost as spills and ladle skull
    "deslag_frac": 0.90,  # share of the slag skimmed off
    "small_solid": 200.0,  # kg, remnant charge dissolves directly in the bath
    "Kp": 0.008,         # MW/K per tonne of metal, bath temperature controller gain
    "portion": 0.10,     # top-up charge, share of crucible volume (IspatGuru: ~10 %)
    "sl_factor": 2.2,    # slag-line wear / average wall wear
    "wet_solid": 0.3,    # thermal contact of loose charge with the wall, relative to liquid
    "eps_cavity": 0.6,   # effective emissivity of an empty, hot crucible
    "T_amb": 308.15,     # K
    "c_min": 0.02,       # converter does not run below this coupling
}

LINING_COMP = {"spinel": {"MgO": 0.28, "Al2O3": 0.72}, "silica": {"SiO2": 1.0},
               "magnesia": {"MgO": 0.97, "Al2O3": 0.03}}

LEDGER = ("el_in", "ps_loss", "coil_loss", "lin_loss", "rad_loss", "E_in", "ref_in", "E_out",
          "ref_out", "steel_abs", "steel_ref", "slag_abs", "slag_ref", "gas_abs", "gas_ref",
          "offgas_extra", "q_C", "q_Fe", "q_red", "q_ox", "q_alloy")
LOG = ("t_min", "phase", "P_MW", "cap_MW", "price", "T_C", "Ts_C", "Tliq_C", "solid_t", "metal_t",
       "slag_t", "C_pct", "Si_pct", "Mn_pct", "f_Hz", "eta_coil", "coupling", "lid", "T_lin_C",
       "fill_pct", "charging", "kWh_t", "cost", "outage")
PHASES = ("charge", "melt", "deslag", "sample", "trim", "hold", "superheat", "tap", "turnaround",
          "done")


# ---------------------------------------------------------------------------
def _p4(x: float) -> float:
    x2 = x * x
    return x2 * x2


def geometry(f: IFurnace) -> dict:
    """Crucible at the new-lining state: diameter, working (coil) height, coil diameter."""
    V = f.cap_t / f.rho_liq
    D0 = (4.0 * V / (math.pi * f.HD)) ** (1.0 / 3.0)
    H = f.HD * D0
    return {"D0": D0, "H": H, "Dc": D0 + 2.0 * f.t0_m, "Hc": H * (1.0 + f.freeboard)}


def lining_mass(f: IFurnace, g: dict, t_w: float) -> float:
    """kg of refractory: wall of thickness t_w over the crucible height, plus a bottom."""
    D = g["Dc"] - 2.0 * t_w
    Dc2 = g["Dc"] * g["Dc"]
    wall = math.pi / 4.0 * (Dc2 - D * D) * g["Hc"]
    bottom = math.pi / 4.0 * Dc2 * 1.5 * f.t0_m
    return (wall + bottom) * f.rho_lin * 1000.0


@dataclass
class LiningState:
    t_w: float        # average wall thickness, m
    t_sl: float       # slag-line thickness, m (sets the reline)
    T_lin_C: float    # lining node temperature
    heats: int = 0

    @staticmethod
    def new(f: IFurnace, T_C: float | None = None) -> "LiningState":
        return LiningState(f.t0_m, f.t0_m, f.T_water_C if T_C is None else T_C, 0)

    @staticmethod
    def worn(f: IFurnace, omega: float, T_C: float | None = None, heats: int = 0) -> "LiningState":
        d = omega * (f.t0_m - f.t_min_m)
        return LiningState(f.t0_m - d / K["sl_factor"], f.t0_m - d,
                           f.T_lin_hot_C if T_C is None else T_C, heats)


@dataclass
class Plan:
    charge: dict          # material -> kg (metallics)
    carb_early_kg: float  # carburizer charged with the first basket
    heel_kg: float        # liquid heel at the start of the heat
    target_kg: float      # liquid metal in the furnace at tap
    rho_b: float          # t/m3, bulk density of the charge
    exp_pct: dict         # expected melt-down composition of the new charge, wt%


def make_plan(f: IFurnace, p: IPractice, lib: dict) -> Plan:
    mix = {k: v for k, v in p.mix.items() if v > 0}
    s = sum(mix.values())
    mix = {k: v / s for k, v in mix.items()}
    heel = p.heel_frac * f.cap_t * 1000.0
    target = p.fill * f.cap_t * 1000.0
    y = sum(w * expected_yield(lib[k]) for k, w in mix.items())
    total = max(0.0, target - heel) / y
    charge = {k: w * total for k, w in mix.items()}
    el = {e: 0.0 for e in METAL}
    for k, kg in charge.items():
        for e in METAL:
            el[e] += kg * lib[k].comp.get(e, 0.0)
    m = sum(el.values())
    exp_pct = {e: (100.0 * v / m if m > 0 else 0.0) for e, v in el.items()}
    aim_C = GRADES[p.grade]["aim"]["C"]
    need = max(0.0, aim_C - exp_pct["C"]) / 100.0 * (target - heel)
    carb = p.carb_early_frac * need / (p.rec_C * lib["carb"].comp["Ccoal"])
    return Plan(charge, carb, heel, target, bulk_density(mix) * p.pack_factor, exp_pct)


class HeatSim:
    def __init__(self, furnace: IFurnace, practice: IPractice, env: Environment,
                 econ: IEconomics, lib: dict | None = None, plan: Plan | None = None,
                 lining: LiningState | None = None, heel: dict | None = None, dt: float = 5.0,
                 log_dt: float = 10.0, max_min: float = 300.0):
        f, p = furnace, practice
        self.f, self.p, self.env, self.eco = furnace, practice, env, econ
        self.lib = lib or library()
        self.plan = plan or make_plan(furnace, practice, self.lib)
        self.g = geometry(furnace)
        self.dt = dt
        self.log_every = max(1, int(round(log_dt / dt)))
        self.max_s = max_min * 60.0
        self.t = 0.0
        self.nstep = 0
        self.nl = {sp: 0.0 for sp in LIQ}
        self.ns = {sp: 0.0 for sp in SOL}
        self.El = 0.0
        self.Es = 0.0
        self.Tl = T_REF
        self.Ts = T_REF
        self.L = {k: 0.0 for k in LEDGER}
        self.cost = {"metallics": 0.0, "carburizer": 0.0, "alloys": 0.0, "electricity": 0.0}
        self.cum = {"MWh": 0.0, "CO2_mol": 0.0, "slag_out": 0.0, "metal_in_slag": 0.0,
                    "outage_s": 0.0, "power_on_s": 0.0, "carb": 0.0, "fesi": 0.0, "femn": 0.0,
                    "lining_kg": 0.0, "lid_open_s": 0.0, "O2_air": 0.0}
        self.charged = {}
        self.mol_in = {}
        self.mol_out = {}
        # lining
        lin = lining or LiningState.worn(f, f.wear_default)
        self.t_w, self.t_sl, self.heats0 = lin.t_w, lin.t_sl, lin.heats
        self.t_sl0 = lin.t_sl
        self.m_lin = lining_mass(f, self.g, self.t_w)
        self.T_lin = lin.T_lin_C + 273.15
        self.E_lin = self.m_lin * f.cp_lin * (self.T_lin - T_REF)
        self._geom_update()
        # liquid heel carried over from the previous heat (or a fresh one at aim chemistry)
        if heel is not None:
            for sp, v in heel["nl"].items():
                self.nl[sp] = v
            self.Tl = heel["T_K"]
        elif self.plan.heel_kg > 0:
            pct = dict(self.plan.exp_pct)
            pct.update(GRADES[p.grade]["aim"])
            fe = 100.0 - sum(v for k, v in pct.items() if k != "Fe")
            pct["Fe"] = fe
            for sp in METAL:
                self.nl[sp] = self.plan.heel_kg * pct.get(sp, 0.0) / 100.0 / M[sp]
            self.Tl = p.T_hold_C + 273.15
        if mass(self.nl, METAL) > 0:
            self.El = zone_H(self.nl, LIQ, self.Tl, h_l)
        self.pool = 0.0              # mol of unrecovered carburizer burning off (298 K)
        self.E_lin0 = self.E_lin
        self.E0 = self.El + self.Es + self.E_lin
        self.ref0 = self._ref_storage()
        self.mol0 = self.storage_mol()
        # control state
        self.remaining = dict(self.plan.charge)
        self.feed_left = 0.0
        self.phase = "charge"
        self.timer = p.t_first_charge_min * 60.0
        self.first_done = False
        self.hold_left = p.hold_min * 60.0
        self.flags = []
        self.tap = None
        self.sample = None
        self.trim_kg = {}
        self.n_charges = 0
        self.t_last_charge = None
        self.t_meltdown = None
        self.log = {k: [] for k in LOG}
        self.last = {}
        self.met_charge_kg = sum(self.plan.charge.values())

    # ------------------------------------------------------------------ helpers
    def _geom_update(self):
        f, g = self.f, self.g
        D = g["Dc"] - 2.0 * self.t_w
        self.D = D
        self.A = math.pi * D * D / 4.0
        self.V_cru = self.A * g["Hc"]
        self.A_lin = math.pi * D * g["H"] + self.A
        r = D / g["D0"]
        self.r_rel = r * r
        kA = f.k_lin * self.A_lin  # W/K per m of thickness
        self.R_in = f.node * self.t_w / kA * 1000.0                                 # K/kW
        self.R_out = ((1.0 - f.node) * self.t_w / kA + f.R_ins / self.A_lin) * 1000.0  # K/kW

    def _price(self, key: str) -> float:
        return self.eco.price_override.get(key, self.lib[key].price)

    def _ref_storage(self) -> float:
        return (sum(self.nl[sp] * H_REF[sp] for sp in LIQ)
                + sum(self.ns[sp] * H_REF[sp] for sp in SOL))

    def storage_mol(self) -> dict:
        out = {}
        for sp in LIQ:
            out[sp] = out.get(sp, 0.0) + self.nl[sp]
        for sp in SOL:
            out[sp] = out.get(sp, 0.0) + self.ns[sp]
        out["Ccoal"] = out.get("Ccoal", 0.0) + self.pool
        return out

    def _flag(self, name: str):
        if name not in self.flags:
            self.flags.append(name)

    def _count(self, book: dict, sp: str, n: float):
        book[sp] = book.get(sp, 0.0) + n

    def _book_material(self, key: str, kg: float):
        self.charged[key] = self.charged.get(key, 0.0) + kg
        kind = self.lib[key].kind
        c = kg / 1000.0 * self._price(key)
        if kind == "carb":
            self.cost["carburizer"] += c
            self.cum["carb"] += kg
        elif kind == "alloy":
            self.cost["alloys"] += c
            self.cum[key] = self.cum.get(key, 0.0) + kg
        else:
            self.cost["metallics"] += c

    def _add_liq(self, sp: str, n: float, T: float):
        self._count(self.mol_in, sp, n)
        e = n * h_s(sp, T)
        self.nl[sp] += n
        self.El += e
        self.L["E_in"] += e
        self.L["ref_in"] += n * H_REF[sp]

    def _add_sol(self, sp: str, n: float, T: float):
        self._count(self.mol_in, sp, n)
        e = n * h_s(sp, T)
        self.ns[sp] += n
        self.Es += e
        self.L["E_in"] += e
        self.L["ref_in"] += n * H_REF[sp]

    def _dissolve_C(self, n: float, T: float):
        """Carburizer carbon straight into the bath: graphite -> [C] (endothermic)."""
        self._count(self.mol_in, "Ccoal", n)
        e = n * h_s("Ccoal", T)
        self.nl["C"] += n
        self.El += e
        self.L["E_in"] += e
        self.L["ref_in"] += n * H_REF["Ccoal"]
        self.L["q_C"] += n * (H_REF["Ccoal"] - H_REF["C"])

    def _remove_liq(self, sp: str, n: float, kind: str):
        self._count(self.mol_out, sp, n)
        e = n * h_l(sp, self.Tl)
        self.nl[sp] -= n
        self.El -= e
        self.L["E_out"] += e
        self.L["ref_out"] += n * H_REF[sp]
        self.L[kind + "_abs"] += e
        self.L[kind + "_ref"] += n * H_REF[sp]

    def bath_pct(self, sp: str) -> float:
        mm = mass(self.nl, METAL)
        return 100.0 * self.nl[sp] * M[sp] / mm if mm > 0 else 0.0

    def slag_pct(self, sp: str) -> float:
        ms = mass(self.nl, SLAG_ALL)
        return 100.0 * self.nl[sp] * M[sp] / ms if ms > 0 else 0.0

    def _liquidus(self) -> float:
        return liquidus_K(self.bath_pct("C"), self.bath_pct("Si"), self.bath_pct("Mn"),
                          self.bath_pct("P"))

    def _solid_Tm(self) -> float:
        mm = mass(self.ns, METAL)
        if mm <= 0:
            return 1809.0
        pc = lambda sp: 100.0 * self.ns[sp] * M[sp] / mm
        return clamp(liquidus_K(pc("C"), pc("Si"), pc("Mn"), pc("P")), 1420.0, 1809.0)

    def rem_total(self) -> float:
        return sum(self.remaining.values())

    def _levels(self) -> dict:
        """Masses, liquid and pile heights in the crucible, occupied volume."""
        m_s = mass(self.ns, SOL)
        m_l = mass(self.nl, METAL)
        m_sl = mass(self.nl, SLAG_ALL)
        rb = self.plan.rho_b
        V_sb = m_s / (rb * 1000.0)
        V_st = m_s / (K["rho_solid"] * 1000.0)
        V_l = m_l / (self.f.rho_liq * 1000.0)
        V_slag = m_sl / (K["rho_slag"] * 1000.0)
        phi = max(0.05, 1.0 - rb / K["rho_solid"])
        s = 1.0 if V_sb <= 1e-9 else clamp(V_l / (phi * V_sb), 0.0, 1.0)
        hL = (V_l + s * V_st) / self.A
        hs = (1.0 - s) * V_sb / self.A
        H = self.g["H"]
        hLc = min(hL, H)
        hsc = min(hs, H - hLc)
        return {"m_s": m_s, "m_l": m_l, "m_sl": m_sl, "s": s, "hL": hL, "hs": hs, "hLc": hLc,
                "hsc": hsc, "V_occ": self.A * (hL + hs) + V_slag}

    # ------------------------------------------------------------------ charging, additions
    def _deliver(self, dm: float):
        """Top-charge dm kg of the mix (drawn in proportion to what is left)."""
        tot = self.rem_total()
        if tot <= 0 or dm <= 0:
            return
        T = self.p.charge_T_C + 273.15
        for key in list(self.remaining):
            rem = self.remaining[key]
            if rem <= 0:
                continue
            kg = dm * rem / tot
            self.remaining[key] = rem - kg
            self._book_material(key, kg)
            for sp, w in self.lib[key].comp.items():
                self._add_sol(sp, kg * w / M[sp], T)
        if self.rem_total() < 1e-6:
            for key in self.remaining:
                self.remaining[key] = 0.0
        self.Ts = solve_T(self.ns, SOL, self.Es, min(self.Ts, 1800.0), h_s, cp_s)

    def _first_charge(self):
        lv = self._levels()
        free = max(0.0, self.V_cru - lv["V_occ"])
        self._deliver(min(self.rem_total(), free * self.plan.rho_b * 1000.0))
        kg = self.plan.carb_early_kg
        if kg > 0:
            mat = self.lib["carb"]
            self._book_material("carb", kg)
            for sp, w in mat.comp.items():
                n = kg * w / M[sp]
                if sp == "Ccoal":
                    nd = n * self.p.rec_C
                    self._add_sol("Ccoal", nd, T_REF)
                    self.pool += n - nd  # graphite at 298 K: H = ref = 0
                    self._count(self.mol_in, "Ccoal", n - nd)
                else:
                    self._add_sol(sp, n, T_REF)
            self.Ts = solve_T(self.ns, SOL, self.Es, min(self.Ts, 1800.0), h_s, cp_s)
        self.n_charges += 1
        self.first_done = True

    def _add_alloy(self, key: str, kg: float):
        """Late addition to the bath (carburizer, FeSi, FeMn) at 298 K, dissolving at once."""
        if kg <= 0:
            return
        p, nl, L = self.p, self.nl, self.L
        mat = self.lib[key]
        self._book_material(key, kg)
        for sp, w in mat.comp.items():
            n = kg * w / M[sp]
            if sp == "Ccoal":
                nd = n * p.rec_C
                self._dissolve_C(nd, T_REF)
                self.pool += n - nd
                self._count(self.mol_in, "Ccoal", n - nd)
            else:
                self._add_liq(sp, n, T_REF)
        dH = DH_ALLOY.get(key, 0.0) * kg
        if dH:
            self.El += dH
            L["E_in"] += dH
            L["ref_in"] += dH
            L["q_alloy"] += dH
        for el, ox, rec, o2 in (("Si", "SiO2", p.rec_Si, 1.0), ("Mn", "MnO", p.rec_Mn, 0.5)):
            n = min(kg * mat.comp.get(el, 0.0) / M[el] * (1.0 - rec), nl[el])
            if n > 0:
                nl[el] -= n
                nl[ox] += n
                L["q_ox"] += n * (H_REF[el] - DHF[ox])
                self._count(self.mol_in, "O2", n * o2)

    def _take_sample(self):
        self.sample = {el: self.bath_pct(el) for el in METAL}
        self.sample["T_C"] = self.Tl - 273.15
        self.sample["t_min"] = self.t / 60.0

    def trim_plan(self, pct: dict | None = None) -> dict:
        """kg of FeMn, FeSi and carburizer to bring C, Si, Mn to aim from analysis `pct`."""
        p, lib = self.p, self.lib
        g = GRADES[p.grade]
        aim, tol = g["aim"], g["tol"]
        pct = pct or self.sample
        m = mass(self.nl, METAL)
        kg = {"femn": 0.0, "fesi": 0.0, "carb": 0.0}
        if m <= 0 or not p.trim:
            return kg
        cf = lambda key, el: lib[key].comp.get(el, 0.0) + (lib[key].comp.get("Ccoal", 0.0)
                                                            if el == "C" else 0.0)
        rec = {"C": p.rec_C, "Si": p.rec_Si, "Mn": p.rec_Mn}
        src = {"Mn": "femn", "Si": "fesi", "C": "carb"}
        need = {el: pct[el] < aim[el] - 0.5 * tol[el] for el in ("Mn", "Si", "C")}
        for _ in range(6):
            madd = sum(kg[k] * sum(lib[k].comp.get(e, 0.0) for e in METAL) for k in kg)
            madd += kg["carb"] * lib["carb"].comp["Ccoal"] * p.rec_C
            m2 = m + madd
            for el in ("Mn", "Si", "C"):
                if not need[el]:
                    continue
                other = sum(kg[k] * cf(k, el) * rec[el] for k in kg if k != src[el])
                want = aim[el] / 100.0 * m2 - pct[el] / 100.0 * m - other
                kg[src[el]] = max(0.0, want / (cf(src[el], el) * rec[el]))
        return kg

    def _trim(self):
        self.trim_kg = self.trim_plan()
        for key in ("femn", "fesi", "carb"):
            self._add_alloy(key, self.trim_kg[key])
        if mass(self.nl, METAL) > 50.0:
            self.Tl = solve_T(self.nl, LIQ, self.El, self.Tl, h_l, cp_l)

    def _skim(self, frac: float):
        """Remove a share of the slag with some entrained metal."""
        m_sl = mass(self.nl, SLAG_ALL)
        m_l = mass(self.nl, METAL)
        if m_sl <= 0.0 or frac <= 0.0:
            return
        for sp in SLAG_ALL:
            n = self.nl[sp] * frac
            if n > 0:
                self._remove_liq(sp, n, "slag")
        m_ent = min(K["entrain"] * m_sl * frac, 0.02 * m_l)
        if m_l > 0 and m_ent > 0:
            fr = m_ent / m_l
            for sp in METAL:
                n = self.nl[sp] * fr
                if n > 0:
                    self._remove_liq(sp, n, "slag")
        self.cum["slag_out"] += m_sl * frac
        self.cum["metal_in_slag"] += m_ent

    def _do_tap(self):
        mm = mass(self.nl, METAL)
        heel = self.p.heel_frac * self.f.cap_t * 1000.0
        tap = max(0.0, mm - heel)
        ms = mass(self.nl, SLAG_ALL)
        self.tap = {"t_min": self.t / 60.0, "T_C": self.Tl - 273.15, "kg": tap,
                    "chem": {sp: self.bath_pct(sp) for sp in METAL},
                    "slag_pct": {sp: self.slag_pct(sp) for sp in SLAG}, "slag_kg": ms}
        frac = tap / mm if mm > 0 else 0.0
        for sp in METAL:
            n = self.nl[sp] * frac
            if n > 0:
                self._remove_liq(sp, n, "steel")
        self.tap["kg"] = tap * (1.0 - K["tap_loss"])  # spills and ladle skull leave with it
        for sp in SLAG_ALL:
            n = self.nl[sp]
            if n > 0:
                self._remove_liq(sp, n, "slag")
        self.cum["slag_out"] += ms
        if tap < 0.5 * self.f.cap_t * 1000.0:
            self._flag("short_tap")

    def add_delay(self, minutes: float):
        """Downstream delay (caster or moulding line not ready): hold the bath longer."""
        self.hold_left += minutes * 60.0

    # ------------------------------------------------------------------ phase logic
    def _phase_logic(self):
        p = self.p
        ph = self.phase
        if ph in ("charge", "melt", "deslag", "sample", "trim", "hold", "superheat") \
                and self.t >= self.max_s:
            self._flag("timeout")
            self._do_tap()
            self.phase, self.timer = "tap", p.t_tap_min * 60.0
            return
        if ph == "charge":
            if not self.first_done:
                self._first_charge()
            if self.timer <= 0:
                self.phase = "melt"
        elif ph == "melt":
            if self.rem_total() <= 0 and self.feed_left <= 1e-9 and mass(self.ns, SOL) <= 1.0:
                self.t_meltdown = self.t
                self.phase, self.timer = "deslag", p.t_deslag_min * 60.0
        elif ph == "deslag":
            if self.timer <= 0:
                self._take_sample()
                self.phase, self.timer = "sample", p.t_sample_min * 60.0
        elif ph == "sample":
            if self.timer <= 0:
                self._trim()
                self.phase, self.timer = "trim", p.t_trim_min * 60.0
        elif ph == "trim":
            if self.timer <= 0:
                self.phase = "hold" if self.hold_left > 0 else "superheat"
        elif ph == "hold":
            if self.hold_left <= 0:
                self.phase = "superheat"
        elif ph == "superheat":
            if self.hold_left > 0:
                self.phase = "hold"
            elif self.Tl >= p.T_tap_C + 273.15:
                self._do_tap()
                self.phase, self.timer = "tap", p.t_tap_min * 60.0
        elif ph == "tap":
            if self.timer <= 0:
                self.phase, self.timer = "turnaround", p.t_turnaround_min * 60.0
        elif ph == "turnaround":
            if self.timer <= 0:
                self.phase = "done"

    # ------------------------------------------------------------------ physics
    def _solids_update(self, Q_heat: float, Q_direct: float):
        """Q_heat (induction, wall contact) warms the whole charge; Q_direct (from the bath)
        melts submerged charge where it is applied. Both kJ."""
        ns = self.ns
        ms = mass(ns, SOL)
        if ms <= 0.0:
            self.El += Q_heat + Q_direct + self.Es
            self.Es = 0.0
            return
        if ms < K["small_solid"] and mass(self.nl, METAL) > 1000.0:
            self._melt_fraction(1.0, self.Es + Q_heat + Q_direct)
            return
        self.Es += Q_heat
        self._pile_melt()
        if Q_direct > 0.0 and mass(ns, SOL) > 0.0:
            Tm = self._solid_Tm()
            need = 0.0
            for sp in SOL:
                v = ns[sp]
                if v > 0.0:
                    need += v * h_l("C" if sp == "Ccoal" else sp, Tm)
            E0 = self.Es
            need -= E0
            self.Es += Q_direct
            if Q_direct >= need:
                self._melt_fraction(1.0, self.Es)
            else:
                phi = Q_direct / need
                self._melt_fraction(phi, phi * E0 + Q_direct)
        elif Q_direct > 0.0:
            self.El += Q_direct

    def _pile_melt(self):
        ns = self.ns
        self.Ts = solve_T(ns, SOL, self.Es, self.Ts, h_s, cp_s)
        Tm = self._solid_Tm()
        if self.Ts > Tm:
            H_Tm = zone_H(ns, SOL, Tm, h_s)
            exc = self.Es - H_Tm
            Lt = 0.0
            for sp in SOL:
                v = ns[sp]
                if v > 0.0:
                    Lt += v * (h_l("C" if sp == "Ccoal" else sp, Tm) - h_s(sp, Tm))
            if exc >= Lt:
                self._melt_fraction(1.0, self.Es)
            else:
                phi = exc / Lt
                self._melt_fraction(phi, phi * H_Tm + exc)
                self.Ts = Tm

    def _melt_fraction(self, phi: float, transfer: float):
        seed = self.Tl < 1000.0 or mass(self.nl, METAL) <= 0.0
        Tm = self._solid_Tm() if seed else 0.0
        for sp in SOL:
            v = self.ns[sp]
            if v <= 0.0:
                continue
            dn = v if phi >= 1.0 else v * phi
            self.ns[sp] = 0.0 if phi >= 1.0 else v - dn
            if sp == "Ccoal":
                self.nl["C"] += dn
                self.L["q_C"] += dn * (H_REF["Ccoal"] - H_REF["C"])
            else:
                self.nl[sp] += dn
        self.El += transfer
        self.Es -= transfer
        if phi >= 1.0:
            self.Es = 0.0
            self.Ts = T_REF
        if seed:
            self.Tl = Tm  # first liquid: start the Newton solve at the melting point

    def _freeze_check(self):
        mm = mass(self.nl, METAL)
        if mm < 1000.0:
            return
        Tliq = self._liquidus()
        if self.Tl >= Tliq - 0.5:
            return
        H_at = zone_H(self.nl, LIQ, Tliq, h_l)
        deficit = H_at - self.El
        Lm = 0.0
        for sp in METAL:
            v = self.nl[sp]
            if v > 0:
                Lm += v * (h_l(sp, Tliq) - h_s(sp, Tliq))
        psi = min(0.95, deficit / Lm)
        e_sol = 0.0
        for sp in METAL:
            dn = self.nl[sp] * psi
            if dn > 0:
                self.nl[sp] -= dn
                self.ns[sp] += dn
                e_sol += dn * h_s(sp, Tliq)
        self.El -= e_sol
        self.Es += e_sol
        self.Tl = solve_T(self.nl, LIQ, self.El, Tliq, h_l, cp_l)
        self.Ts = solve_T(self.ns, SOL, self.Es, Tliq, h_s, cp_s)
        if self.phase not in ("tap", "turnaround", "done"):
            self._flag("bath_freezing")

    def _chem(self, dt: float, lf: float, Ab: float) -> float:
        """Air oxidation at the open bath and reduction of slag FeO by the bath.
        Returns mol CO leaving the bath."""
        nl, L = self.nl, self.L
        m = mass(nl, METAL)
        C = 100.0 * nl["C"] * M["C"] / m
        Si = 100.0 * nl["Si"] * M["Si"] / m
        Mn = 100.0 * nl["Mn"] * M["Mn"] / m
        # oxidation preference: Si and Mn at lower temperature, C above ~1500 degC
        wC = C * math.exp((self.Tl - 1720.0) / 80.0)
        wSi = 4.0 * Si
        wMn = 0.5 * Mn
        CO = 0.0
        nO2 = K["k_ox"] * Ab * lf * dt
        self._count(self.mol_in, "O2", nO2)
        self.cum["O2_air"] += nO2
        nO0 = 2.0 * nO2
        nO = nO0
        W = wC + wSi + wMn + 0.02
        d = min(nl["Si"], 0.5 * nO0 * wSi / W)
        nl["Si"] -= d; nl["SiO2"] += d; nO -= 2.0 * d
        L["q_ox"] += d * (H_REF["Si"] - DHF["SiO2"])
        d = min(nl["C"], nO0 * wC / W)
        nl["C"] -= d; CO += d; nO -= d
        L["q_C"] += d * (H_REF["C"] - DHF["CO"])
        d = min(nl["Mn"], nO0 * wMn / W)
        nl["Mn"] -= d; nl["MnO"] += d; nO -= d
        L["q_ox"] += d * (H_REF["Mn"] - DHF["MnO"])
        d = min(0.5 * nl["Fe"], max(0.0, nO))
        nl["Fe"] -= d; nl["FeO"] += d
        L["q_Fe"] += d * (H_REF["Fe"] - DHF["FeO"])
        # slag FeO (rust, oxidation products) reduced by the bath, down to the FeO the bath's
        # C, Si and Mn can hold it at (a low-carbon steel bath leaves an FeO-rich slag)
        ms = mass(nl, SLAG_ALL)
        feo = 100.0 * nl["FeO"] * M["FeO"] / ms if ms > 0 else 0.0
        feo_eq = clamp(K["FeO_eq"] / max(C + 1.5 * Si + 0.1 * Mn, 1e-3), 0.3, 50.0)
        drive = clamp(1.0 - feo_eq / feo, 0.0, 1.0) if feo > 0 else 0.0
        x = nl["FeO"] * (1.0 - math.exp(-dt / K["tau_red"])) * drive
        W2 = wC + wSi + wMn
        if x > 0.0 and W2 > 1e-12:
            d = min(nl["Si"], 0.5 * x * wSi / W2)
            nl["Si"] -= d; nl["SiO2"] += d; nl["FeO"] -= 2.0 * d; nl["Fe"] += 2.0 * d
            L["q_ox"] += d * (H_REF["Si"] + 2.0 * DHF["FeO"] - DHF["SiO2"] - 2.0 * H_REF["Fe"])
            d = min(nl["C"], x * wC / W2)
            nl["C"] -= d; nl["FeO"] -= d; nl["Fe"] += d; CO += d
            L["q_red"] += d * (DHF["FeO"] + H_REF["C"] - H_REF["Fe"] - DHF["CO"])
            d = min(nl["Mn"], x * wMn / W2)
            nl["Mn"] -= d; nl["MnO"] += d; nl["FeO"] -= d; nl["Fe"] += d
            L["q_ox"] += d * (H_REF["Mn"] + DHF["FeO"] - DHF["MnO"] - H_REF["Fe"])
        return CO

    def _fume(self, CO: float, dt: float) -> float:
        """CO from the bath and unrecovered carburizer burn to CO2 in the hood.
        Returns the heat radiated back to the charge (kJ)."""
        L = self.L
        eCO = CO * H_gas("CO", self.Tl) if CO > 0 else 0.0
        self.El -= eCO
        nb = self.pool * (1.0 - math.exp(-dt / K["tau_burn"])) if self.pool > 0 else 0.0
        self.pool -= nb
        n2 = CO + nb
        if n2 <= 0.0:
            return 0.0
        nO2 = 0.5 * CO + nb
        self._count(self.mol_in, "O2", nO2)
        nN2 = 3.76 * nO2
        H_out = n2 * H_gas("CO2", K["T_fume"]) + nN2 * H_gas("N2", K["T_fume"])
        Qav = eCO - H_out
        Qb = K["eta_fume"] * Qav if Qav > 0 else 0.0
        L["E_out"] += H_out + Qav - Qb
        L["gas_abs"] += H_out + Qav - Qb
        L["ref_out"] += n2 * DHF["CO2"]
        L["gas_ref"] += n2 * DHF["CO2"]
        L["offgas_extra"] += Qav - Qb
        L["q_C"] += CO * (DHF["CO"] - DHF["CO2"]) + nb * (H_REF["Ccoal"] - DHF["CO2"])
        self.cum["CO2_mol"] += n2
        self._count(self.mol_out, "CO2", n2)
        return Qb

    def _wear(self, dt: float, wl: float, P: float):
        f = self.f
        rate = (f.wear_mm_h / 3.6e6 * math.exp((self.Tl - f.T_wear_ref_C - 273.15) / f.wear_theta_K)
                * (0.4 + 0.6 * P / f.P_rated_MW) * wl)
        d = rate * dt
        if d <= 0.0:
            return
        self.t_w -= d
        self.t_sl -= d * K["sl_factor"]
        m_new = lining_mass(f, self.g, self.t_w)
        dm = self.m_lin - m_new
        self.m_lin = m_new
        for sp, w in LINING_COMP[f.lining].items():
            n = dm * w / M[sp]
            self._count(self.mol_in, sp, n)
            self.E_lin -= n * (h_s(sp, self.T_lin) - H_REF[sp])
            self.nl[sp] += n
            self.El += n * h_s(sp, self.T_lin)
            self.L["E_in"] += n * H_REF[sp]
            self.L["ref_in"] += n * H_REF[sp]
        self.cum["lining_kg"] += dm
        self._geom_update()

    def _freq(self, lv: dict, mag: float, kap: float) -> float:
        """Resonant frequency of the coil + capacitor tank (illustrative signature model)."""
        H = self.g["H"]
        hl, hs = lv["hLc"] / H, lv["hsc"] / H
        solid_frac = self.plan.rho_b / K["rho_solid"]
        Lr = 1.0 + K["f_am"] * hs * mag * solid_frac - K["f_an"] * self.r_rel * (hl + kap * (1.0 - mag) * hs)
        return self.f.f_rated_Hz * math.sqrt((1.0 - K["f_an"]) / max(Lr, 0.2))

    # ------------------------------------------------------------------ step
    def step(self):
        f, p, dt, L = self.f, self.p, self.dt, self.L
        t = self.t
        cap = self.env.cap_at(t)
        price = self.env.price_at(t)
        self._phase_logic()
        ph = self.phase
        nl = self.nl

        # top-up charging whenever a portion fits
        charging = ph == "charge"
        if ph == "melt":
            if self.feed_left <= 1e-9 and self.rem_total() > 0:
                lv = self._levels()
                portion = min(self.rem_total(), K["portion"] * self.V_cru * self.plan.rho_b * 1000.0)
                if (self.V_cru - lv["V_occ"]) * self.plan.rho_b * 1000.0 >= portion:
                    self.feed_left = portion
                    self.n_charges += 1
            if self.feed_left > 1e-9:
                dm = min(self.feed_left, f.feeder_t_min * 1000.0 / 60.0 * dt)
                self._deliver(dm)
                self.feed_left -= dm
                if self.feed_left < 1e-9:
                    self.feed_left = 0.0
                charging = True
                if self.rem_total() <= 0:
                    self.t_last_charge = t + dt
        lv = self._levels()
        m_s, m_l = lv["m_s"], lv["m_l"]
        liquid = m_l > 50.0
        heel_hold = ph == "turnaround" and m_l > 1000.0

        # lid
        forced = (charging or ph in ("deslag", "tap")
                  or (ph == "sample" and self.timer > (p.t_sample_min - 1.0) * 60.0)
                  or (ph == "turnaround" and not heel_hold))
        lf = 1.0 if forced else p.lid_open_frac + (1.0 - p.lid_open_frac) * f.lid_closed
        self.cum["lid_open_s"] += dt if forced else dt * p.lid_open_frac

        # coupling and the electrical operating point
        H = self.g["H"]
        rb = self.plan.rho_b
        mag = 1.0 / (1.0 + math.exp((self.Ts - K["T_curie"]) / K["dT_curie"])) if m_s > 0 else 0.0
        kap = clamp(K["kap0"] + K["kap1"] * rb, 0.3, 1.0) * (0.85 + K["mag_gain"] * mag)
        c = self.r_rel * (lv["hLc"] + kap * lv["hsc"]) / H
        xf = f.eta_coil / (1.0 - f.eta_coil)
        x = xf * c
        eta_c = x / (1.0 + x)
        P_av = f.P_rated_MW * min(1.0, (1.0 + x) / (1.0 + xf))

        # losses at the start of the step (also the controller's feed-forward)
        Ta4 = _p4(K["T_amb"])
        Ab = self.A * K["meniscus"]
        q_rl = q_rs = q_rlin = 0.0
        eps = f.eps_bath * SIGMA * lf
        if liquid:
            w = clamp(lv["hs"] / 0.3, 0.0, 1.0) if m_s > 0 else 0.0
            q_rl = eps * Ab * (1.0 - w) * (_p4(self.Tl) - Ta4)
            q_rs = eps * Ab * w * (_p4(self.Ts) - Ta4)
        elif m_s > 0:
            q_rs = eps * self.A * (_p4(self.Ts) - Ta4)
        else:
            q_rlin = K["eps_cavity"] * SIGMA * lf * self.A * (_p4(self.T_lin) - Ta4)
        wl = clamp(lv["hL"] / H, 0.0, 1.0) if liquid else 0.0
        ws = clamp(lv["hs"] / H, 0.0, 1.0 - wl) * K["wet_solid"] if m_s > 0 else 0.0
        q_bl = wl * (self.Tl - self.T_lin) / self.R_in
        q_sl = ws * (self.Ts - self.T_lin) / self.R_in
        q_lw = (self.T_lin - (f.T_water_C + 273.15)) / self.R_out

        # power request
        Tl = self.Tl
        if ph in ("charge", "tap", "done"):
            req = 0.0
        elif ph == "melt":
            req = p.power_level * f.P_rated_MW
        else:
            if ph == "superheat" and p.T_tap_C + 273.15 - Tl > 15.0:
                req = p.power_level * f.P_rated_MW
            elif ph == "turnaround" and not heel_hold:
                req = 0.0
            else:
                T_set = p.T_tap_C + 276.15 if ph == "superheat" else p.T_hold_C + 273.15
                loss = q_rl + max(0.0, q_bl)
                req = max(0.0, loss / 1000.0 / (f.eta_ps * max(eta_c, 0.3))
                          + K["Kp"] * m_l / 1000.0 * (T_set - Tl))
        P = min(req, P_av, cap)
        if c < K["c_min"] or P < f.P_min_frac * f.P_rated_MW:
            P = 0.0
        on = P > 0.0
        outage = req > 0.0 and cap < f.P_min_frac * f.P_rated_MW
        if outage:
            self.cum["outage_s"] += dt

        # electrical energy -> converter loss, coil loss, induced heat
        E = P * dt * 1000.0
        ps = (1.0 - f.eta_ps) * E
        Ec = E - ps
        coil = (1.0 - eta_c) * Ec
        Qi = Ec - coil
        L["el_in"] += E
        L["ps_loss"] += ps
        L["coil_loss"] += coil
        den = lv["hLc"] + kap * lv["hsc"]
        wL = lv["hLc"] / den if den > 0 else 0.0
        Ql = wL * Qi
        Qs = Qi - Ql

        # lining node, radiation
        self.E_lin += (q_bl + q_sl - q_lw - q_rlin) * dt
        L["lin_loss"] += q_lw * dt
        L["rad_loss"] += (q_rl + q_rs + q_rlin) * dt
        Ql -= (q_rl + q_bl) * dt
        Qs -= (q_rs + q_sl) * dt
        if not liquid:
            Qs += Ql
            Ql = 0.0

        # bath chemistry and fume
        CO = self._chem(dt, lf, Ab) if liquid else 0.0
        Qb = self._fume(CO, dt)
        if liquid:
            Ql += Qb
        else:
            Qs += Qb

        # bath temperature, then bath -> submerged charge
        self.El += Ql
        if liquid:
            self.Tl = solve_T(nl, LIQ, self.El, self.Tl, h_l, cp_l)
        Qd = 0.0
        m_s = mass(self.ns, SOL)
        if liquid and m_s > 1.0:
            exc = self.Tl - (self._liquidus() + K["dT_sh"])
            if exc > 0:
                Cl = zone_Cp(nl, LIQ, self.Tl, cp_l)
                # the pile rests on the pool: its bottom layer touches the bath even when little
                # of it is submerged
                contact = max(lv["s"], K["contact_min"]) * min(1.0, m_s / (0.002 * m_l))
                Qls = Cl / K["tau_ls"] * exc * dt * contact
                self.El -= Qls
                Qd += Qls
        self._solids_update(Qs, Qd)

        # deslagging, lining wear
        if ph == "deslag":
            self._skim(1.0 - (1.0 - K["deslag_frac"]) ** (dt / (p.t_deslag_min * 60.0)))
        if liquid and wl > 0:
            self._wear(dt, wl, P)
        self.T_lin = T_REF + self.E_lin / (self.m_lin * f.cp_lin)
        if mass(nl, METAL) > 50.0:
            self.Tl = solve_T(nl, LIQ, self.El, self.Tl, h_l, cp_l)
            self._freeze_check()

        # bookkeeping
        mwh = P * dt / 3600.0
        self.cum["MWh"] += mwh
        self.cost["electricity"] += mwh * price
        if on:
            self.cum["power_on_s"] += dt
        if ph in ("charge", "deslag", "sample", "trim", "tap", "turnaround"):
            self.timer -= dt
        if ph == "hold":
            self.hold_left -= dt
        self.last = {"P": P, "cap": cap, "price": price, "outage": outage, "on": on,
                     "eta_c": eta_c, "c": c, "f_Hz": self._freq(lv, mag, kap), "lf": lf,
                     "charging": charging, "fill": lv["V_occ"] / self.V_cru, "P_av": P_av,
                     "q_rad": q_rl + q_rs + q_rlin, "q_lin": q_lw}
        self.t += dt
        self.nstep += 1
        if self.nstep % self.log_every == 0 or self.phase == "done":
            self._log()

    def _log(self):
        lg, la = self.log, self.last
        mm = mass(self.nl, METAL)
        msol = mass(self.ns, SOL)
        vals = (self.t / 60.0, self.phase, la.get("P", 0.0), min(la.get("cap", 0.0), 1e4),
                la.get("price", 0.0), self.Tl - 273.15 if mm > 50.0 else None,
                self.Ts - 273.15 if msol > 0 else None,
                self._liquidus() - 273.15 if mm > 50.0 else None,
                msol / 1000.0, mm / 1000.0, mass(self.nl, SLAG_ALL) / 1000.0,
                self.bath_pct("C"), self.bath_pct("Si"), self.bath_pct("Mn"),
                la.get("f_Hz", 0.0), la.get("eta_c", 0.0), la.get("c", 0.0), la.get("lf", 0.0),
                self.T_lin - 273.15, 100.0 * la.get("fill", 0.0), bool(la.get("charging")),
                self.cum["MWh"] * 1000.0 / self.f.cap_t, sum(self.cost.values()),
                bool(la.get("outage")))
        for k, v in zip(LOG, vals):
            lg[k].append(v)

    def run(self):
        while self.phase != "done":
            self.step()
        return self.result()

    # ------------------------------------------------------------------ results
    def lining_state(self) -> LiningState:
        return LiningState(self.t_w, self.t_sl, self.T_lin - 273.15, self.heats0 + 1)

    def heel_state(self):
        if mass(self.nl, METAL) < 1000.0:
            return None
        return {"nl": {sp: self.nl[sp] for sp in METAL}, "T_K": self.Tl}

    def balance(self) -> dict:
        L = self.L
        E_end = self.El + self.Es + self.E_lin
        ref_end = self._ref_storage()
        losses = L["ps_loss"] + L["coil_loss"] + L["lin_loss"] + L["rad_loss"]
        closure = L["el_in"] + L["E_in"] - L["E_out"] - losses - (E_end - self.E0)
        chem = L["ref_in"] - L["ref_out"] - (ref_end - self.ref0)
        q_sum = L["q_C"] + L["q_Fe"] + L["q_red"] + L["q_ox"] + L["q_alloy"]
        El0 = self.E0 - self.E_lin0
        ins = {"electrical": L["el_in"], "chem_carbon": L["q_C"], "chem_iron": L["q_Fe"],
               "chem_Si_Mn": L["q_ox"], "FeO_reduction": L["q_red"],
               "alloy_solution": L["q_alloy"], "hot_charge": L["E_in"] - L["ref_in"]}
        outs = {"metal": L["steel_abs"] - L["steel_ref"], "slag": L["slag_abs"] - L["slag_ref"],
                "fume": L["gas_abs"] - L["gas_ref"], "converter": L["ps_loss"],
                "coil": L["coil_loss"], "lining_conduction": L["lin_loss"],
                "radiation": L["rad_loss"], "lining_storage": self.E_lin - self.E_lin0,
                "heel_change": (self.El + self.Es - ref_end) - (El0 - self.ref0)}
        tot = L["el_in"] + L["E_in"]
        return {"in": {k: v / 1000.0 for k, v in ins.items()},
                "out": {k: v / 1000.0 for k, v in outs.items()},
                "closure_rel": closure / tot if tot else 0.0,
                "hess_gap_rel": (chem - q_sum) / max(1.0, abs(chem))}

    def result(self) -> dict:
        f, p = self.f, self.p
        tap = self.tap or {"kg": 0.0, "T_C": self.Tl - 273.15, "chem": {}, "slag_pct": {},
                           "t_min": self.t / 60.0, "slag_kg": 0.0}
        tap_t = max(tap["kg"] / 1000.0, 1e-9)
        met_t = sum(self.charged.values()) / 1000.0  # metallics, carburizer and alloys
        prec = sum(v / 1000.0 * self.lib[k].co2_precursor for k, v in self.charged.items())
        direct = self.cum["CO2_mol"] * 0.04401 / 1000.0
        indirect = self.cum["MWh"] * self.env.grid_ef
        g = GRADES.get(p.grade, GRADES["rebar"])
        chem = tap["chem"]
        off = [el for el, lim in g["max"].items() if chem.get(el, 0.0) > lim]
        for el, a in g["aim"].items():
            if chem.get(el, 0.0) > a + g["tol"][el]:
                off.append(el + " high")
            elif chem.get(el, 0.0) < a - g["tol"][el]:
                off.append(el + " low")
        # lining: wear this heat, cost and consumption
        span = f.t0_m - f.t_min_m
        wear_sl = self.t_sl0 - self.t_sl
        frac = wear_sl / span
        m_new = lining_mass(f, self.g, f.t0_m)
        costs = dict(self.cost)
        costs["refractory"] = frac * (m_new / 1000.0 * f.lining_price + f.reline_cost)
        costs["carbon_price"] = self.eco.co2_price * (direct + prec)
        total = sum(costs.values())
        bal = self.balance()
        per_t = lambda mj: mj / 3.6 / tap_t
        melt_min = (self.t_meltdown if self.t_meltdown is not None else self.t) / 60.0
        slag = tap["slag_pct"]
        return {
            "tap_t": tap_t,
            "yield_pct": 100.0 * tap_t / met_t if met_t else 0.0,
            "tap_to_tap_min": self.t / 60.0,
            "tap_time_min": tap["t_min"],
            "melt_min": melt_min,
            "melt_rate_t_h": (met_t / (melt_min / 60.0)) if melt_min > 0 else 0.0,
            "last_charge_pct": (100.0 * self.t_last_charge / (tap["t_min"] * 60.0)
                                if self.t_last_charge and tap["t_min"] > 0 else 0.0),
            "n_charges": self.n_charges,
            "power_on_min": self.cum["power_on_s"] / 60.0,
            "outage_min": self.cum["outage_s"] / 60.0,
            "kWh_t": self.cum["MWh"] * 1000.0 / tap_t,
            "MWh": self.cum["MWh"],
            "avg_MW": self.cum["MWh"] / (self.cum["power_on_s"] / 3600.0) if self.cum["power_on_s"] else 0.0,
            "T_tap_C": tap["T_C"],
            "chem_pct": chem,
            "sample_pct": dict(self.sample) if self.sample else {},
            "trim_kg": dict(self.trim_kg),
            "grade": p.grade, "off_spec": off,
            "slag_kg_t": self.cum["slag_out"] / tap_t,
            "slag_FeO_pct": slag.get("FeO", 0.0),
            "metal_in_slag_kg_t": self.cum["metal_in_slag"] / tap_t,
            "carb_kg_t": self.cum["carb"] / tap_t,
            "fesi_kg_t": self.cum.get("fesi", 0.0) / tap_t,
            "femn_kg_t": self.cum.get("femn", 0.0) / tap_t,
            "pack_t_m3": self.plan.rho_b,
            "lid_open_min": self.cum["lid_open_s"] / 60.0,
            "productivity_t_h": tap_t / (self.t / 3600.0),
            "lining": {"t_w_mm": 1000.0 * self.t_w, "t_sl_mm": 1000.0 * self.t_sl,
                       "wear_sl_mm": 1000.0 * wear_sl, "heats": self.heats0 + 1,
                       "heats_left": (self.t_sl - f.t_min_m) / wear_sl if wear_sl > 0 else 0.0,
                       "campaign_heats": span / wear_sl if wear_sl > 0 else 0.0,
                       "refractory_kg_t": frac * m_new / tap_t,
                       "eroded_kg": self.cum["lining_kg"], "T_lin_C": self.T_lin - 273.15},
            "co2_t_t": {"direct": direct / tap_t, "precursors": prec / tap_t,
                        "cbam_boundary": (direct + prec) / tap_t,
                        "electricity": indirect / tap_t},
            "cost_usd_t": {k: v / tap_t for k, v in costs.items()},
            "cost_total_usd_t": total / tap_t,
            "margin_usd_t": self.eco.product_price - total / tap_t,
            "energy_kWh_t": {"in": {k: per_t(v) for k, v in bal["in"].items()},
                             "out": {k: per_t(v) for k, v in bal["out"].items()}},
            "closure_rel": bal["closure_rel"], "hess_gap_rel": bal["hess_gap_rel"],
            "flags": list(self.flags),
            "charged_kg": dict(self.charged),
        }


def simulate(furnace, practice, env, econ, lib=None, **kw):
    sim = HeatSim(furnace, practice, env, econ, lib=lib, **kw)
    return sim.run(), sim


def campaign(furnace, practice, env, econ, n_heats: int, lining: LiningState | None = None,
             lib=None, gap_min: float = 0.0, reline: bool = True):
    """Run consecutive heats on one lining. The lining node cools for gap_min between heats
    (crucible empty, lid closed) and the liquid heel, if any, carries over."""
    import copy
    rows = []
    lin = lining or LiningState.new(furnace)
    heel = None
    env = copy.deepcopy(env)
    for _ in range(n_heats):
        sim = HeatSim(furnace, practice, env, econ, lib=lib, lining=lin, heel=heel)
        r = sim.run()
        rows.append(r)
        lin = sim.lining_state()
        heel = sim.heel_state()
        env.clock_start_h = (env.clock_start_h + (r["tap_to_tap_min"] + gap_min) / 60.0) % 24.0
        if gap_min > 0:
            lin.T_lin_C = cool_lining(furnace, lin, gap_min)
        if reline and lin.t_sl <= furnace.t_min_m:
            lin = LiningState.new(furnace)
            heel = None
    return rows


def cool_lining(f: IFurnace, lin: LiningState, minutes: float) -> float:
    """Node temperature after an idle period with an empty crucible and the lid closed."""
    probe = HeatSim.__new__(HeatSim)
    probe.f, probe.g, probe.t_w = f, geometry(f), lin.t_w
    probe._geom_update()
    C = lining_mass(f, probe.g, lin.t_w) * f.cp_lin
    tau = C * probe.R_out
    Tw = f.T_water_C
    return Tw + (lin.T_lin_C - Tw) * math.exp(-minutes * 60.0 / tau)
