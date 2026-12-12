/* Coreless induction furnace heat simulator - JavaScript port of cif_sim (Python reference).
 * Same species order and arithmetic order; verified by twin/cif_parity_test.cjs.
 * Needs the EAF model (thermochemistry and zone helpers): window.EAF in the browser,
 * require("./eaf_model.js") in Node. Exposes window.CIF / module.exports.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./eaf_model.js"));
  else root.CIF = factory(root.EAF);
})(typeof self !== "undefined" ? self : this, function (EAF) {
  "use strict";
  const { M, DHF, T_REF, METAL, h_l, h_s, cp_l, cp_s, zoneH, zoneCp, solveT, mass, H_REF, LIQ, SOL,
    SLAG, H_gas, FEO_PER_FE, norm, mat, scrapMat, cloneMat, sampleMaterial, makeRng, Environment,
    TR_PRICE, clamp, percentile, defaultLibrary } = EAF;
  const SLAG_ALL = SLAG.concat(["S_slag"]);
  const SIGMA = 5.670374419e-11;

  // ------------------------------------------------------------------ materials
  const BULK = { shred: 1.40, hms1: 1.20, ps: 1.60, bush: 1.60, turn: 0.90, pig: 3.50, fpig: 3.50,
    returns: 2.00, dri: 1.70, carb: 0.70, fesi: 1.60, femn: 3.20 };
  const DH_ALLOY = { fesi: 1870.0, femn: -406.0 };

  function library() {
    const eaf = defaultLibrary();
    const sd = (cu, sn, ni, cr, mo, p, s) => ({ Cu: cu, Sn: sn, Ni: ni, Cr: cr, Mo: mo, P: p, S: s });
    const lib = [
      scrapMat("shred", "Shredded (E40)", 385.0, sd(0.04, 0.004, 0.02, 0.025, 0.005, 0.004, 0.005), 0.008,
        { metallic: 0.988, rust: 0.008, dirt: 0.004, C: 0.12, Si: 0.08, Mn: 0.40, P: 0.015, S: 0.020, Cu: 0.20, Sn: 0.015, Ni: 0.08, Cr: 0.09, Mo: 0.015 }),
      scrapMat("hms1", "HMS 1, cut", 378.0, sd(0.05, 0.005, 0.025, 0.03, 0.007, 0.005, 0.006), 0.012,
        { metallic: 0.977, rust: 0.015, dirt: 0.008, C: 0.18, Si: 0.15, Mn: 0.55, P: 0.020, S: 0.025, Cu: 0.20, Sn: 0.016, Ni: 0.09, Cr: 0.10, Mo: 0.020 }),
      scrapMat("ps", "Plate & structural, cut", 392.0, sd(0.04, 0.003, 0.02, 0.02, 0.006, 0.004, 0.004), 0.010,
        { metallic: 0.982, rust: 0.012, dirt: 0.006, C: 0.18, Si: 0.20, Mn: 0.80, P: 0.018, S: 0.020, Cu: 0.18, Sn: 0.010, Ni: 0.08, Cr: 0.08, Mo: 0.020 }),
      scrapMat("bush", "Busheling / punchings", 415.0, sd(0.01, 0.0015, 0.01, 0.01, 0.003, 0.002, 0.002), 0.006,
        { metallic: 0.992, rust: 0.005, dirt: 0.003, C: 0.06, Si: 0.02, Mn: 0.25, P: 0.012, S: 0.012, Cu: 0.04, Sn: 0.004, Ni: 0.03, Cr: 0.04, Mo: 0.008 }),
      scrapMat("turn", "Turnings (E5M)", 300.0, sd(0.07, 0.007, 0.06, 0.08, 0.015, 0.005, 0.008), 0.020,
        { metallic: 0.964, rust: 0.030, dirt: 0.006, C: 0.35, Si: 0.20, Mn: 0.70, P: 0.025, S: 0.040, Cu: 0.30, Sn: 0.025, Ni: 0.20, Cr: 0.30, Mo: 0.050 }),
      scrapMat("returns", "Foundry returns (grey iron)", 350.0, sd(0.05, 0.004, 0.01, 0.03, 0.005, 0.008, 0.012), 0.006,
        { metallic: 0.985, rust: 0.003, dirt: 0.012, C: 3.30, Si: 2.00, Mn: 0.60, P: 0.05, S: 0.08, Cu: 0.30, Sn: 0.02, Ni: 0.03, Cr: 0.15, Mo: 0.02 }),
      cloneMat(eaf.pig),
      mat("fpig", "Foundry pig iron", "pig",
        norm({ C: 0.040, Si: 0.022, Mn: 0.006, P: 0.0007, S: 0.00025, Cu: 0.0001, Sn: 0.00001, Ni: 0.0002, Cr: 0.0003, Mo: 0.00005,
          Fe: 1 - 0.040 - 0.022 - 0.006 - 0.0007 - 0.00025 - 0.0001 - 0.00001 - 0.0002 - 0.0003 - 0.00005 }),
        450.0, 1.90, {}, 0.0),
      cloneMat(eaf.dri),
      mat("carb", "Carburizer (graphite)", "carb", norm({ Ccoal: 0.985, S: 0.0005, SiO2: 0.008, Al2O3: 0.004, CaO: 0.002, MgO: 0.0005 }), 700.0),
      mat("fesi", "FeSi 75", "alloy", norm({ Si: 0.75, Fe: 0.235, C: 0.002, Al2O3: 0.013 }), 1500.0),
      mat("femn", "FeMn HC", "alloy", norm({ Mn: 0.75, C: 0.07, Fe: 0.17, Si: 0.01 }), 1100.0, 1.40),
    ];
    const out = {};
    for (const m of lib) out[m.key] = m;
    out.pig.name = "Pig iron (basic)";
    return out;
  }

  const GRADES = {
    rebar: { name: "Rebar billet", family: "steel", aim: { C: 0.22, Si: 0.20, Mn: 0.80 }, tol: { C: 0.04, Si: 0.06, Mn: 0.10 },
      max: { P: 0.050, S: 0.050, Cu: 0.40, Sn: 0.040, Ni: 0.30, Cr: 0.30, Mo: 0.10 } },
    wire: { name: "Low-carbon wire rod", family: "steel", aim: { C: 0.10, Si: 0.15, Mn: 0.50 }, tol: { C: 0.03, Si: 0.05, Mn: 0.08 },
      max: { P: 0.025, S: 0.025, Cu: 0.20, Sn: 0.020, Ni: 0.15, Cr: 0.15, Mo: 0.05 } },
    grey: { name: "Grey iron (EN-GJL-250 type)", family: "iron", aim: { C: 3.30, Si: 2.00, Mn: 0.60 }, tol: { C: 0.06, Si: 0.10, Mn: 0.10 },
      max: { P: 0.10, S: 0.12, Cr: 0.30, Sn: 0.10, Cu: 1.00, Ni: 1.00, Mo: 0.20 } },
    ductile: { name: "Ductile base iron (EN-GJS-400 type)", family: "iron", aim: { C: 3.60, Si: 1.60, Mn: 0.25 }, tol: { C: 0.06, Si: 0.10, Mn: 0.08 },
      max: { P: 0.05, S: 0.020, Cr: 0.08, Sn: 0.02, Cu: 0.80, Ni: 0.50, Mo: 0.05 } },
  };

  function liquidus_K(C, Si, Mn, P) {
    Si = Si || 0.0; Mn = Mn || 0.0; P = P || 0.0;
    const steel = 1809.0 - 88.0 * C - 8.0 * Si - 5.0 * Mn;
    if (C <= 1.0) return steel;
    const ce = Math.min(C + 0.25 * Si + 0.5 * P, 4.3);
    const iron = 1569.0 - 97.3 * ce + 273.15;
    if (C >= 2.0) return iron;
    const w = C - 1.0;
    return (1.0 - w) * steel + w * iron;
  }
  function expectedYield(m) {
    const c = m.comp;
    const g = (k) => c[k] || 0.0;
    if (m.kind === "scrap" || m.kind === "pig") {
      let met = 0.0;
      for (const k of METAL) met += g(k);
      return (met + 0.3 * g("FeO") / FEO_PER_FE) * 0.985;
    }
    if (m.kind === "dri" || m.kind === "hbi") {
      const fe_in_feo = c.FeO / FEO_PER_FE;
      const reducible = Math.min(fe_in_feo, c.C / M.C * M.Fe);
      return (c.Fe + 0.9 * reducible) * 0.98;
    }
    return 0.0;
  }
  function bulkDensity(mix) {
    let s = 0.0;
    for (const v of Object.values(mix)) if (v > 0) s += v;
    let inv = 0.0;
    for (const [k, v] of Object.entries(mix)) if (v > 0) inv += v / s / (BULK[k] === undefined ? 1.5 : BULK[k]);
    return inv > 0 ? 1.0 / inv : 1.5;
  }

  // ------------------------------------------------------------------ config
  function IFurnace(o) {
    return Object.assign({
      name: "30 t medium-frequency steel furnace", cap_t: 30.0, P_rated_MW: 18.0, f_rated_Hz: 250.0,
      eta_ps: 0.97, eta_coil: 0.815, HD: 1.30, rho_liq: 7.00, freeboard: 0.15, lining: "spinel",
      t0_m: 0.15, t_min_m: 0.06, k_lin: 2.5, rho_lin: 2.9, cp_lin: 1.10, R_ins: 0.035, node: 0.2,
      lining_price: 900.0, reline_cost: 2500.0, eps_bath: 0.22, lid_closed: 0.10, T_water_C: 35.0,
      wear_mm_h: 2.698, T_wear_ref_C: 1650.0, wear_theta_K: 72.0, feeder_t_min: 2.0, P_min_frac: 0.03,
      T_lin_hot_C: 1145.0, wear_default: 0.35,
    }, o || {});
  }
  function IPractice(o) {
    return Object.assign({
      mix: { shred: 0.50, hms1: 0.25, ps: 0.15, turn: 0.10 }, pack_factor: 1.0, heel_frac: 0.0,
      fill: 1.0, power_level: 1.0, lid_open_frac: 0.6, T_tap_C: 1650.0, T_hold_C: 1580.0,
      hold_min: 0.0, t_first_charge_min: 4.0, t_deslag_min: 3.0, t_sample_min: 4.0, t_trim_min: 2.0,
      t_tap_min: 4.0, t_turnaround_min: 6.0, grade: "rebar", carb_early_frac: 0.0, trim: true,
      rec_C: 0.90, rec_Si: 0.92, rec_Mn: 0.92, charge_T_C: 25.0,
    }, o || {});
  }
  function IEconomics(o) {
    return Object.assign({ product_price: 560.0, co2_price: 0.0, price_override: {} }, o || {});
  }
  const IR_FLAT = new Array(24).fill(20.0);
  function preset(name) {
    if (name === "steel") {
      return [IFurnace(), IPractice(), Environment({ price: IR_FLAT.slice(), grid_ef: 0.60 }), IEconomics({ product_price: 560.0 })];
    }
    if (name === "iron") {
      const f = IFurnace({ name: "8 t medium-frequency iron foundry furnace", cap_t: 8.0, P_rated_MW: 5.0,
        f_rated_Hz: 250.0, eta_coil: 0.775, rho_liq: 6.90, lining: "silica", t0_m: 0.10, t_min_m: 0.04,
        k_lin: 1.6, rho_lin: 2.1, cp_lin: 1.05, lining_price: 350.0, reline_cost: 900.0, wear_mm_h: 1.458,
        T_wear_ref_C: 1500.0, feeder_t_min: 0.8, T_lin_hot_C: 1044.0 });
      const p = IPractice({ mix: { bush: 0.30, returns: 0.50, fpig: 0.20 }, lid_open_frac: 0.3, T_tap_C: 1500.0,
        T_hold_C: 1450.0, t_first_charge_min: 3.0, t_deslag_min: 3.0, t_sample_min: 4.0, t_trim_min: 2.0,
        t_tap_min: 3.0, t_turnaround_min: 3.0, grade: "grey", carb_early_frac: 0.85, hold_min: 5.0 });
      return [f, p, Environment({ price: TR_PRICE.slice(), grid_ef: 0.42 }), IEconomics({ product_price: 700.0 })];
    }
    throw new Error("unknown preset " + name);
  }

  // ------------------------------------------------------------------ model constants
  const K = {
    tau_ls: 30.0, contact_min: 0.4, dT_sh: 20.0, tau_red: 600.0, FeO_eq: 2.0, k_ox: 0.08, eta_fume: 0.30, T_fume: 900.0,
    tau_burn: 240.0, rho_solid: 7.80, rho_slag: 2.80, meniscus: 1.10, T_curie: 1043.0, dT_curie: 25.0,
    kap0: 0.0, kap1: 0.50, mag_gain: 0.25, f_an: 0.35, f_am: 2.0, entrain: 0.15, tap_loss: 0.01,
    deslag_frac: 0.90, small_solid: 200.0, Kp: 0.008, portion: 0.10, sl_factor: 2.2, wet_solid: 0.3,
    eps_cavity: 0.6, T_amb: 308.15, c_min: 0.02,
  };
  const LINING_COMP = { spinel: { MgO: 0.28, Al2O3: 0.72 }, silica: { SiO2: 1.0 }, magnesia: { MgO: 0.97, Al2O3: 0.03 } };
  const LEDGER = ["el_in", "ps_loss", "coil_loss", "lin_loss", "rad_loss", "E_in", "ref_in", "E_out",
    "ref_out", "steel_abs", "steel_ref", "slag_abs", "slag_ref", "gas_abs", "gas_ref", "offgas_extra",
    "q_C", "q_Fe", "q_red", "q_ox", "q_alloy"];
  const LOG = ["t_min", "phase", "P_MW", "cap_MW", "price", "T_C", "Ts_C", "Tliq_C", "solid_t", "metal_t",
    "slag_t", "C_pct", "Si_pct", "Mn_pct", "f_Hz", "eta_coil", "coupling", "lid", "T_lin_C", "fill_pct",
    "charging", "kWh_t", "cost", "outage"];
  const PHASES = ["charge", "melt", "deslag", "sample", "trim", "hold", "superheat", "tap", "turnaround", "done"];

  function p4(x) { const x2 = x * x; return x2 * x2; }
  function geometry(f) {
    const V = f.cap_t / f.rho_liq;
    const D0 = Math.pow(4.0 * V / (Math.PI * f.HD), 1.0 / 3.0);
    const H = f.HD * D0;
    return { D0, H, Dc: D0 + 2.0 * f.t0_m, Hc: H * (1.0 + f.freeboard) };
  }
  function liningMass(f, g, t_w) {
    const D = g.Dc - 2.0 * t_w;
    const Dc2 = g.Dc * g.Dc;
    const wall = Math.PI / 4.0 * (Dc2 - D * D) * g.Hc;
    const bottom = Math.PI / 4.0 * Dc2 * 1.5 * f.t0_m;
    return (wall + bottom) * f.rho_lin * 1000.0;
  }
  function liningNew(f, T_C) {
    return { t_w: f.t0_m, t_sl: f.t0_m, T_lin_C: T_C === undefined || T_C === null ? f.T_water_C : T_C, heats: 0 };
  }
  function liningWorn(f, omega, T_C, heats) {
    const d = omega * (f.t0_m - f.t_min_m);
    return { t_w: f.t0_m - d / K.sl_factor, t_sl: f.t0_m - d,
      T_lin_C: T_C === undefined || T_C === null ? f.T_lin_hot_C : T_C, heats: heats || 0 };
  }
  function makePlan(f, p, lib) {
    let mix = {};
    for (const [k, v] of Object.entries(p.mix)) if (v > 0) mix[k] = v;
    let s = 0.0;
    for (const v of Object.values(mix)) s += v;
    const mix2 = {};
    for (const [k, v] of Object.entries(mix)) mix2[k] = v / s;
    mix = mix2;
    const heel = p.heel_frac * f.cap_t * 1000.0;
    const target = p.fill * f.cap_t * 1000.0;
    let y = 0.0;
    for (const [k, w] of Object.entries(mix)) y += w * expectedYield(lib[k]);
    const total = Math.max(0.0, target - heel) / y;
    const charge = {};
    for (const [k, w] of Object.entries(mix)) charge[k] = w * total;
    const el = {};
    for (const e of METAL) el[e] = 0.0;
    for (const [k, kg] of Object.entries(charge)) for (const e of METAL) el[e] += kg * (lib[k].comp[e] || 0.0);
    let m = 0.0;
    for (const e of METAL) m += el[e];
    const exp_pct = {};
    for (const e of METAL) exp_pct[e] = m > 0 ? 100.0 * el[e] / m : 0.0;
    const aim_C = GRADES[p.grade].aim.C;
    const need = Math.max(0.0, aim_C - exp_pct.C) / 100.0 * (target - heel);
    const carb = p.carb_early_frac * need / (p.rec_C * lib.carb.comp.Ccoal);
    return { charge, carb_early_kg: carb, heel_kg: heel, target_kg: target, rho_b: bulkDensity(mix) * p.pack_factor, exp_pct };
  }

  // ------------------------------------------------------------------ simulator
  class HeatSim {
    constructor(furnace, practice, env, econ, opts) {
      opts = opts || {};
      const f = furnace, p = practice;
      this.f = f; this.p = p; this.env = env; this.eco = econ;
      this.lib = opts.lib || library();
      this.plan = opts.plan || makePlan(f, p, this.lib);
      this.g = geometry(f);
      this.dt = opts.dt || 5.0;
      this.log_every = Math.max(1, Math.round((opts.log_dt || 10.0) / this.dt));
      this.max_s = (opts.max_min || 300.0) * 60.0;
      this.t = 0.0; this.nstep = 0;
      this.nl = {}; for (const sp of LIQ) this.nl[sp] = 0.0;
      this.ns = {}; for (const sp of SOL) this.ns[sp] = 0.0;
      this.El = 0.0; this.Es = 0.0; this.Tl = T_REF; this.Ts = T_REF;
      this.L = {}; for (const k of LEDGER) this.L[k] = 0.0;
      this.cost = { metallics: 0.0, carburizer: 0.0, alloys: 0.0, electricity: 0.0 };
      this.cum = { MWh: 0.0, CO2_mol: 0.0, slag_out: 0.0, metal_in_slag: 0.0, outage_s: 0.0, power_on_s: 0.0,
        carb: 0.0, fesi: 0.0, femn: 0.0, lining_kg: 0.0, lid_open_s: 0.0, O2_air: 0.0 };
      this.charged = {}; this.mol_in = {}; this.mol_out = {};
      this.events = [];
      const lin = opts.lining || liningWorn(f, f.wear_default);
      this.t_w = lin.t_w; this.t_sl = lin.t_sl; this.heats0 = lin.heats;
      this.t_sl0 = lin.t_sl;
      this.m_lin = liningMass(f, this.g, this.t_w);
      this.T_lin = lin.T_lin_C + 273.15;
      this.E_lin = this.m_lin * f.cp_lin * (this.T_lin - T_REF);
      this._geomUpdate();
      if (opts.heel) {
        for (const [sp, v] of Object.entries(opts.heel.nl)) this.nl[sp] = v;
        this.Tl = opts.heel.T_K;
      } else if (this.plan.heel_kg > 0) {
        const pct = Object.assign({}, this.plan.exp_pct);
        Object.assign(pct, GRADES[p.grade].aim);
        let s = 0.0;
        for (const [k, v] of Object.entries(pct)) if (k !== "Fe") s += v;
        pct.Fe = 100.0 - s;
        for (const sp of METAL) this.nl[sp] = this.plan.heel_kg * (pct[sp] || 0.0) / 100.0 / M[sp];
        this.Tl = p.T_hold_C + 273.15;
      }
      if (mass(this.nl, METAL) > 0) this.El = zoneH(this.nl, LIQ, this.Tl, h_l);
      this.pool = 0.0;
      this.E_lin0 = this.E_lin;
      this.E0 = this.El + this.Es + this.E_lin;
      this.ref0 = this._refStorage();
      this.mol0 = this.storageMol();
      this.remaining = Object.assign({}, this.plan.charge);
      this.feed_left = 0.0;
      this.phase = "charge";
      this.timer = p.t_first_charge_min * 60.0;
      this.first_done = false;
      this.hold_left = p.hold_min * 60.0;
      this.flags = []; this.tap = null; this.sample = null; this.trim_kg = {};
      this.n_charges = 0; this.t_last_charge = null; this.t_meltdown = null;
      this.log = {}; for (const k of LOG) this.log[k] = [];
      this.last = {};
      let mc = 0.0; for (const v of Object.values(this.plan.charge)) mc += v;
      this.met_charge_kg = mc;
    }

    // -------------------------------------------------------------- helpers
    _geomUpdate() {
      const f = this.f, g = this.g;
      const D = g.Dc - 2.0 * this.t_w;
      this.D = D;
      this.A = Math.PI * D * D / 4.0;
      this.V_cru = this.A * g.Hc;
      this.A_lin = Math.PI * D * g.H + this.A;
      const r = D / g.D0;
      this.r_rel = r * r;
      const kA = f.k_lin * this.A_lin;
      this.R_in = f.node * this.t_w / kA * 1000.0;
      this.R_out = ((1.0 - f.node) * this.t_w / kA + f.R_ins / this.A_lin) * 1000.0;
    }
    _price(key) { const o = this.eco.price_override; return o && o[key] !== undefined ? o[key] : this.lib[key].price; }
    _refStorage() {
      let s = 0.0;
      for (const sp of LIQ) s += this.nl[sp] * H_REF[sp];
      let s2 = 0.0;
      for (const sp of SOL) s2 += this.ns[sp] * H_REF[sp];
      return s + s2;
    }
    storageMol() {
      const out = {};
      for (const sp of LIQ) out[sp] = (out[sp] || 0.0) + this.nl[sp];
      for (const sp of SOL) out[sp] = (out[sp] || 0.0) + this.ns[sp];
      out.Ccoal = (out.Ccoal || 0.0) + this.pool;
      return out;
    }
    _flag(name) { if (!this.flags.includes(name)) { this.flags.push(name); this.events.push({ t: this.t, kind: "flag", name }); } }
    _count(book, sp, n) { book[sp] = (book[sp] || 0.0) + n; }
    _bookMaterial(key, kg) {
      this.charged[key] = (this.charged[key] || 0.0) + kg;
      const kind = this.lib[key].kind;
      const c = kg / 1000.0 * this._price(key);
      if (kind === "carb") { this.cost.carburizer += c; this.cum.carb += kg; }
      else if (kind === "alloy") { this.cost.alloys += c; this.cum[key] = (this.cum[key] || 0.0) + kg; }
      else this.cost.metallics += c;
    }
    _addLiq(sp, n, T) {
      this._count(this.mol_in, sp, n);
      const e = n * h_s(sp, T);
      this.nl[sp] += n; this.El += e;
      this.L.E_in += e; this.L.ref_in += n * H_REF[sp];
    }
    _addSol(sp, n, T) {
      this._count(this.mol_in, sp, n);
      const e = n * h_s(sp, T);
      this.ns[sp] += n; this.Es += e;
      this.L.E_in += e; this.L.ref_in += n * H_REF[sp];
    }
    _dissolveC(n, T) {
      this._count(this.mol_in, "Ccoal", n);
      const e = n * h_s("Ccoal", T);
      this.nl.C += n; this.El += e;
      this.L.E_in += e; this.L.ref_in += n * H_REF.Ccoal;
      this.L.q_C += n * (H_REF.Ccoal - H_REF.C);
    }
    _removeLiq(sp, n, kind) {
      this._count(this.mol_out, sp, n);
      const e = n * h_l(sp, this.Tl);
      this.nl[sp] -= n; this.El -= e;
      this.L.E_out += e; this.L.ref_out += n * H_REF[sp];
      this.L[kind + "_abs"] += e; this.L[kind + "_ref"] += n * H_REF[sp];
    }
    bathPct(sp) { const mm = mass(this.nl, METAL); return mm > 0 ? 100.0 * this.nl[sp] * M[sp] / mm : 0.0; }
    slagPct(sp) { const ms = mass(this.nl, SLAG_ALL); return ms > 0 ? 100.0 * this.nl[sp] * M[sp] / ms : 0.0; }
    _liquidus() { return liquidus_K(this.bathPct("C"), this.bathPct("Si"), this.bathPct("Mn"), this.bathPct("P")); }
    _solidTm() {
      const mm = mass(this.ns, METAL);
      if (mm <= 0) return 1809.0;
      const pc = (sp) => 100.0 * this.ns[sp] * M[sp] / mm;
      return clamp(liquidus_K(pc("C"), pc("Si"), pc("Mn"), pc("P")), 1420.0, 1809.0);
    }
    remTotal() { let s = 0.0; for (const v of Object.values(this.remaining)) s += v; return s; }
    _levels() {
      const m_s = mass(this.ns, SOL), m_l = mass(this.nl, METAL), m_sl = mass(this.nl, SLAG_ALL);
      const rb = this.plan.rho_b;
      const V_sb = m_s / (rb * 1000.0);
      const V_st = m_s / (K.rho_solid * 1000.0);
      const V_l = m_l / (this.f.rho_liq * 1000.0);
      const V_slag = m_sl / (K.rho_slag * 1000.0);
      const phi = Math.max(0.05, 1.0 - rb / K.rho_solid);
      const s = V_sb <= 1e-9 ? 1.0 : clamp(V_l / (phi * V_sb), 0.0, 1.0);
      const hL = (V_l + s * V_st) / this.A;
      const hs = (1.0 - s) * V_sb / this.A;
      const H = this.g.H;
      const hLc = Math.min(hL, H);
      const hsc = Math.min(hs, H - hLc);
      return { m_s, m_l, m_sl, s, hL, hs, hLc, hsc, V_occ: this.A * (hL + hs) + V_slag };
    }

    // -------------------------------------------------------------- charging and additions
    _deliver(dm) {
      const tot = this.remTotal();
      if (tot <= 0 || dm <= 0) return;
      const T = this.p.charge_T_C + 273.15;
      for (const key of Object.keys(this.remaining)) {
        const rem = this.remaining[key];
        if (rem <= 0) continue;
        const kg = dm * rem / tot;
        this.remaining[key] = rem - kg;
        this._bookMaterial(key, kg);
        for (const [sp, w] of Object.entries(this.lib[key].comp)) this._addSol(sp, kg * w / M[sp], T);
      }
      if (this.remTotal() < 1e-6) for (const key of Object.keys(this.remaining)) this.remaining[key] = 0.0;
      this.Ts = solveT(this.ns, SOL, this.Es, Math.min(this.Ts, 1800.0), h_s, cp_s);
    }
    _firstCharge() {
      const lv = this._levels();
      const free = Math.max(0.0, this.V_cru - lv.V_occ);
      const kg0 = Math.min(this.remTotal(), free * this.plan.rho_b * 1000.0);
      this._deliver(kg0);
      const kg = this.plan.carb_early_kg;
      if (kg > 0) {
        const m = this.lib.carb;
        this._bookMaterial("carb", kg);
        for (const [sp, w] of Object.entries(m.comp)) {
          const n = kg * w / M[sp];
          if (sp === "Ccoal") {
            const nd = n * this.p.rec_C;
            this._addSol("Ccoal", nd, T_REF);
            this.pool += n - nd;
            this._count(this.mol_in, "Ccoal", n - nd);
          } else this._addSol(sp, n, T_REF);
        }
        this.Ts = solveT(this.ns, SOL, this.Es, Math.min(this.Ts, 1800.0), h_s, cp_s);
      }
      this.n_charges += 1;
      this.first_done = true;
      this.events.push({ t: this.t, kind: "charge", n: this.n_charges, t_mass: kg0 / 1000.0 });
    }
    _addAlloy(key, kg) {
      if (kg <= 0) return;
      const p = this.p, nl = this.nl, L = this.L;
      const m = this.lib[key];
      this._bookMaterial(key, kg);
      for (const [sp, w] of Object.entries(m.comp)) {
        const n = kg * w / M[sp];
        if (sp === "Ccoal") {
          const nd = n * p.rec_C;
          this._dissolveC(nd, T_REF);
          this.pool += n - nd;
          this._count(this.mol_in, "Ccoal", n - nd);
        } else this._addLiq(sp, n, T_REF);
      }
      const dH = (DH_ALLOY[key] || 0.0) * kg;
      if (dH) { this.El += dH; L.E_in += dH; L.ref_in += dH; L.q_alloy += dH; }
      for (const [el, ox, rec, o2] of [["Si", "SiO2", p.rec_Si, 1.0], ["Mn", "MnO", p.rec_Mn, 0.5]]) {
        const n = Math.min(kg * (m.comp[el] || 0.0) / M[el] * (1.0 - rec), nl[el]);
        if (n > 0) {
          nl[el] -= n; nl[ox] += n;
          L.q_ox += n * (H_REF[el] - DHF[ox]);
          this._count(this.mol_in, "O2", n * o2);
        }
      }
    }
    _takeSample() {
      this.sample = {};
      for (const el of METAL) this.sample[el] = this.bathPct(el);
      this.sample.T_C = this.Tl - 273.15;
      this.sample.t_min = this.t / 60.0;
      this.events.push({ t: this.t, kind: "sample", C: this.sample.C, Si: this.sample.Si, Mn: this.sample.Mn, T_C: this.sample.T_C });
    }
    trimPlan(pct) {
      const p = this.p, lib = this.lib;
      const g = GRADES[p.grade];
      const aim = g.aim, tol = g.tol;
      pct = pct || this.sample;
      const m = mass(this.nl, METAL);
      const kg = { femn: 0.0, fesi: 0.0, carb: 0.0 };
      if (m <= 0 || !p.trim) return kg;
      const cf = (key, el) => (lib[key].comp[el] || 0.0) + (el === "C" ? (lib[key].comp.Ccoal || 0.0) : 0.0);
      const rec = { C: p.rec_C, Si: p.rec_Si, Mn: p.rec_Mn };
      const src = { Mn: "femn", Si: "fesi", C: "carb" };
      const need = {};
      for (const el of ["Mn", "Si", "C"]) need[el] = pct[el] < aim[el] - 0.5 * tol[el];
      for (let it = 0; it < 6; it++) {
        let madd = 0.0;
        for (const k of Object.keys(kg)) {
          let sm = 0.0;
          for (const e of METAL) sm += lib[k].comp[e] || 0.0;
          madd += kg[k] * sm;
        }
        madd += kg.carb * lib.carb.comp.Ccoal * p.rec_C;
        const m2 = m + madd;
        for (const el of ["Mn", "Si", "C"]) {
          if (!need[el]) continue;
          let other = 0.0;
          for (const k of Object.keys(kg)) if (k !== src[el]) other += kg[k] * cf(k, el) * rec[el];
          const want = aim[el] / 100.0 * m2 - pct[el] / 100.0 * m - other;
          kg[src[el]] = Math.max(0.0, want / (cf(src[el], el) * rec[el]));
        }
      }
      return kg;
    }
    _trim() {
      this.trim_kg = this.trimPlan();
      for (const key of ["femn", "fesi", "carb"]) this._addAlloy(key, this.trim_kg[key]);
      if (mass(this.nl, METAL) > 50.0) this.Tl = solveT(this.nl, LIQ, this.El, this.Tl, h_l, cp_l);
      this.events.push({ t: this.t, kind: "trim", kg: Object.assign({}, this.trim_kg) });
    }
    _skim(frac) {
      const m_sl = mass(this.nl, SLAG_ALL), m_l = mass(this.nl, METAL);
      if (m_sl <= 0.0 || frac <= 0.0) return;
      for (const sp of SLAG_ALL) { const n = this.nl[sp] * frac; if (n > 0) this._removeLiq(sp, n, "slag"); }
      const m_ent = Math.min(K.entrain * m_sl * frac, 0.02 * m_l);
      if (m_l > 0 && m_ent > 0) {
        const fr = m_ent / m_l;
        for (const sp of METAL) { const n = this.nl[sp] * fr; if (n > 0) this._removeLiq(sp, n, "slag"); }
      }
      this.cum.slag_out += m_sl * frac;
      this.cum.metal_in_slag += m_ent;
    }
    _doTap() {
      const mm = mass(this.nl, METAL);
      const heel = this.p.heel_frac * this.f.cap_t * 1000.0;
      const tap = Math.max(0.0, mm - heel);
      const ms = mass(this.nl, SLAG_ALL);
      const chem = {}; for (const sp of METAL) chem[sp] = this.bathPct(sp);
      const slag = {}; for (const sp of SLAG) slag[sp] = this.slagPct(sp);
      this.tap = { t_min: this.t / 60.0, T_C: this.Tl - 273.15, kg: tap, chem, slag_pct: slag, slag_kg: ms };
      const frac = mm > 0 ? tap / mm : 0.0;
      for (const sp of METAL) { const n = this.nl[sp] * frac; if (n > 0) this._removeLiq(sp, n, "steel"); }
      this.tap.kg = tap * (1.0 - K.tap_loss);
      for (const sp of SLAG_ALL) { const n = this.nl[sp]; if (n > 0) this._removeLiq(sp, n, "slag"); }
      this.cum.slag_out += ms;
      if (tap < 0.5 * this.f.cap_t * 1000.0) this._flag("short_tap");
      this.events.push({ t: this.t, kind: "tap", t_mass: this.tap.kg / 1000.0, T_C: this.tap.T_C });
    }
    addDelay(minutes) {
      this.hold_left += minutes * 60.0;
      this.events.push({ t: this.t, kind: "delay", min: minutes });
    }

    // -------------------------------------------------------------- phase logic
    _phaseLogic() {
      const p = this.p, ph = this.phase;
      if (["charge", "melt", "deslag", "sample", "trim", "hold", "superheat"].includes(ph) && this.t >= this.max_s) {
        this._flag("timeout");
        this._doTap();
        this.phase = "tap"; this.timer = p.t_tap_min * 60.0;
        return;
      }
      if (ph === "charge") {
        if (!this.first_done) this._firstCharge();
        if (this.timer <= 0) this.phase = "melt";
      } else if (ph === "melt") {
        if (this.remTotal() <= 0 && this.feed_left <= 1e-9 && mass(this.ns, SOL) <= 1.0) {
          this.t_meltdown = this.t;
          this.phase = "deslag"; this.timer = p.t_deslag_min * 60.0;
        }
      } else if (ph === "deslag") {
        if (this.timer <= 0) { this._takeSample(); this.phase = "sample"; this.timer = p.t_sample_min * 60.0; }
      } else if (ph === "sample") {
        if (this.timer <= 0) { this._trim(); this.phase = "trim"; this.timer = p.t_trim_min * 60.0; }
      } else if (ph === "trim") {
        if (this.timer <= 0) this.phase = this.hold_left > 0 ? "hold" : "superheat";
      } else if (ph === "hold") {
        if (this.hold_left <= 0) this.phase = "superheat";
      } else if (ph === "superheat") {
        if (this.hold_left > 0) this.phase = "hold";
        else if (this.Tl >= p.T_tap_C + 273.15) {
          this._doTap();
          this.phase = "tap"; this.timer = p.t_tap_min * 60.0;
        }
      } else if (ph === "tap") {
        if (this.timer <= 0) { this.phase = "turnaround"; this.timer = p.t_turnaround_min * 60.0; }
      } else if (ph === "turnaround") {
        if (this.timer <= 0) this.phase = "done";
      }
    }

    // -------------------------------------------------------------- physics
    _solidsUpdate(Q_heat, Q_direct) {
      const ns = this.ns;
      const ms = mass(ns, SOL);
      if (ms <= 0.0) { this.El += Q_heat + Q_direct + this.Es; this.Es = 0.0; return; }
      if (ms < K.small_solid && mass(this.nl, METAL) > 1000.0) { this._meltFraction(1.0, this.Es + Q_heat + Q_direct); return; }
      this.Es += Q_heat;
      this._pileMelt();
      if (Q_direct > 0.0 && mass(ns, SOL) > 0.0) {
        const Tm = this._solidTm();
        let need = 0.0;
        for (const sp of SOL) { const v = ns[sp]; if (v > 0.0) need += v * h_l(sp === "Ccoal" ? "C" : sp, Tm); }
        const E0 = this.Es;
        need -= E0;
        this.Es += Q_direct;
        if (Q_direct >= need) this._meltFraction(1.0, this.Es);
        else { const phi = Q_direct / need; this._meltFraction(phi, phi * E0 + Q_direct); }
      } else if (Q_direct > 0.0) this.El += Q_direct;
    }
    _pileMelt() {
      const ns = this.ns;
      this.Ts = solveT(ns, SOL, this.Es, this.Ts, h_s, cp_s);
      const Tm = this._solidTm();
      if (this.Ts > Tm) {
        const H_Tm = zoneH(ns, SOL, Tm, h_s);
        const exc = this.Es - H_Tm;
        let Lt = 0.0;
        for (const sp of SOL) { const v = ns[sp]; if (v > 0.0) Lt += v * (h_l(sp === "Ccoal" ? "C" : sp, Tm) - h_s(sp, Tm)); }
        if (exc >= Lt) this._meltFraction(1.0, this.Es);
        else { const phi = exc / Lt; this._meltFraction(phi, phi * H_Tm + exc); this.Ts = Tm; }
      }
    }
    _meltFraction(phi, transfer) {
      const seed = this.Tl < 1000.0 || mass(this.nl, METAL) <= 0.0;
      const Tm = seed ? this._solidTm() : 0.0;
      for (const sp of SOL) {
        const v = this.ns[sp];
        if (v <= 0.0) continue;
        const dn = phi >= 1.0 ? v : v * phi;
        this.ns[sp] = phi >= 1.0 ? 0.0 : v - dn;
        if (sp === "Ccoal") { this.nl.C += dn; this.L.q_C += dn * (H_REF.Ccoal - H_REF.C); }
        else this.nl[sp] += dn;
      }
      this.El += transfer;
      this.Es -= transfer;
      if (phi >= 1.0) { this.Es = 0.0; this.Ts = T_REF; }
      if (seed) this.Tl = Tm;
    }
    _freezeCheck() {
      const mm = mass(this.nl, METAL);
      if (mm < 1000.0) return;
      const Tliq = this._liquidus();
      if (this.Tl >= Tliq - 0.5) return;
      const H_at = zoneH(this.nl, LIQ, Tliq, h_l);
      const deficit = H_at - this.El;
      let Lm = 0.0;
      for (const sp of METAL) { const v = this.nl[sp]; if (v > 0) Lm += v * (h_l(sp, Tliq) - h_s(sp, Tliq)); }
      const psi = Math.min(0.95, deficit / Lm);
      let e_sol = 0.0;
      for (const sp of METAL) {
        const dn = this.nl[sp] * psi;
        if (dn > 0) { this.nl[sp] -= dn; this.ns[sp] += dn; e_sol += dn * h_s(sp, Tliq); }
      }
      this.El -= e_sol; this.Es += e_sol;
      this.Tl = solveT(this.nl, LIQ, this.El, Tliq, h_l, cp_l);
      this.Ts = solveT(this.ns, SOL, this.Es, Tliq, h_s, cp_s);
      if (!["tap", "turnaround", "done"].includes(this.phase)) this._flag("bath_freezing");
    }
    _chem(dt, lf, Ab) {
      const nl = this.nl, L = this.L;
      const m = mass(nl, METAL);
      const C = 100.0 * nl.C * M.C / m, Si = 100.0 * nl.Si * M.Si / m, Mn = 100.0 * nl.Mn * M.Mn / m;
      const wC = C * Math.exp((this.Tl - 1720.0) / 80.0), wSi = 4.0 * Si, wMn = 0.5 * Mn;
      let CO = 0.0;
      const nO2 = K.k_ox * Ab * lf * dt;
      this._count(this.mol_in, "O2", nO2);
      this.cum.O2_air += nO2;
      const nO0 = 2.0 * nO2;
      let nO = nO0;
      const W = wC + wSi + wMn + 0.02;
      let d = Math.min(nl.Si, 0.5 * nO0 * wSi / W);
      nl.Si -= d; nl.SiO2 += d; nO -= 2.0 * d;
      L.q_ox += d * (H_REF.Si - DHF.SiO2);
      d = Math.min(nl.C, nO0 * wC / W);
      nl.C -= d; CO += d; nO -= d;
      L.q_C += d * (H_REF.C - DHF.CO);
      d = Math.min(nl.Mn, nO0 * wMn / W);
      nl.Mn -= d; nl.MnO += d; nO -= d;
      L.q_ox += d * (H_REF.Mn - DHF.MnO);
      d = Math.min(0.5 * nl.Fe, Math.max(0.0, nO));
      nl.Fe -= d; nl.FeO += d;
      L.q_Fe += d * (H_REF.Fe - DHF.FeO);
      const ms = mass(nl, SLAG_ALL);
      const feo = ms > 0 ? 100.0 * nl.FeO * M.FeO / ms : 0.0;
      const feo_eq = clamp(K.FeO_eq / Math.max(C + 1.5 * Si + 0.1 * Mn, 1e-3), 0.3, 50.0);
      const drive = feo > 0 ? clamp(1.0 - feo_eq / feo, 0.0, 1.0) : 0.0;
      const x = nl.FeO * (1.0 - Math.exp(-dt / K.tau_red)) * drive;
      const W2 = wC + wSi + wMn;
      if (x > 0.0 && W2 > 1e-12) {
        d = Math.min(nl.Si, 0.5 * x * wSi / W2);
        nl.Si -= d; nl.SiO2 += d; nl.FeO -= 2.0 * d; nl.Fe += 2.0 * d;
        L.q_ox += d * (H_REF.Si + 2.0 * DHF.FeO - DHF.SiO2 - 2.0 * H_REF.Fe);
        d = Math.min(nl.C, x * wC / W2);
        nl.C -= d; nl.FeO -= d; nl.Fe += d; CO += d;
        L.q_red += d * (DHF.FeO + H_REF.C - H_REF.Fe - DHF.CO);
        d = Math.min(nl.Mn, x * wMn / W2);
        nl.Mn -= d; nl.MnO += d; nl.FeO -= d; nl.Fe += d;
        L.q_ox += d * (H_REF.Mn + DHF.FeO - DHF.MnO - H_REF.Fe);
      }
      return CO;
    }
    _fume(CO, dt) {
      const L = this.L;
      const eCO = CO > 0 ? CO * H_gas("CO", this.Tl) : 0.0;
      this.El -= eCO;
      const nb = this.pool > 0 ? this.pool * (1.0 - Math.exp(-dt / K.tau_burn)) : 0.0;
      this.pool -= nb;
      const n2 = CO + nb;
      if (n2 <= 0.0) return 0.0;
      const nO2 = 0.5 * CO + nb;
      this._count(this.mol_in, "O2", nO2);
      const nN2 = 3.76 * nO2;
      const H_out = n2 * H_gas("CO2", K.T_fume) + nN2 * H_gas("N2", K.T_fume);
      const Qav = eCO - H_out;
      const Qb = Qav > 0 ? K.eta_fume * Qav : 0.0;
      L.E_out += H_out + Qav - Qb;
      L.gas_abs += H_out + Qav - Qb;
      L.ref_out += n2 * DHF.CO2;
      L.gas_ref += n2 * DHF.CO2;
      L.offgas_extra += Qav - Qb;
      L.q_C += CO * (DHF.CO - DHF.CO2) + nb * (H_REF.Ccoal - DHF.CO2);
      this.cum.CO2_mol += n2;
      this._count(this.mol_out, "CO2", n2);
      return Qb;
    }
    _wear(dt, wl, P) {
      const f = this.f;
      const rate = f.wear_mm_h / 3.6e6 * Math.exp((this.Tl - f.T_wear_ref_C - 273.15) / f.wear_theta_K)
        * (0.4 + 0.6 * P / f.P_rated_MW) * wl;
      const d = rate * dt;
      if (d <= 0.0) return;
      this.t_w -= d;
      this.t_sl -= d * K.sl_factor;
      const m_new = liningMass(f, this.g, this.t_w);
      const dm = this.m_lin - m_new;
      this.m_lin = m_new;
      for (const [sp, w] of Object.entries(LINING_COMP[f.lining])) {
        const n = dm * w / M[sp];
        this._count(this.mol_in, sp, n);
        this.E_lin -= n * (h_s(sp, this.T_lin) - H_REF[sp]);
        this.nl[sp] += n;
        this.El += n * h_s(sp, this.T_lin);
        this.L.E_in += n * H_REF[sp];
        this.L.ref_in += n * H_REF[sp];
      }
      this.cum.lining_kg += dm;
      this._geomUpdate();
    }
    _freq(lv, mag, kap) {
      const H = this.g.H;
      const hl = lv.hLc / H, hs = lv.hsc / H;
      const solid_frac = this.plan.rho_b / K.rho_solid;
      const Lr = 1.0 + K.f_am * hs * mag * solid_frac - K.f_an * this.r_rel * (hl + kap * (1.0 - mag) * hs);
      return this.f.f_rated_Hz * Math.sqrt((1.0 - K.f_an) / Math.max(Lr, 0.2));
    }

    // -------------------------------------------------------------- step
    step() {
      const f = this.f, p = this.p, dt = this.dt, L = this.L;
      const t = this.t;
      const cap = this.env.cap_at(t);
      const price = this.env.price_at(t);
      this._phaseLogic();
      const ph = this.phase;
      const nl = this.nl;

      let charging = ph === "charge";
      if (ph === "melt") {
        if (this.feed_left <= 1e-9 && this.remTotal() > 0) {
          const lv0 = this._levels();
          const portion = Math.min(this.remTotal(), K.portion * this.V_cru * this.plan.rho_b * 1000.0);
          if ((this.V_cru - lv0.V_occ) * this.plan.rho_b * 1000.0 >= portion) {
            this.feed_left = portion;
            this.n_charges += 1;
            this.events.push({ t: this.t, kind: "charge", n: this.n_charges, t_mass: portion / 1000.0 });
          }
        }
        if (this.feed_left > 1e-9) {
          const dm = Math.min(this.feed_left, f.feeder_t_min * 1000.0 / 60.0 * dt);
          this._deliver(dm);
          this.feed_left -= dm;
          if (this.feed_left < 1e-9) this.feed_left = 0.0;
          charging = true;
          if (this.remTotal() <= 0) this.t_last_charge = t + dt;
        }
      }
      const lv = this._levels();
      let m_s = lv.m_s;
      const m_l = lv.m_l;
      const liquid = m_l > 50.0;
      const heel_hold = ph === "turnaround" && m_l > 1000.0;

      const forced = charging || ph === "deslag" || ph === "tap"
        || (ph === "sample" && this.timer > (p.t_sample_min - 1.0) * 60.0)
        || (ph === "turnaround" && !heel_hold);
      const lf = forced ? 1.0 : p.lid_open_frac + (1.0 - p.lid_open_frac) * f.lid_closed;
      this.cum.lid_open_s += forced ? dt : dt * p.lid_open_frac;

      const H = this.g.H;
      const rb = this.plan.rho_b;
      const mag = m_s > 0 ? 1.0 / (1.0 + Math.exp((this.Ts - K.T_curie) / K.dT_curie)) : 0.0;
      const kap = clamp(K.kap0 + K.kap1 * rb, 0.3, 1.0) * (0.85 + K.mag_gain * mag);
      const c = this.r_rel * (lv.hLc + kap * lv.hsc) / H;
      const xf = f.eta_coil / (1.0 - f.eta_coil);
      const x = xf * c;
      const eta_c = x / (1.0 + x);
      const P_av = f.P_rated_MW * Math.min(1.0, (1.0 + x) / (1.0 + xf));

      const Ta4 = p4(K.T_amb);
      const Ab = this.A * K.meniscus;
      let q_rl = 0.0, q_rs = 0.0, q_rlin = 0.0;
      const eps = f.eps_bath * SIGMA * lf;
      if (liquid) {
        const w = m_s > 0 ? clamp(lv.hs / 0.3, 0.0, 1.0) : 0.0;
        q_rl = eps * Ab * (1.0 - w) * (p4(this.Tl) - Ta4);
        q_rs = eps * Ab * w * (p4(this.Ts) - Ta4);
      } else if (m_s > 0) {
        q_rs = eps * this.A * (p4(this.Ts) - Ta4);
      } else {
        q_rlin = K.eps_cavity * SIGMA * lf * this.A * (p4(this.T_lin) - Ta4);
      }
      const wl = liquid ? clamp(lv.hL / H, 0.0, 1.0) : 0.0;
      const ws = m_s > 0 ? clamp(lv.hs / H, 0.0, 1.0 - wl) * K.wet_solid : 0.0;
      const q_bl = wl * (this.Tl - this.T_lin) / this.R_in;
      const q_sl = ws * (this.Ts - this.T_lin) / this.R_in;
      const q_lw = (this.T_lin - (f.T_water_C + 273.15)) / this.R_out;

      const Tl = this.Tl;
      let req;
      if (ph === "charge" || ph === "tap" || ph === "done") req = 0.0;
      else if (ph === "melt") req = p.power_level * f.P_rated_MW;
      else if (ph === "superheat" && p.T_tap_C + 273.15 - Tl > 15.0) req = p.power_level * f.P_rated_MW;
      else if (ph === "turnaround" && !heel_hold) req = 0.0;
      else {
        const T_set = ph === "superheat" ? p.T_tap_C + 276.15 : p.T_hold_C + 273.15;
        const loss = q_rl + Math.max(0.0, q_bl);
        req = Math.max(0.0, loss / 1000.0 / (f.eta_ps * Math.max(eta_c, 0.3)) + K.Kp * m_l / 1000.0 * (T_set - Tl));
      }
      let P = Math.min(req, P_av, cap);
      if (c < K.c_min || P < f.P_min_frac * f.P_rated_MW) P = 0.0;
      const on = P > 0.0;
      const outage = req > 0.0 && cap < f.P_min_frac * f.P_rated_MW;
      if (outage) this.cum.outage_s += dt;

      const E = P * dt * 1000.0;
      const ps = (1.0 - f.eta_ps) * E;
      const Ec = E - ps;
      const coil = (1.0 - eta_c) * Ec;
      const Qi = Ec - coil;
      L.el_in += E; L.ps_loss += ps; L.coil_loss += coil;
      const den = lv.hLc + kap * lv.hsc;
      const wL = den > 0 ? lv.hLc / den : 0.0;
      let Ql = wL * Qi;
      let Qs = Qi - Ql;

      this.E_lin += (q_bl + q_sl - q_lw - q_rlin) * dt;
      L.lin_loss += q_lw * dt;
      L.rad_loss += (q_rl + q_rs + q_rlin) * dt;
      Ql -= (q_rl + q_bl) * dt;
      Qs -= (q_rs + q_sl) * dt;
      if (!liquid) { Qs += Ql; Ql = 0.0; }

      const CO = liquid ? this._chem(dt, lf, Ab) : 0.0;
      const Qb = this._fume(CO, dt);
      if (liquid) Ql += Qb; else Qs += Qb;

      this.El += Ql;
      if (liquid) this.Tl = solveT(nl, LIQ, this.El, this.Tl, h_l, cp_l);
      let Qd = 0.0;
      m_s = mass(this.ns, SOL);
      if (liquid && m_s > 1.0) {
        const exc = this.Tl - (this._liquidus() + K.dT_sh);
        if (exc > 0) {
          const Cl = zoneCp(nl, LIQ, this.Tl, cp_l);
          const contact = Math.max(lv.s, K.contact_min) * Math.min(1.0, m_s / (0.002 * m_l));
          const Qls = Cl / K.tau_ls * exc * dt * contact;
          this.El -= Qls;
          Qd += Qls;
        }
      }
      this._solidsUpdate(Qs, Qd);

      if (ph === "deslag") this._skim(1.0 - Math.pow(1.0 - K.deslag_frac, dt / (p.t_deslag_min * 60.0)));
      if (liquid && wl > 0) this._wear(dt, wl, P);
      this.T_lin = T_REF + this.E_lin / (this.m_lin * f.cp_lin);
      if (mass(nl, METAL) > 50.0) {
        this.Tl = solveT(nl, LIQ, this.El, this.Tl, h_l, cp_l);
        this._freezeCheck();
      }

      const mwh = P * dt / 3600.0;
      this.cum.MWh += mwh;
      this.cost.electricity += mwh * price;
      if (on) this.cum.power_on_s += dt;
      if (["charge", "deslag", "sample", "trim", "tap", "turnaround"].includes(ph)) this.timer -= dt;
      if (ph === "hold") this.hold_left -= dt;
      this.last = { P, cap, price, outage, on, eta_c, c, f_Hz: this._freq(lv, mag, kap), lf, charging,
        fill: lv.V_occ / this.V_cru, P_av, q_rad: q_rl + q_rs + q_rlin, q_lin: q_lw, mag, wL };
      this.t += dt;
      this.nstep += 1;
      if (this.nstep % this.log_every === 0 || this.phase === "done") this._log();
    }
    _log() {
      const lg = this.log, la = this.last;
      const mm = mass(this.nl, METAL), msol = mass(this.ns, SOL);
      const vals = [this.t / 60.0, this.phase, la.P || 0.0, Math.min(la.cap || 0.0, 1e4), la.price || 0.0,
        mm > 50.0 ? this.Tl - 273.15 : null, msol > 0 ? this.Ts - 273.15 : null,
        mm > 50.0 ? this._liquidus() - 273.15 : null, msol / 1000.0, mm / 1000.0,
        mass(this.nl, SLAG_ALL) / 1000.0, this.bathPct("C"), this.bathPct("Si"), this.bathPct("Mn"),
        la.f_Hz || 0.0, la.eta_c || 0.0, la.c || 0.0, la.lf || 0.0, this.T_lin - 273.15,
        100.0 * (la.fill || 0.0), !!la.charging, this.cum.MWh * 1000.0 / this.f.cap_t,
        this.cost.metallics + this.cost.carburizer + this.cost.alloys + this.cost.electricity, !!la.outage];
      for (let i = 0; i < LOG.length; i++) lg[LOG[i]].push(vals[i]);
    }
    run() {
      while (this.phase !== "done") this.step();
      return this.result();
    }

    // -------------------------------------------------------------- display helpers (twin only)
    state() {
      const lv = this._levels();
      const la = this.last || {};
      return { t: this.t, phase: this.phase, Tl_C: this.Tl - 273.15, Ts_C: this.Ts - 273.15,
        liquidus_C: lv.m_l > 50 ? this._liquidus() - 273.15 : null, metal_t: lv.m_l / 1000, solid_t: lv.m_s / 1000,
        slag_t: lv.m_sl / 1000, hL: lv.hL, hs: lv.hs, sub: lv.s, D: this.D, H: this.g.H, Hc: this.g.Hc, Dc: this.g.Dc,
        t_w: this.t_w, t_sl: this.t_sl, T_lin_C: this.T_lin - 273.15, fill: lv.V_occ / this.V_cru,
        C_pct: this.bathPct("C"), Si_pct: this.bathPct("Si"), Mn_pct: this.bathPct("Mn"), FeO_pct: this.slagPct("FeO"),
        rem_t: this.remTotal() / 1000, feed_left_t: this.feed_left / 1000, last: la, cum: this.cum, cost: this.cost,
        flags: this.flags, hold_left: this.hold_left, timer: this.timer };
    }

    // -------------------------------------------------------------- results
    liningState() { return { t_w: this.t_w, t_sl: this.t_sl, T_lin_C: this.T_lin - 273.15, heats: this.heats0 + 1 }; }
    heelState() {
      if (mass(this.nl, METAL) < 1000.0) return null;
      const nl = {}; for (const sp of METAL) nl[sp] = this.nl[sp];
      return { nl, T_K: this.Tl };
    }
    balance() {
      const L = this.L;
      const E_end = this.El + this.Es + this.E_lin;
      const ref_end = this._refStorage();
      const losses = L.ps_loss + L.coil_loss + L.lin_loss + L.rad_loss;
      const closure = L.el_in + L.E_in - L.E_out - losses - (E_end - this.E0);
      const chem = L.ref_in - L.ref_out - (ref_end - this.ref0);
      const q_sum = L.q_C + L.q_Fe + L.q_red + L.q_ox + L.q_alloy;
      const El0 = this.E0 - this.E_lin0;
      const ins = { electrical: L.el_in, chem_carbon: L.q_C, chem_iron: L.q_Fe, chem_Si_Mn: L.q_ox,
        FeO_reduction: L.q_red, alloy_solution: L.q_alloy, hot_charge: L.E_in - L.ref_in };
      const outs = { metal: L.steel_abs - L.steel_ref, slag: L.slag_abs - L.slag_ref, fume: L.gas_abs - L.gas_ref,
        converter: L.ps_loss, coil: L.coil_loss, lining_conduction: L.lin_loss, radiation: L.rad_loss,
        lining_storage: this.E_lin - this.E_lin0, heel_change: (this.El + this.Es - ref_end) - (El0 - this.ref0) };
      const tot = L.el_in + L.E_in;
      const inM = {}, outM = {};
      for (const [k, v] of Object.entries(ins)) inM[k] = v / 1000.0;
      for (const [k, v] of Object.entries(outs)) outM[k] = v / 1000.0;
      return { in: inM, out: outM, closure_rel: tot ? closure / tot : 0.0,
        hess_gap_rel: (chem - q_sum) / Math.max(1.0, Math.abs(chem)) };
    }
    result() {
      const f = this.f, p = this.p;
      const tap = this.tap || { kg: 0.0, T_C: this.Tl - 273.15, chem: {}, slag_pct: {}, t_min: this.t / 60.0, slag_kg: 0.0 };
      const tap_t = Math.max(tap.kg / 1000.0, 1e-9);
      let met_t = 0.0;
      for (const v of Object.values(this.charged)) met_t += v;
      met_t /= 1000.0;
      let prec = 0.0;
      for (const [k, v] of Object.entries(this.charged)) prec += v / 1000.0 * this.lib[k].co2_precursor;
      const direct = this.cum.CO2_mol * 0.04401 / 1000.0;
      const indirect = this.cum.MWh * this.env.grid_ef;
      const g = GRADES[p.grade] || GRADES.rebar;
      const chem = tap.chem;
      const off = [];
      for (const [el, lim] of Object.entries(g.max)) if ((chem[el] || 0.0) > lim) off.push(el);
      for (const [el, a] of Object.entries(g.aim)) {
        if ((chem[el] || 0.0) > a + g.tol[el]) off.push(el + " high");
        else if ((chem[el] || 0.0) < a - g.tol[el]) off.push(el + " low");
      }
      const span = f.t0_m - f.t_min_m;
      const wear_sl = this.t_sl0 - this.t_sl;
      const frac = wear_sl / span;
      const m_new = liningMass(f, this.g, f.t0_m);
      const costs = Object.assign({}, this.cost);
      costs.refractory = frac * (m_new / 1000.0 * f.lining_price + f.reline_cost);
      costs.carbon_price = this.eco.co2_price * (direct + prec);
      let total = 0.0;
      for (const v of Object.values(costs)) total += v;
      const bal = this.balance();
      const per_t = (mj) => mj / 3.6 / tap_t;
      const melt_min = (this.t_meltdown !== null ? this.t_meltdown : this.t) / 60.0;
      const slag = tap.slag_pct;
      const costT = {}; for (const [k, v] of Object.entries(costs)) costT[k] = v / tap_t;
      const eIn = {}, eOut = {};
      for (const [k, v] of Object.entries(bal.in)) eIn[k] = per_t(v);
      for (const [k, v] of Object.entries(bal.out)) eOut[k] = per_t(v);
      return {
        tap_t, yield_pct: met_t ? 100.0 * tap_t / met_t : 0.0, tap_to_tap_min: this.t / 60.0, tap_time_min: tap.t_min,
        melt_min, melt_rate_t_h: melt_min > 0 ? met_t / (melt_min / 60.0) : 0.0,
        last_charge_pct: this.t_last_charge && tap.t_min > 0 ? 100.0 * this.t_last_charge / (tap.t_min * 60.0) : 0.0,
        n_charges: this.n_charges, power_on_min: this.cum.power_on_s / 60.0, outage_min: this.cum.outage_s / 60.0,
        kWh_t: this.cum.MWh * 1000.0 / tap_t, MWh: this.cum.MWh,
        avg_MW: this.cum.power_on_s ? this.cum.MWh / (this.cum.power_on_s / 3600.0) : 0.0,
        T_tap_C: tap.T_C, chem_pct: chem, sample_pct: this.sample ? Object.assign({}, this.sample) : {},
        trim_kg: Object.assign({}, this.trim_kg), grade: p.grade, off_spec: off,
        slag_kg_t: this.cum.slag_out / tap_t, slag_FeO_pct: slag.FeO || 0.0,
        metal_in_slag_kg_t: this.cum.metal_in_slag / tap_t, carb_kg_t: this.cum.carb / tap_t,
        fesi_kg_t: (this.cum.fesi || 0.0) / tap_t, femn_kg_t: (this.cum.femn || 0.0) / tap_t,
        pack_t_m3: this.plan.rho_b, lid_open_min: this.cum.lid_open_s / 60.0,
        productivity_t_h: tap_t / (this.t / 3600.0),
        lining: { t_w_mm: 1000.0 * this.t_w, t_sl_mm: 1000.0 * this.t_sl, wear_sl_mm: 1000.0 * wear_sl,
          heats: this.heats0 + 1, heats_left: wear_sl > 0 ? (this.t_sl - f.t_min_m) / wear_sl : 0.0,
          campaign_heats: wear_sl > 0 ? span / wear_sl : 0.0, refractory_kg_t: frac * m_new / tap_t,
          eroded_kg: this.cum.lining_kg, T_lin_C: this.T_lin - 273.15 },
        co2_t_t: { direct: direct / tap_t, precursors: prec / tap_t, cbam_boundary: (direct + prec) / tap_t, electricity: indirect / tap_t },
        cost_usd_t: costT, cost_total_usd_t: total / tap_t, margin_usd_t: this.eco.product_price - total / tap_t,
        energy_kWh_t: { in: eIn, out: eOut }, closure_rel: bal.closure_rel, hess_gap_rel: bal.hess_gap_rel,
        flags: this.flags.slice(), charged_kg: Object.assign({}, this.charged),
      };
    }
  }

  function coolLining(f, lin, minutes) {
    const probe = Object.create(HeatSim.prototype);
    probe.f = f; probe.g = geometry(f); probe.t_w = lin.t_w;
    probe._geomUpdate();
    const C = liningMass(f, probe.g, lin.t_w) * f.cp_lin;
    const tau = C * probe.R_out;
    const Tw = f.T_water_C;
    return Tw + (lin.T_lin_C - Tw) * Math.exp(-minutes * 60.0 / tau);
  }
  function campaign(furnace, practice, env, econ, n, opts) {
    opts = opts || {};
    const rows = [];
    let lin = opts.lining || liningNew(furnace);
    let heel = null;
    const e = Environment(Object.assign({}, env, { windows: (env.windows || []).slice(), price: env.price.slice() }));
    const gap = opts.gap_min || 0.0, reline = opts.reline === undefined ? true : opts.reline;
    for (let i = 0; i < n; i++) {
      const sim = new HeatSim(furnace, practice, e, econ, { lib: opts.lib, lining: lin, heel, log_dt: opts.log_dt || 1e9 });
      const r = sim.run();
      rows.push(r);
      lin = sim.liningState();
      heel = sim.heelState();
      e.clock_start_h = (e.clock_start_h + (r.tap_to_tap_min + gap) / 60.0) % 24.0;
      if (gap > 0) lin.T_lin_C = coolLining(furnace, lin, gap);
      if (reline && lin.t_sl <= furnace.t_min_m) { lin = liningNew(furnace); heel = null; }
    }
    return rows;
  }
  function monteCarlo(furnace, practice, env, econ, opts) {
    opts = opts || {};
    const n = opts.n || 200, rng = makeRng(opts.seed || 1);
    const base = opts.lib || library();
    const plan = makePlan(furnace, practice, base);
    const rows = [];
    for (let i = 0; i < n; i++) {
      const lib_i = {};
      for (const [k, m] of Object.entries(base)) lib_i[k] = sampleMaterial(m, rng);
      rows.push(new HeatSim(furnace, practice, env, econ, { lib: lib_i, plan, lining: opts.lining, log_dt: 1e9 }).run());
    }
    return rows;
  }

  return {
    K, BULK, DH_ALLOY, GRADES, LINING_COMP, LOG, PHASES, library, liquidus_K, expectedYield, bulkDensity,
    IFurnace, IPractice, IEconomics, Environment, preset, geometry, liningMass, liningNew, liningWorn,
    makePlan, HeatSim, campaign, coolLining, monteCarlo, percentile, clamp, makeRng,
  };
});
