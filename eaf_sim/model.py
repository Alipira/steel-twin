"""Time-stepped EAF heat simulator.

Two zones share one energy bookkeeping:
  * solid zone  - bucket-charged scrap / pig iron / HBI (+ charge coal), one temperature
  * liquid zone - metal bath + slag at one temperature
Each zone stores its ABSOLUTE enthalpy (formation + sensible, kJ). Reactions only move
moles between species, so reaction heats appear automatically and energy is conserved
exactly; temperatures are recovered by Newton iteration on H(T) = E.

The freeboard is a pass-through control volume: CO from the bath, charge-coal burn-off,
electrode carbon, air ingress and burner gas react there; a share of the released heat
returns to the charge, the rest leaves with the off-gas.
"""
from __future__ import annotations

import math

from .config import Economics, Environment, Furnace, Practice
from .materials import GRADES, METAL, OXIDES, clamp, default_library
from .plan import make_plan
from .thermo import (DHF, L_SLAG, LHV_CH4, M, MOL_PER_NM3, T_REF, Cp_metal, Cp_oxide,
                     H_gas, H_metal, H_oxide, liquidus_K, table_Cp, table_H)

SLAG = ("FeO", "SiO2", "CaO", "MgO", "Al2O3", "MnO", "P2O5", "Cr2O3")
LIQ = METAL + SLAG + ("S_slag",)
SOL = METAL + OXIDES + ("Ccoal",)
_SLAG_SET = frozenset(SLAG)
_OX_SET = frozenset(OXIDES)

# Model constants (kinetics / partition). Shared 1:1 with twin/eaf_model.js.
K = {
    "tau_ls": 60.0,      # s, bath -> scrap heat transfer time constant
    "dT_sh": 30.0,       # K, bath superheat above liquidus kept while scrap melts
    "inj_red": 0.70,     # injected C share reducing slag FeO
    "inj_dis": 0.15,     # injected C share dissolving in the bath (rest burns off)
    "insitu": 0.95,      # DRI FeO reduced in situ by its own carbon (max)
    "C_eq": 0.02,        # %C where decarburisation efficiency reaches zero
    "C_crit": 0.20,      # %C above which decarburisation is O2-supply limited
    "eta_dc": 0.95,      # max share of absorbed O going to carbon
    "tau_foam": 45.0,    # s
    "k_Mn": 2.0,         # (%MnO)/[%Mn] = k_Mn * (%FeO)
    "k_Cr": 0.32,        # (%Cr2O3)/[%Cr] = k_Cr * (%FeO)
    "L_S": 4.0,          # (%S)/[%S]
    "tau_eq": 120.0,     # s, slag-metal partition relaxation
    "tau_coal": 180.0,   # s, charge-coal burn-off
    "slag_heel": 0.01,   # carry-over slag, fraction of tap weight
    "dust_s": 2400.0,    # s, dust spread over this much power-on time
    "small_solid": 500.0,  # kg, remnant scrap dissolves directly into the bath
    "beta_arc": 0.6,     # share of arc heat on the scrap that melts it directly (rest heats the pile)
    "FeO_set": 32.0,     # %FeO the carbon-injection controller aims for
    "C_tol": 0.03,       # %C above aim still accepted at tap
    "P_approach": 0.3,   # EAF slags reach ~30 % of Healy's equilibrium P partition
    "O2_bore": 0.5,      # lance share of nominal during bore-in
    "O2_early": 0.8,     # lance share of nominal while most of the bucket is still solid
    "FeO_max": 50.0,     # lancing is throttled as slag FeO approaches this
    "Cinj_xs": 0.85,     # carbon injection runs once the solid share drops below this
}


# ---------------------------------------------------------------------------
# species enthalpies (kJ/mol) and heat capacities (kJ/mol/K)
def h_l(sp: str, T: float) -> float:
    """Liquid zone: metal bath species and slag species."""
    if sp in _SLAG_SET:
        h = H_oxide(sp, T, True)
        return h if sp == "FeO" else h + L_SLAG * M[sp]
    if sp == "S_slag":
        return H_metal("S", T, True)
    return H_metal(sp, T, True)


def cp_l(sp: str, T: float) -> float:
    if sp in _SLAG_SET:
        return Cp_oxide(sp, T, True)
    if sp == "S_slag":
        return Cp_metal("S", T, True)
    return Cp_metal(sp, T, True)


def h_s(sp: str, T: float) -> float:
    """Solid zone and incoming materials."""
    if sp in _OX_SET:
        return H_oxide(sp, T, False)
    if sp == "Ccoal":
        return table_H("Cgr", T)
    return H_metal(sp, T, False)


def cp_s(sp: str, T: float) -> float:
    if sp in _OX_SET:
        return Cp_oxide(sp, T, False)
    if sp == "Ccoal":
        return table_Cp("Cgr", T)
    return Cp_metal(sp, T, False)


# 298 K reference enthalpies for the Hess breakdown of the energy balance
H_REF = {sp: H_metal(sp, T_REF, False) for sp in METAL}
H_REF.update({sp: DHF[sp] for sp in SLAG})
H_REF["S_slag"] = H_metal("S", T_REF, False)
H_REF["Ccoal"] = 0.0


def zone_H(n: dict, keys, T: float, hf) -> float:
    s = 0.0
    for sp in keys:
        v = n[sp]
        if v > 0.0:
            s += v * hf(sp, T)
    return s


def zone_Cp(n: dict, keys, T: float, cf) -> float:
    s = 0.0
    for sp in keys:
        v = n[sp]
        if v > 0.0:
            s += v * cf(sp, T)
    return s


def solve_T(n: dict, keys, E: float, T0: float, hf, cf) -> float:
    T = T0
    for _ in range(60):
        H = 0.0
        C = 0.0
        for sp in keys:
            v = n[sp]
            if v > 0.0:
                H += v * hf(sp, T)
                C += v * cf(sp, T)
        if C <= 0.0:
            return T0
        dT = (E - H) / C
        if dT > 150.0:
            dT = 150.0
        elif dT < -150.0:
            dT = -150.0
        T += dT
        if T < 250.0:
            T = 250.0
        if -1e-7 < dT < 1e-7:
            break
    return T


def mass(n: dict, keys) -> float:
    s = 0.0
    for sp in keys:
        s += n[sp] * (M["S"] if sp == "S_slag" else M[sp])
    return s


LEDGER = ("el_in", "el_loss", "cool_arc", "cool_wall", "E_in", "ref_in", "E_out", "ref_out",
          "steel_abs", "steel_ref", "slag_abs", "slag_ref", "gas_abs", "gas_ref", "dust_abs",
          "dust_ref", "offgas_extra", "q_C", "q_Fe", "q_red", "q_ox", "q_burner")
LOG = ("t_min", "phase", "P_MW", "cap_MW", "price", "T_C", "Ts_C", "solid_t", "metal_t",
       "slag_t", "C_pct", "FeO_pct", "foam", "eta_arc", "O2", "Cinj", "NG", "DRI_kg_min",
       "kWh_t", "cost", "CO2_kg", "outage")
PHASE_CODE = {"charge": 0, "bore": 1, "melt": 2, "feed": 3, "refine": 4, "tap": 5,
              "turnaround": 6, "done": 7}


class HeatSim:
    def __init__(self, furnace: Furnace, practice: Practice, env: Environment,
                 econ: Economics, lib: dict | None = None, plan=None, dt: float = 5.0,
                 log_dt: float = 10.0, max_min: float = 300.0):
        self.f, self.p, self.env, self.eco = furnace, practice, env, econ
        self.lib = lib or default_library()
        self.plan = plan or make_plan(furnace, practice, self.lib)
        self.dt = dt
        self.log_every = max(1, int(round(log_dt / dt)))
        self.max_s = max_min * 60.0
        self.T_og = furnace.T_offgas_C + 273.15
        self.T_tap = practice.T_tap_C + 273.15
        self.t = 0.0
        self.nstep = 0
        self.nl = {sp: 0.0 for sp in LIQ}
        self.ns = {sp: 0.0 for sp in SOL}
        self.Es = 0.0
        self.Ts = T_REF
        self.L = {k: 0.0 for k in LEDGER}
        self.cost = {"metallics": 0.0, "fluxes": 0.0, "carbon": 0.0, "electricity": 0.0,
                     "oxygen": 0.0, "gas": 0.0, "electrodes": 0.0}
        self.cum = {"MWh": 0.0, "O2_lance": 0.0, "O2_burner": 0.0, "NG": 0.0, "Cinj": 0.0,
                    "electrode": 0.0, "dust": 0.0, "slag_out": 0.0, "CO_mol": 0.0,
                    "CO2_mol": 0.0, "dri_fed": 0.0, "lime": 0.0, "dolo": 0.0, "coal": 0.0,
                    "outage_s": 0.0, "power_on_s": 0.0}
        self.charged = {}  # material key -> kg
        self.mol_in = {}   # species -> mol entering (materials, gases, electrodes)
        self.mol_out = {}  # species -> mol leaving (steel, slag, dust, off-gas)
        # hot heel + carry-over slag
        heel_kg = furnace.heel_t * 1000.0
        for sp, pct in self.plan.heel_pct.items():
            self.nl[sp] += heel_kg * pct / 100.0 / M[sp]
        slag0 = K["slag_heel"] * furnace.tap_t * 1000.0
        for sp, w in (("FeO", 0.30), ("CaO", 0.35), ("SiO2", 0.15), ("MgO", 0.10),
                      ("Al2O3", 0.06), ("MnO", 0.04)):
            self.nl[sp] += slag0 * w / M[sp]
        self.Tl = self.T_tap - 40.0
        self.El = zone_H(self.nl, LIQ, self.Tl, h_l)
        self.E0 = self.El
        self.ref0 = self._ref_storage()
        # control state
        self.buckets = list(self.plan.buckets)
        self.k = 0
        self.bucket_mass = 0.0
        self.dri_left = self.plan.dri_kg
        self.coal_pool = 0.0  # mol C burning off in the freeboard
        self.foam = 0.0
        self.eta_arc = 0.0
        self.burner_left = 0.0
        self.phase = "charge" if self.buckets else "bore"
        self.timer = practice.t_charge_min * 60.0 if self.buckets else 60.0
        self.feeding = False
        self.flags = []
        self.tap = None
        self.log = {k: [] for k in LOG}
        self.met_charge_kg = sum(self.plan.charge.values())
        self.last = {}
        self.mol0 = self.storage_mol()

    # ------------------------------------------------------------------ helpers
    def _price(self, key: str) -> float:
        return self.eco.price_override.get(key, self.lib[key].price)

    def _ref_storage(self) -> float:
        return (sum(self.nl[sp] * H_REF[sp] for sp in LIQ)
                + sum(self.ns[sp] * H_REF[sp] for sp in SOL))

    def storage_mol(self) -> dict:
        """Moles held in the furnace (bath, slag, solids, coal burning off)."""
        out = {}
        for sp in LIQ:
            out[sp] = out.get(sp, 0.0) + self.nl[sp]
        for sp in SOL:
            out[sp] = out.get(sp, 0.0) + self.ns[sp]
        out["Ccoal"] = out.get("Ccoal", 0.0) + self.coal_pool
        return out

    def _flag(self, name: str):
        if name not in self.flags:
            self.flags.append(name)

    def _book_material(self, key: str, kg: float):
        self.charged[key] = self.charged.get(key, 0.0) + kg
        kind = self.lib[key].kind
        c = kg / 1000.0 * self._price(key)
        if kind in ("lime", "dolo"):
            self.cost["fluxes"] += c
            self.cum[kind] += kg
        elif kind in ("coal", "injc"):
            self.cost["carbon"] += c
        else:
            self.cost["metallics"] += c

    def _count(self, book: dict, sp: str, n: float):
        book[sp] = book.get(sp, 0.0) + n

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

    def bath_pct(self, sp: str) -> float:
        mm = mass(self.nl, METAL)
        return 100.0 * self.nl[sp] * M[sp] / mm if mm > 0 else 0.0

    def slag_pct(self, sp: str) -> float:
        ms = mass(self.nl, SLAG + ("S_slag",))
        return 100.0 * self.nl[sp] * M[sp] / ms if ms > 0 else 0.0

    def _liquidus(self) -> float:
        return liquidus_K(self.bath_pct("C"), self.bath_pct("Si"), self.bath_pct("Mn"))

    def _solid_Tm(self) -> float:
        mm = mass(self.ns, METAL)
        if mm <= 0:
            return 1809.0
        c = 100.0 * self.ns["C"] * M["C"] / mm
        si = 100.0 * self.ns["Si"] * M["Si"] / mm
        mn = 100.0 * self.ns["Mn"] * M["Mn"] / mm
        return clamp(liquidus_K(c, si, mn), 1420.0, 1809.0)

    # ------------------------------------------------------------------ events
    def _charge_bucket(self):
        b = self.buckets[self.k]
        self.k += 1
        met = 0.0
        for key, kg in b.items():
            if kg <= 0:
                continue
            mat = self.lib[key]
            self._book_material(key, kg)
            if mat.kind in ("lime", "dolo"):
                for sp, w in mat.comp.items():
                    self._add_sol(sp, kg * w / M[sp], T_REF)
                continue
            if mat.kind == "coal":
                self.cum["coal"] += kg
                for sp, w in mat.comp.items():
                    n = kg * w / M[sp]
                    if sp == "Ccoal":
                        nd = n * self.p.coal_dissolve
                        self._add_sol("Ccoal", nd, T_REF)
                        self.coal_pool += n - nd  # graphite at 298 K: H = ref = 0
                        self._count(self.mol_in, "Ccoal", n - nd)
                    else:
                        self._add_sol(sp, n, T_REF)
                continue
            met += kg
            for sp, w in mat.comp.items():
                self._add_sol(sp, kg * w / M[sp], T_REF)
        self.bucket_mass = met
        self.Ts = solve_T(self.ns, SOL, self.Es, min(self.Ts, 1800.0), h_s, cp_s)
        self.burner_left = self.p.burner_min * 60.0

    def _remove_liq(self, sp: str, n: float, kind: str):
        self._count(self.mol_out, sp, n)
        e = n * h_l(sp, self.Tl)
        self.nl[sp] -= n
        self.El -= e
        self.L["E_out"] += e
        self.L["ref_out"] += n * H_REF[sp]
        self.L[kind + "_abs"] += e
        self.L[kind + "_ref"] += n * H_REF[sp]

    def _do_tap(self):
        mm = mass(self.nl, METAL)
        heel = self.f.heel_t * 1000.0
        tap = max(0.0, mm - heel)
        ms = mass(self.nl, SLAG + ("S_slag",))
        chem = {sp: self.bath_pct(sp) for sp in METAL}
        slag = {sp: self.slag_pct(sp) for sp in SLAG}
        self.tap = {"t_min": self.t / 60.0, "T_C": self.Tl - 273.15, "kg": tap, "chem": chem,
                    "slag_pct": slag, "slag_kg_in_furnace": ms}
        frac = tap / mm if mm > 0 else 0.0
        for sp in METAL:
            n = self.nl[sp] * frac
            if n > 0:
                self._remove_liq(sp, n, "steel")
        for sp in SLAG + ("S_slag",):
            n = self.nl[sp]
            if n > 0:
                self._remove_liq(sp, n, "slag")
        self.cum["slag_out"] += ms
        if tap < 0.5 * self.f.tap_t * 1000.0:
            self._flag("short_tap")

    def _phase_logic(self):
        p = self.p
        ph = self.phase
        if ph in ("charge", "bore", "melt", "refine") and self.t >= self.max_s:
            self._flag("timeout")
            self._do_tap()
            self.phase, self.timer = "tap", p.t_tap_min * 60.0
            return
        if ph == "charge":
            if self.timer <= 0:
                self._charge_bucket()
                self.phase, self.timer = "bore", p.t_bore_min * 60.0
        elif ph == "bore":
            if self.timer <= 0:
                self.phase = "melt"
        elif ph == "melt":
            ms = mass(self.ns, SOL)
            if self.k < len(self.buckets):
                if ms <= p.next_bucket_frac * self.bucket_mass:
                    self.phase, self.timer = "charge", p.t_charge_min * 60.0
            elif ms <= 0.0 and self.dri_left <= 1e-9:
                self.phase = "refine"
        elif ph == "refine":
            if self.Tl >= self.T_tap and self.bath_pct("C") <= p.C_aim_pct + K["C_tol"]:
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
        """Q_heat warms the whole pile; Q_direct melts scrap where it is applied
        (arc bore-in, submerged pieces). Both in kJ."""
        ns = self.ns
        ms = mass(ns, SOL)
        if ms <= 0.0:
            self.El += Q_heat + Q_direct + self.Es  # stray energy with no solids goes to the bath
            self.Es = 0.0
            return
        if ms < K["small_solid"] and mass(self.nl, METAL) > 1000.0:
            self._melt_fraction(1.0, self.Es + Q_heat + Q_direct)  # remnants dissolve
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
            need -= E0  # heat to take the whole pile, as it is now, to liquid at Tm
            self.Es += Q_direct
            if Q_direct >= need:
                self._melt_fraction(1.0, self.Es)
            else:
                phi = Q_direct / need
                self._melt_fraction(phi, phi * E0 + Q_direct)
        elif Q_direct > 0.0:
            self.El += Q_direct

    def _pile_melt(self):
        """Heat the pile; whatever passes its melting point melts in bulk."""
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

    def _partition(self, dt: float):
        nl = self.nl
        ms = mass(nl, SLAG + ("S_slag",))
        mm = mass(nl, METAL)
        if ms < 100.0 or mm < 1000.0:
            return
        feo = 100.0 * nl["FeO"] * M["FeO"] / ms
        r = 1.0 - math.exp(-dt / K["tau_eq"])
        q = 0.0
        # Mn + FeO -> MnO + Fe
        R = K["k_Mn"] * feo * (ms / mm) * (M["Mn"] / M["MnO"])
        eq = (nl["Mn"] + nl["MnO"]) / (1.0 + R)
        d = (nl["Mn"] - eq) * r
        d = min(d, nl["FeO"]) if d > 0 else max(d, -min(nl["MnO"], nl["Fe"]))
        nl["Mn"] -= d; nl["MnO"] += d; nl["FeO"] -= d; nl["Fe"] += d
        q += d * (H_REF["Mn"] + DHF["FeO"] - DHF["MnO"] - H_REF["Fe"])
        # 2 Cr + 3 FeO -> Cr2O3 + 3 Fe
        R = K["k_Cr"] * feo * (ms / mm) * (M["Cr"] / M["Cr2O3"])
        eq = (nl["Cr"] + 2.0 * nl["Cr2O3"]) / (1.0 + 2.0 * R)
        x = 0.5 * (nl["Cr"] - eq) * r
        x = min(x, nl["FeO"] / 3.0) if x > 0 else max(x, -min(nl["Cr2O3"], nl["Fe"] / 3.0))
        nl["Cr"] -= 2 * x; nl["Cr2O3"] += x; nl["FeO"] -= 3 * x; nl["Fe"] += 3 * x
        q += x * (2 * H_REF["Cr"] + 3 * DHF["FeO"] - DHF["Cr2O3"] - 3 * H_REF["Fe"])
        # 2 P + 5 FeO -> P2O5 + 5 Fe, Healy's partition
        cao = 100.0 * nl["CaO"] * M["CaO"] / ms
        fet = max(feo * M["Fe"] / M["FeO"], 0.5)
        LP = K["P_approach"] * 10.0 ** (22350.0 / self.Tl + 0.08 * cao
                                        + 2.5 * math.log10(fet) - 16.0)
        eq = (nl["P"] + 2.0 * nl["P2O5"]) / (1.0 + LP * ms / mm)
        x = 0.5 * (nl["P"] - eq) * r
        x = min(x, nl["FeO"] / 5.0) if x > 0 else max(x, -min(nl["P2O5"], nl["Fe"] / 5.0))
        nl["P"] -= 2 * x; nl["P2O5"] += x; nl["FeO"] -= 5 * x; nl["Fe"] += 5 * x
        q += x * (2 * H_REF["P"] + 5 * DHF["FeO"] - DHF["P2O5"] - 5 * H_REF["Fe"])
        # S
        eq = (nl["S"] + nl["S_slag"]) / (1.0 + K["L_S"] * ms / mm)
        d = (nl["S"] - eq) * r
        nl["S"] -= d; nl["S_slag"] += d
        self.L["q_ox"] += q

    def _overflow(self):
        ms = mass(self.nl, SLAG + ("S_slag",))
        cap = self.f.slag_max_frac * self.f.tap_t * 1000.0  # slag volume the shell holds
        if ms > cap and ms > 0:
            frac = (ms - cap) / ms
            for sp in SLAG + ("S_slag",):
                n = self.nl[sp] * frac
                if n > 0:
                    self._remove_liq(sp, n, "slag")
            self.cum["slag_out"] += ms - cap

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

    # ------------------------------------------------------------------ step
    def step(self):
        f, p, dt, L = self.f, self.p, self.dt, self.L
        t = self.t
        cap = self.env.cap_at(t)
        price = self.env.price_at(t)
        Tog = self.T_og
        self._phase_logic()
        ph = self.phase
        nl = self.nl

        m_met = mass(nl, METAL)
        m_slag = mass(nl, SLAG + ("S_slag",))
        m_sol = mass(self.ns, SOL)
        liquid = m_met > 500.0
        xs = m_sol / (m_sol + m_met) if (m_sol + m_met) > 0 else 0.0
        shield = clamp(1.5 * xs, 0.0, 1.0)
        c_pct = 100.0 * nl["C"] * M["C"] / m_met if liquid else 0.0
        feo_pct = 100.0 * nl["FeO"] * M["FeO"] / m_slag if m_slag > 1.0 else 0.0
        T_liq = self._liquidus() if liquid else 1809.0

        # power request
        if ph in ("charge", "tap", "turnaround", "done"):
            req = 0.0
        elif ph == "bore":
            req = 0.7
        elif ph == "melt":
            req = 1.0
        else:  # refine: temperature controller (O2 keeps decarburising with arcs off)
            # leave room for the heat the remaining decarburisation will still release
            excess_C = max(0.0, c_pct - (p.C_aim_pct + K["C_tol"]))
            d = self.T_tap - min(40.0, 250.0 * excess_C) - self.Tl
            req = 1.0 if d > 30.0 else (0.3 + 0.7 * d / 30.0 if d > 0 else 0.0)
        P = min(req * f.P_max_MW, cap)
        if P < f.P_min_MW:
            P = 0.0
        on = P > 0.0
        outage = req > 0.0 and cap < f.P_min_MW
        if outage:
            self.cum["outage_s"] += dt

        # controls (oxygen and carbon run whenever the grid is available, arcs or not)
        avail = cap >= f.P_min_MW
        O2 = 0.0
        if avail and liquid and ph in ("bore", "melt", "refine"):
            # oxygen practice is sized for the power the grid allows (quota-aware)
            feo_f = (clamp((K["FeO_max"] - feo_pct) / 10.0, 0.3, 1.0)
                     * clamp(min(cap, f.P_max_MW) / f.P_max_MW, 0.5, 1.0))
            if ph == "refine":
                O2 = p.O2_Nm3_min * feo_f if c_pct > p.C_aim_pct else 0.0
            else:
                base = K["O2_bore"] if ph == "bore" else (K["O2_early"] if xs > 0.6 else 1.0)
                O2 = p.O2_Nm3_min * base * feo_f
        Cinj = 0.0
        if (avail and liquid and ph in ("melt", "refine") and xs < K["Cinj_xs"] and feo_pct > 18.0
                and self.cum["Cinj"] < p.C_inj_max_kg_t * f.tap_t):
            Cinj = p.C_inj_kg_min * clamp(1.0 + (feo_pct - K["FeO_set"]) / 8.0, 0.25, 2.0)
        NG = p.NG_Nm3_min if (on and self.burner_left > 0 and m_sol > 0.3 * self.bucket_mass
                              and m_sol > 0) else 0.0
        feed = 0.0
        if (on and ph == "melt" and self.dri_left > 0 and self.k >= len(self.buckets)
                and (not self.buckets or m_sol <= 0.5 * self.bucket_mass)
                and self.Tl >= T_liq + 15.0):
            g = clamp(1.0 + (self.Tl - (p.dri_feed_T_set_C + 273.15)) / 40.0, 0.2, 1.5)
            feed = min(self.dri_left, p.dri_feed_kg_min_MW / 60.0 * P * g * dt)
        self.feeding = feed > 0
        air = f.air_on_Nm3_min if on else f.air_off_Nm3_min

        # electrical energy
        E_el = P * dt * 1000.0
        Q_arc = f.eta_el * E_el
        eta_arc = shield * f.eta_arc_cov + (1.0 - shield) * (
            f.eta_arc_open + (f.eta_arc_foam - f.eta_arc_open) * self.foam)
        self.eta_arc = eta_arc
        Q_arc_c = eta_arc * Q_arc
        L["el_in"] += E_el
        L["el_loss"] += E_el - Q_arc
        L["cool_arc"] += Q_arc - Q_arc_c
        if not liquid:
            Qs, Ql = Q_arc_c, 0.0
        else:
            fs = clamp(1.1 * xs, 0.0, 0.85) if m_sol > 0 else 0.0
            Qs, Ql = fs * Q_arc_c, (1.0 - fs) * Q_arc_c
        Qd = K["beta_arc"] * Qs  # direct melting at the arcs
        Qs -= Qd

        # bath chemistry
        CO_b = 0.0
        fbC = 0.0
        O2_pool = 0.0
        if liquid:
            nO2 = O2 * dt / 60.0 * MOL_PER_NM3
            nO = 2.0 * f.eta_O2 * nO2
            O2_pool += (1.0 - f.eta_O2) * nO2
            d = min(nl["Si"], nO / 2.0)
            nl["Si"] -= d; nl["SiO2"] += d; nO -= 2.0 * d
            L["q_ox"] += d * (H_REF["Si"] - DHF["SiO2"])
            eff = K["eta_dc"] * clamp((c_pct - K["C_eq"]) / (K["C_crit"] - K["C_eq"]), 0.0, 1.0)
            d = min(nl["C"], eff * nO)
            nl["C"] -= d; CO_b += d; nO -= d
            L["q_C"] += d * (H_REF["C"] - DHF["CO"])
            d = min(0.5 * nl["Fe"], nO)
            nl["Fe"] -= d; nl["FeO"] += d; nO -= d
            L["q_Fe"] += d * (H_REF["Fe"] - DHF["FeO"])
            O2_pool += nO / 2.0
            if Cinj > 0:
                kg = Cinj * dt / 60.0
                mat = self.lib["injc"]
                self._book_material("injc", kg)
                self.cum["Cinj"] += kg
                nC = kg * mat.comp["Ccoal"] / M["C"]
                self._count(self.mol_in, "Ccoal", nC)
                for sp, w in mat.comp.items():
                    if sp != "Ccoal":
                        self._add_liq(sp, kg * w / M[sp], T_REF)
                red = min(K["inj_red"] * nC, nl["FeO"])
                dis = K["inj_dis"] * nC
                nl["FeO"] -= red; nl["Fe"] += red; CO_b += red
                L["q_red"] += red * (DHF["FeO"] + H_REF["Ccoal"] - H_REF["Fe"] - DHF["CO"])
                nl["C"] += dis
                L["q_C"] += dis * (H_REF["Ccoal"] - H_REF["C"])
                fbC += nC - red - dis
            if feed > 0:
                key = self.plan.dri_key
                mat = self.lib[key]
                self._book_material(key, feed)
                self.cum["dri_fed"] += feed
                Tdri = p.dri_T_C + 273.15
                nin = {}
                for sp, w in mat.comp.items():
                    nin[sp] = feed * w / M[sp]
                    self._add_liq(sp, nin[sp], Tdri)
                red = min(K["insitu"] * nin.get("FeO", 0.0), nin.get("C", 0.0))
                nl["FeO"] -= red; nl["C"] -= red; nl["Fe"] += red; CO_b += red
                L["q_red"] += red * (DHF["FeO"] + H_REF["C"] - H_REF["Fe"] - DHF["CO"])
                frac = feed / self.plan.dri_kg
                for key2, tot in (("lime", self.plan.dri_lime_kg), ("dolo", self.plan.dri_dolo_kg)):
                    kg = tot * frac
                    if kg > 0:
                        self._book_material(key2, kg)
                        for sp, w in self.lib[key2].comp.items():
                            self._add_liq(sp, kg * w / M[sp], T_REF)
                self.dri_left -= feed
                if self.dri_left < 1e-6:
                    self.dri_left = 0.0
            if on:
                nd = min(f.dust_frac * self.met_charge_kg * dt / K["dust_s"] / M["Fe"],
                         0.001 * nl["Fe"])
                self.cum["dust"] += nd * M["Fe"]
                self._remove_liq("Fe", nd, "dust")
            eCO = CO_b * H_gas("CO", Tog)
            self.El -= eCO
        else:
            eCO = 0.0

        # electrodes and charge-coal burn-off feed the freeboard
        if on:
            ekg = f.electrode_kg_MWh * P * dt / 3600.0
            self.cum["electrode"] += ekg
            self.cost["electrodes"] += ekg / 1000.0 * self.eco.electrode_per_t
            fbC += ekg / M["C"]
            self._count(self.mol_in, "Ccoal", ekg / M["C"])
        if self.coal_pool > 0:
            b = self.coal_pool * (1.0 - math.exp(-dt / K["tau_coal"]))
            self.coal_pool -= b
            fbC += b

        # freeboard
        nair = air * dt / 60.0 * MOL_PER_NM3
        nN2 = 0.79 * nair
        O2_pool += 0.21 * nair
        nCH4 = NG * dt / 60.0 * MOL_PER_NM3
        H_in = eCO + nCH4 * DHF["CH4"]
        L["E_in"] += nCH4 * DHF["CH4"]
        L["ref_in"] += nCH4 * DHF["CH4"]
        O2_pool = max(0.0, O2_pool - 0.5 * fbC)
        CO_tot = CO_b + fbC
        L["q_C"] += fbC * (H_REF["Ccoal"] - DHF["CO"])
        npc = min(f.r_pc * CO_tot, 2.0 * O2_pool)
        O2_pool -= 0.5 * npc
        L["q_C"] += npc * (DHF["CO"] - DHF["CO2"])
        L["q_burner"] += nCH4 * LHV_CH4
        nCO = CO_tot - npc
        nCO2 = npc + nCH4
        nH2O = 2.0 * nCH4
        H_out = (nCO * H_gas("CO", Tog) + nCO2 * H_gas("CO2", Tog) + nH2O * H_gas("H2O", Tog)
                 + nN2 * H_gas("N2", Tog) + O2_pool * H_gas("O2", Tog))
        ref_out = nCO * DHF["CO"] + nCO2 * DHF["CO2"] + nH2O * DHF["H2O"]
        Qav = H_in - H_out
        Qb = 0.0
        if nCH4 > 0:
            eta_b = 0.05 + 0.75 * clamp((1300.0 - self.Ts) / 700.0, 0.0, 1.0)
            Qb = min(eta_b * LHV_CH4 * nCH4, max(Qav, 0.0))
        Qrem = Qav - Qb
        eta_fb = f.eta_fb_flat + (f.eta_fb_melt - f.eta_fb_flat) * shield
        Qc = eta_fb * Qrem if Qrem > 0 else Qrem
        Qun = Qav - Qb - Qc
        L["E_out"] += H_out + Qun
        L["gas_abs"] += H_out + Qun
        L["ref_out"] += ref_out
        L["gas_ref"] += ref_out
        L["offgas_extra"] += Qun
        self.cum["CO_mol"] += nCO
        self.cum["CO2_mol"] += nCO2
        self._count(self.mol_in, "CH4", nCH4)
        self._count(self.mol_out, "CO", nCO)
        self._count(self.mol_out, "CO2", nCO2)
        if m_sol > 0:
            Qs += Qb
            if Qc > 0:
                sfb = clamp(1.2 * xs, 0.0, 0.9)
                Qs += sfb * Qc
                Ql += (1.0 - sfb) * Qc
            elif liquid:
                Ql += Qc
            else:
                Qs += Qc
        else:
            Ql += Qb + Qc

        # wall / roof losses
        Pw = f.P_roof_open_MW if ph == "charge" else (f.P_wall_on_MW if on else f.P_wall_off_MW)
        Qw = Pw * dt * 1000.0
        L["cool_wall"] += Qw
        if liquid:
            Ql -= Qw
        else:
            Qs -= Qw

        # liquid zone temperature, then bath -> scrap heat transfer
        self.El += Ql
        if liquid:
            self.Tl = solve_T(nl, LIQ, self.El, self.Tl, h_l, cp_l)
        m_sol = mass(self.ns, SOL)
        if liquid and m_sol > 1.0:
            exc = self.Tl - (self._liquidus() + K["dT_sh"])
            if exc > 0:
                Cl = zone_Cp(nl, LIQ, self.Tl, cp_l)
                contact = min(1.0, m_sol / (0.002 * m_met))
                Qls = Cl / K["tau_ls"] * exc * dt * contact
                self.El -= Qls
                Qd += Qls
        self._solids_update(Qs, Qd)
        if liquid:
            self._partition(dt)
        self._overflow()
        if mass(nl, METAL) > 500.0:
            self.Tl = solve_T(nl, LIQ, self.El, self.Tl, h_l, cp_l)
            self._freeze_check()

        # foaming slag index
        m_met = mass(nl, METAL)
        m_slag = mass(nl, SLAG + ("S_slag",))
        feo_pct = 100.0 * nl["FeO"] * M["FeO"] / m_slag if m_slag > 1.0 else 0.0
        if m_met > 500.0:
            Gref = 0.35 * p.O2_Nm3_min * MOL_PER_NM3 / 60.0 * 2.0
            gF = clamp((feo_pct - 10.0) / 10.0, 0.0, 1.0) * clamp((50.0 - feo_pct) / 10.0, 0.0, 1.0)
            gS = clamp(m_slag / (0.03 * m_met), 0.0, 1.0)
            Fs = clamp((CO_b / dt) / Gref, 0.0, 1.0) * gF * gS if Gref > 0 else 0.0
        else:
            Fs = 0.0
        self.foam += (Fs - self.foam) * (1.0 - math.exp(-dt / K["tau_foam"]))

        # bookkeeping
        mwh = P * dt / 3600.0
        self.cum["MWh"] += mwh
        self.cost["electricity"] += mwh * price
        self.cum["O2_lance"] += O2 * dt / 60.0
        self.cum["O2_burner"] += 2.0 * NG * dt / 60.0
        self.cum["NG"] += NG * dt / 60.0
        self.cost["oxygen"] += (O2 + 2.0 * NG) * dt / 60.0 * self.eco.O2_per_Nm3
        self.cost["gas"] += NG * dt / 60.0 * self.eco.NG_per_Nm3
        if on:
            self.cum["power_on_s"] += dt
            if self.burner_left > 0:
                self.burner_left -= dt
        if ph in ("charge", "bore", "tap", "turnaround"):
            self.timer -= dt
        self.last = {"P": P, "cap": cap, "price": price, "O2": O2, "Cinj": Cinj, "NG": NG,
                     "feed_kg_min": feed / dt * 60.0, "outage": outage, "on": on,
                     "CO_rate": CO_b / dt}
        self.t += dt
        self.nstep += 1
        if self.nstep % self.log_every == 0 or self.phase == "done":
            self._log()

    def _log(self):
        lg, la = self.log, self.last
        mm = mass(self.nl, METAL)
        tap_t = self.f.tap_t
        ph = "feed" if (self.phase == "melt" and self.feeding) else self.phase
        vals = (self.t / 60.0, ph, la.get("P", 0.0), min(la.get("cap", 0.0), 1e4),
                la.get("price", 0.0), self.Tl - 273.15,
                self.Ts - 273.15 if mass(self.ns, SOL) > 0 else None,
                mass(self.ns, SOL) / 1000.0, mm / 1000.0,
                mass(self.nl, SLAG + ("S_slag",)) / 1000.0, self.bath_pct("C"),
                self.slag_pct("FeO"), self.foam, self.eta_arc, la.get("O2", 0.0),
                la.get("Cinj", 0.0), la.get("NG", 0.0), la.get("feed_kg_min", 0.0),
                self.cum["MWh"] * 1000.0 / tap_t, sum(self.cost.values()),
                (self.cum["CO_mol"] + self.cum["CO2_mol"]) * 0.04401, la.get("outage", False))
        for k, v in zip(LOG, vals):
            lg[k].append(v)

    def run(self):
        while self.phase != "done":
            self.step()
        return self.result()

    # ------------------------------------------------------------------ results
    def balance(self) -> dict:
        """Energy balance (MJ). Exact closure check plus a Hess breakdown."""
        L = self.L
        E_end = self.El + self.Es
        ref_end = self._ref_storage()
        closure = (L["el_in"] + L["E_in"] - L["E_out"] - L["cool_arc"] - L["cool_wall"]
                   - L["el_loss"] - (E_end - self.E0))
        chem = L["ref_in"] - L["ref_out"] - (ref_end - self.ref0)
        q_sum = L["q_C"] + L["q_Fe"] + L["q_red"] + L["q_ox"] + L["q_burner"]
        out = {
            "in": {"electrical": L["el_in"], "chem_carbon": L["q_C"], "chem_iron": L["q_Fe"],
                   "chem_Si_Mn_P_Cr": L["q_ox"], "burners": L["q_burner"],
                   "FeO_reduction": L["q_red"], "hot_charge": L["E_in"] - L["ref_in"]},
            "out": {"steel": L["steel_abs"] - L["steel_ref"], "slag": L["slag_abs"] - L["slag_ref"],
                    "offgas": L["gas_abs"] - L["gas_ref"], "dust": L["dust_abs"] - L["dust_ref"],
                    "cooling": L["cool_arc"] + L["cool_wall"], "electrical_losses": L["el_loss"],
                    "heel_change": (E_end - ref_end) - (self.E0 - self.ref0)},
            "closure_abs": closure, "hess_gap": chem - q_sum,
            "total_in": L["el_in"] + L["E_in"],
        }
        return {"in": {k: v / 1000.0 for k, v in out["in"].items()},
                "out": {k: v / 1000.0 for k, v in out["out"].items()},
                "closure_rel": closure / out["total_in"] if out["total_in"] else 0.0,
                "hess_gap_rel": (chem - q_sum) / max(1.0, abs(chem))}

    def result(self) -> dict:
        tap = self.tap or {"kg": 0.0, "T_C": self.Tl - 273.15, "chem": {}, "slag_pct": {},
                           "t_min": self.t / 60.0, "slag_kg_in_furnace": 0.0}
        tap_t = max(tap["kg"] / 1000.0, 1e-9)
        met_t = sum(v for k, v in self.charged.items() if self.lib[k].is_metallic) / 1000.0
        prec = sum(v / 1000.0 * self.lib[k].co2_precursor for k, v in self.charged.items())
        direct = (self.cum["CO_mol"] + self.cum["CO2_mol"]) * 0.04401 / 1000.0  # t
        indirect = self.cum["MWh"] * self.env.grid_ef
        grade = GRADES.get(self.p.grade, GRADES["rebar"])
        chem = tap["chem"]
        off = [el for el in ("Cu", "Sn", "Ni", "Cr", "Mo") if chem.get(el, 0.0) > grade[el]]
        slag = tap["slag_pct"]
        costs = dict(self.cost)
        costs["carbon_price"] = self.eco.co2_price * (direct + prec)
        total_cost = sum(costs.values())
        bal = self.balance()
        per_t = lambda mj: mj / 3.6 / tap_t  # MJ -> kWh/t
        return {
            "tap_t": tap_t,
            "yield_pct": 100.0 * tap_t / met_t if met_t else 0.0,
            "tap_to_tap_min": self.t / 60.0,
            "tap_time_min": tap["t_min"],
            "power_on_min": self.cum["power_on_s"] / 60.0,
            "outage_min": self.cum["outage_s"] / 60.0,
            "kWh_t": self.cum["MWh"] * 1000.0 / tap_t,
            "MWh": self.cum["MWh"],
            "T_tap_C": tap["T_C"],
            "chem_pct": chem,
            "slag_kg_t": self.cum["slag_out"] / tap_t,
            "slag_FeO_pct": slag.get("FeO", 0.0),
            "slag_B2": slag.get("CaO", 0.0) / slag["SiO2"] if slag.get("SiO2") else 0.0,
            "slag_MgO_pct": slag.get("MgO", 0.0),
            "O2_Nm3_t": (self.cum["O2_lance"] + self.cum["O2_burner"]) / tap_t,
            "O2_lance_Nm3_t": self.cum["O2_lance"] / tap_t,
            "Cinj_kg_t": self.cum["Cinj"] / tap_t,
            "coal_kg_t": self.cum["coal"] / tap_t,
            "NG_Nm3_t": self.cum["NG"] / tap_t,
            "lime_kg_t": self.cum["lime"] / tap_t,
            "dolo_kg_t": self.cum["dolo"] / tap_t,
            "electrode_kg_t": self.cum["electrode"] / tap_t,
            "productivity_t_h": tap_t / (self.t / 3600.0),
            "co2_t_t": {"direct": direct / tap_t, "precursors": prec / tap_t,
                        "cbam_boundary": (direct + prec) / tap_t, "electricity": indirect / tap_t},
            "cost_usd_t": {k: v / tap_t for k, v in costs.items()},
            "cost_total_usd_t": total_cost / tap_t,
            "margin_usd_t": self.eco.steel_price - total_cost / tap_t,
            "grade": self.p.grade, "off_spec": off,
            "energy_kWh_t": {"in": {k: per_t(v) for k, v in bal["in"].items()},
                             "out": {k: per_t(v) for k, v in bal["out"].items()}},
            "closure_rel": bal["closure_rel"], "hess_gap_rel": bal["hess_gap_rel"],
            "flags": list(self.flags),
            "charged_kg": dict(self.charged),
        }


def simulate(furnace: Furnace, practice: Practice, env: Environment, econ: Economics,
             lib: dict | None = None, **kw):
    sim = HeatSim(furnace, practice, env, econ, lib=lib, **kw)
    res = sim.run()
    return res, sim
