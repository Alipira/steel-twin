/* EAF heat simulator - JavaScript port of eaf_sim (Python reference implementation).
 * Same species order, same arithmetic order; verified by twin/parity_test.mjs.
 * Works in the browser (window.EAF) and in Node (module.exports).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.EAF = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------------ thermo
  const M = {
    Fe: 0.055845, C: 0.012011, Si: 0.0280855, Mn: 0.054938, P: 0.030974,
    S: 0.03206, Cr: 0.051996, Ni: 0.058693, Cu: 0.063546, Mo: 0.09595,
    Sn: 0.11871, O2: 0.031998, N2: 0.028014, CO: 0.028010, CO2: 0.044010,
    H2O: 0.018015, CH4: 0.016043, FeO: 0.071844, SiO2: 0.060084,
    CaO: 0.056077, MgO: 0.040304, Al2O3: 0.101961, MnO: 0.070937,
    P2O5: 0.141944, Cr2O3: 0.151990, Ccoal: 0.012011,
  };
  const MOL_PER_NM3 = 44.615;
  const T_REF = 298.15;
  const L_SLAG = 300.0;

  const SHOMATE = {
    Fe_s: [
      [298.0, 700.0, 18.42868, 24.64301, -8.913720, 9.664706, -0.012643, -6.573022],
      [700.0, 1042.0, -57767.65, 137919.7, -122773.2, 38682.42, 3993.080, 24078.67],
      [1042.0, 1100.0, -325.8859, 28.92876, 0.0, 0.0, 411.9629, 745.8231],
      [1100.0, 1809.0, -776.7387, 919.4005, -383.7184, 57.08148, 242.1369, 697.6234],
    ],
    Fe_l: [[1809.0, 3133.345, 46.02400, -1.884667e-8, 6.094750e-9, -6.640301e-10, -8.246121e-9, -10.80543]],
    FeO_s: [[298.0, 1650.0, 45.75120, 18.78553, -5.952201, 0.852779, -0.081265, -286.7429]],
    FeO_l: [[1650.0, 5000.0, 68.19920, -4.501232e-10, 1.195227e-10, -1.064302e-11, -3.092680e-10, -281.4326]],
    CaO: [[298.0, 3200.0, 49.95403, 4.887916, -0.352056, 0.046187, -0.825097, -652.9718]],
    MgO: [[298.0, 3105.0, 47.25995, 5.681621, -0.872665, 0.104300, -1.053955, -619.1316]],
    Al2O3: [[298.0, 2327.0, 102.4290, 38.74980, -15.91090, 2.628181, -3.007551, -1717.930]],
    CO: [
      [298.0, 1300.0, 25.56759, 6.096130, 4.054656, -2.671301, 0.131021, -118.0089],
      [1300.0, 6000.0, 35.15070, 1.300095, -0.205921, 0.013550, -3.282780, -127.8375],
    ],
    CO2: [
      [298.0, 1200.0, 24.99735, 55.18696, -33.69137, 7.948387, -0.136638, -403.6075],
      [1200.0, 6000.0, 58.16639, 2.720074, -0.492289, 0.038844, -6.447293, -425.9186],
    ],
    N2: [
      [100.0, 500.0, 28.98641, 1.853978, -9.647459, 16.63537, 0.000117, -8.671914],
      [500.0, 2000.0, 19.50583, 19.88705, -8.598535, 1.369784, 0.527601, -4.935202],
      [2000.0, 6000.0, 35.51872, 1.128728, -0.196103, 0.014662, -4.553760, -18.97091],
    ],
    O2: [
      [100.0, 700.0, 31.32234, -20.23531, 57.86644, -36.50624, -0.007374, -8.903471],
      [700.0, 2000.0, 30.03235, 8.772972, -3.988133, 0.788313, -0.741599, -11.32468],
      [2000.0, 6000.0, 20.91111, 10.72071, -2.020498, 0.146449, 9.245722, 5.337651],
    ],
    H2O: [
      [500.0, 1700.0, 30.09200, 6.832514, 6.793435, -2.534480, 0.082139, -250.8810],
      [1700.0, 6000.0, 41.96426, 8.622053, -1.499780, 0.098119, -11.15764, -272.1797],
    ],
    CH4: [
      [298.0, 1300.0, -0.703029, 108.4773, -42.52157, 5.862788, 0.678565, -76.84376],
      [1300.0, 6000.0, 85.81217, 11.26467, -2.114146, 0.138190, -26.42221, -153.5327],
    ],
  };
  const EDGES = {};
  for (const k of Object.keys(SHOMATE)) EDGES[k] = SHOMATE[k].slice(0, -1).map((s) => s[1]);
  const BLEND_K = 10.0;

  function bisectRight(arr, x) {
    let i = 0;
    while (i < arr.length && arr[i] <= x) i++;
    return i;
  }
  function segH(seg, T) {
    const A = seg[2], B = seg[3], C = seg[4], D = seg[5], E = seg[6], F = seg[7];
    const t = T / 1000.0;
    return A * t + B * t * t / 2.0 + C * t * t * t / 3.0 + D * t * t * t * t / 4.0 - E / t + F;
  }
  function segCp(seg, T) {
    const A = seg[2], B = seg[3], C = seg[4], D = seg[5], E = seg[6];
    const t = T / 1000.0;
    return (A + B * t + C * t * t + D * t * t * t + E / (t * t)) / 1000.0;
  }
  function shomateSeg(name, T) {
    const segs = SHOMATE[name];
    if (segs.length === 1) return segs[0];
    return segs[bisectRight(EDGES[name], T)];
  }
  function blend(name, T) {
    const edges = EDGES[name];
    for (let i = 0; i < edges.length; i++) {
      const Tb = edges[i];
      if (Tb - BLEND_K < T && T < Tb + BLEND_K) {
        const segs = SHOMATE[name];
        return [segs[i], segs[i + 1], (T - (Tb - BLEND_K)) / (2.0 * BLEND_K)];
      }
    }
    return null;
  }
  function shomateH(name, T) {
    const b = SHOMATE[name].length > 1 ? blend(name, T) : null;
    if (b === null) return segH(shomateSeg(name, T), T);
    const w = b[2];
    return (1.0 - w) * segH(b[0], T) + w * segH(b[1], T);
  }
  function shomateCp(name, T) {
    const b = SHOMATE[name].length > 1 ? blend(name, T) : null;
    if (b === null) return segCp(shomateSeg(name, T), T);
    const w = b[2];
    return ((1.0 - w) * segCp(b[0], T) + w * segCp(b[1], T)
      + (segH(b[1], T) - segH(b[0], T)) / (2.0 * BLEND_K));
  }

  const TABLES = {
    SiO2: [-910.86, [[298.15, 0.0], [400.0, 4.9], [500.0, 10.4], [600.0, 16.4], [700.0, 22.8],
      [847.0, 32.5], [1000.0, 44.1], [1200.0, 59.3], [1400.0, 74.4],
      [1600.0, 89.6], [1800.0, 104.7], [2000.0, 119.9]]],
    Cgr: [0.0, [[298.15, 0.0], [400.0, 1.05], [500.0, 2.365], [600.0, 3.943], [700.0, 5.709],
      [800.0, 7.625], [900.0, 9.667], [1000.0, 11.814], [1100.0, 14.049],
      [1200.0, 16.359], [1300.0, 18.735], [1400.0, 21.167], [1500.0, 23.649],
      [1600.0, 26.174], [1700.0, 28.738], [1800.0, 31.338], [1900.0, 33.969],
      [2000.0, 36.629]]],
    MnO: [-385.22, [[298.15, 0.0], [1000.0, 36.5], [1500.0, 64.0], [2000.0, 92.0]]],
    Cr2O3: [-1139.7, [[298.15, 0.0], [1000.0, 85.5], [1500.0, 146.0], [2000.0, 208.0]]],
    P2O5: [-1492.0, [[298.15, 0.0], [1000.0, 105.0], [1500.0, 180.0], [2000.0, 255.0]]],
  };
  const TABLE_T = {};
  for (const k of Object.keys(TABLES)) TABLE_T[k] = TABLES[k][1].map((p) => p[0]);
  function tableIdx(name, T) {
    const pts = TABLES[name][1];
    let i = bisectRight(TABLE_T[name], T) - 1;
    i = i < 0 ? 0 : (i > pts.length - 2 ? pts.length - 2 : i);
    return i;
  }
  function tableH(name, T) {
    const dHf = TABLES[name][0], pts = TABLES[name][1];
    const i = tableIdx(name, T);
    const T0 = pts[i][0], H0 = pts[i][1], T1 = pts[i + 1][0], H1 = pts[i + 1][1];
    return dHf + H0 + (H1 - H0) * (T - T0) / (T1 - T0);
  }
  function tableCp(name, T) {
    const pts = TABLES[name][1];
    const i = tableIdx(name, T);
    const T0 = pts[i][0], H0 = pts[i][1], T1 = pts[i + 1][0], H1 = pts[i + 1][1];
    return (H1 - H0) / (T1 - T0);
  }

  const DISSOLVED = { Si: [-40.1, 0.0272], Mn: [77.4, 0.046], P: [-21.4, 0.030], S: [-42.0, 0.030], Cr: [66.5, 0.037] };
  const H_DISS_C = 22.59;
  const INERT = new Set(["Ni", "Cu", "Mo", "Sn"]);

  function H_metal(sp, T, liquid) {
    if (sp === "Fe" || INERT.has(sp)) return shomateH(liquid ? "Fe_l" : "Fe_s", T);
    if (sp === "C") return tableH("Cgr", T) + H_DISS_C;
    const d = DISSOLVED[sp];
    return d[0] + d[1] * (T - 1873.0);
  }
  function Cp_metal(sp, T, liquid) {
    if (sp === "Fe" || INERT.has(sp)) return shomateCp(liquid ? "Fe_l" : "Fe_s", T);
    if (sp === "C") return tableCp("Cgr", T);
    return DISSOLVED[sp][1];
  }
  function H_oxide(sp, T, liquid) {
    if (sp === "FeO") return shomateH(liquid ? "FeO_l" : "FeO_s", T);
    if (sp === "CaO" || sp === "MgO" || sp === "Al2O3") return shomateH(sp, T);
    return tableH(sp, T);
  }
  function Cp_oxide(sp, T, liquid) {
    if (sp === "FeO") return shomateCp(liquid ? "FeO_l" : "FeO_s", T);
    if (sp === "CaO" || sp === "MgO" || sp === "Al2O3") return shomateCp(sp, T);
    return tableCp(sp, T);
  }
  function H_gas(sp, T) { return shomateH(sp, T); }

  const DHF = {
    FeO: shomateH("FeO_s", T_REF), SiO2: -910.86, CaO: shomateH("CaO", T_REF),
    MgO: shomateH("MgO", T_REF), Al2O3: shomateH("Al2O3", T_REF), MnO: -385.22,
    P2O5: -1492.0, Cr2O3: -1139.7, CO: shomateH("CO", T_REF),
    CO2: shomateH("CO2", T_REF), H2O: -241.826, CH4: shomateH("CH4", T_REF),
  };
  const LHV_CH4 = DHF.CH4 - DHF.CO2 - 2.0 * DHF.H2O;
  function liquidus_K(C, Si, Mn) { return 1809.0 - 88.0 * C - 8.0 * (Si || 0) - 5.0 * (Mn || 0); }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }

  // ------------------------------------------------------------------ materials
  const METAL = ["Fe", "C", "Si", "Mn", "P", "S", "Cr", "Ni", "Cu", "Mo", "Sn"];
  const OXIDES = ["FeO", "SiO2", "CaO", "MgO", "Al2O3"];
  const RESIDUALS = ["Cu", "Sn", "Ni", "Cr", "Mo"];
  const FEO_PER_FE = M.FeO / M.Fe;

  function norm(comp) {
    let s = 0.0;
    for (const v of Object.values(comp)) s += v;
    const out = {};
    for (const [k, v] of Object.entries(comp)) if (v > 0) out[k] = v / s;
    return out;
  }
  function scrapComp(kw) {
    const el = { C: kw.C, Si: kw.Si, Mn: kw.Mn, P: kw.P, S: kw.S, Cu: kw.Cu, Sn: kw.Sn, Ni: kw.Ni, Cr: kw.Cr, Mo: kw.Mo };
    const comp = {};
    let s = 0.0;
    for (const [k, v] of Object.entries(el)) { comp[k] = kw.metallic * v / 100.0; s += v; }
    comp.Fe = kw.metallic * (1.0 - s / 100.0);
    comp.FeO = kw.rust;
    comp.SiO2 = kw.dirt * 0.60;
    comp.Al2O3 = kw.dirt * 0.25;
    comp.CaO = kw.dirt * 0.10;
    comp.MgO = kw.dirt * 0.05;
    if (kw.oil_C) comp.Ccoal = kw.oil_C;
    return norm(comp);
  }
  function driComp(kw) {
    const P = kw.P === undefined ? 0.0005 : kw.P, S = kw.S === undefined ? 0.00006 : kw.S;
    const Cu = kw.Cu === undefined ? 0.00002 : kw.Cu;
    const minor = kw.C + kw.SiO2 + kw.Al2O3 + kw.CaO + kw.MgO + P + S + Cu;
    const fe_tot = (1.0 - minor) / (kw.met + (1.0 - kw.met) * FEO_PER_FE);
    return norm({ Fe: kw.met * fe_tot, FeO: (1.0 - kw.met) * fe_tot * FEO_PER_FE, C: kw.C,
      SiO2: kw.SiO2, Al2O3: kw.Al2O3, CaO: kw.CaO, MgO: kw.MgO, P: P, S: S, Cu: Cu });
  }
  function mat(key, name, kind, comp, price, co2, sd, msd, dri, scrap) {
    return { key, name, kind, comp, price, co2_precursor: co2 || 0.0, residual_sd: sd || {},
      metallic_sd: msd || 0.0, dri: dri || null, scrap: scrap || null,
      is_metallic: ["scrap", "pig", "dri", "hbi"].includes(kind) };
  }
  function scrapMat(key, name, price, sd, msd, kw) { return mat(key, name, "scrap", scrapComp(kw), price, 0.0, sd, msd, null, kw); }
  function driMat(key, name, kind, price, co2, kw) { return mat(key, name, kind, driComp(kw), price, co2, {}, 0.0, kw, null); }

  function defaultLibrary() {
    const lib = [
      scrapMat("hms", "HMS 1&2 80:20", 372.0, { Cu: 0.05, Sn: 0.005, Ni: 0.025, Cr: 0.03, Mo: 0.007 }, 0.015,
        { metallic: 0.930, rust: 0.040, dirt: 0.025, C: 0.20, Si: 0.15, Mn: 0.55, P: 0.020, S: 0.030, Cu: 0.22, Sn: 0.018, Ni: 0.09, Cr: 0.10, Mo: 0.020 }),
      scrapMat("shred", "Shredded (E40)", 385.0, { Cu: 0.04, Sn: 0.004, Ni: 0.02, Cr: 0.025, Mo: 0.005 }, 0.010,
        { metallic: 0.955, rust: 0.020, dirt: 0.020, C: 0.12, Si: 0.08, Mn: 0.40, P: 0.015, S: 0.020, Cu: 0.20, Sn: 0.015, Ni: 0.08, Cr: 0.09, Mo: 0.015 }),
      scrapMat("bush", "Busheling / new production", 415.0, { Cu: 0.01, Sn: 0.0015, Ni: 0.01, Cr: 0.01, Mo: 0.003 }, 0.006,
        { metallic: 0.985, rust: 0.010, dirt: 0.005, C: 0.06, Si: 0.02, Mn: 0.25, P: 0.012, S: 0.012, Cu: 0.04, Sn: 0.004, Ni: 0.03, Cr: 0.04, Mo: 0.008 }),
      scrapMat("ps", "Plate & structural (E3)", 392.0, { Cu: 0.04, Sn: 0.003, Ni: 0.02, Cr: 0.02, Mo: 0.006 }, 0.010,
        { metallic: 0.945, rust: 0.035, dirt: 0.020, C: 0.18, Si: 0.20, Mn: 0.80, P: 0.018, S: 0.020, Cu: 0.18, Sn: 0.010, Ni: 0.08, Cr: 0.08, Mo: 0.020 }),
      scrapMat("rebar", "Rebar & merchant (EHRB)", 360.0, { Cu: 0.06, Sn: 0.006, Ni: 0.03, Cr: 0.03, Mo: 0.008 }, 0.012,
        { metallic: 0.945, rust: 0.035, dirt: 0.020, C: 0.25, Si: 0.20, Mn: 0.70, P: 0.025, S: 0.025, Cu: 0.35, Sn: 0.025, Ni: 0.12, Cr: 0.12, Mo: 0.030 }),
      scrapMat("turn", "Turnings (E5M)", 300.0, { Cu: 0.07, Sn: 0.007, Ni: 0.06, Cr: 0.08, Mo: 0.015 }, 0.020,
        { metallic: 0.920, rust: 0.050, dirt: 0.010, oil_C: 0.020, C: 0.35, Si: 0.20, Mn: 0.70, P: 0.025, S: 0.040, Cu: 0.30, Sn: 0.025, Ni: 0.20, Cr: 0.30, Mo: 0.050 }),
      scrapMat("local", "Domestic mixed scrap", 260.0, { Cu: 0.08, Sn: 0.008, Ni: 0.03, Cr: 0.04, Mo: 0.008 }, 0.020,
        { metallic: 0.925, rust: 0.040, dirt: 0.030, C: 0.20, Si: 0.15, Mn: 0.50, P: 0.025, S: 0.035, Cu: 0.28, Sn: 0.022, Ni: 0.10, Cr: 0.12, Mo: 0.020 }),
      mat("pig", "Pig iron (cold)", "pig",
        norm({ C: 0.043, Si: 0.006, Mn: 0.004, P: 0.0010, S: 0.0003, Cu: 0.00005, Sn: 0.00001, Ni: 0.0001, Cr: 0.0002,
          Fe: 1 - 0.043 - 0.006 - 0.004 - 0.001 - 0.0003 - 0.00005 - 0.00001 - 0.0001 - 0.0002 }),
        400.0, 1.90, {}, 0.0),
      driMat("hbi", "HBI", "hbi", 330.0, 0.60, { met: 0.935, C: 0.012, SiO2: 0.020, Al2O3: 0.009, CaO: 0.006, MgO: 0.003, P: 0.0003 }),
      driMat("dri", "DRI (gas-based)", "dri", 250.0, 0.60, { met: 0.930, C: 0.020, SiO2: 0.028, Al2O3: 0.012, CaO: 0.007, MgO: 0.003, P: 0.0005 }),
      mat("coal", "Charge carbon", "coal", norm({ Ccoal: 0.86, SiO2: 0.07, Al2O3: 0.04, CaO: 0.02, MgO: 0.01 }), 280.0),
      mat("injc", "Injection carbon", "injc", norm({ Ccoal: 0.88, SiO2: 0.06, Al2O3: 0.04, CaO: 0.01, MgO: 0.01 }), 320.0),
      mat("lime", "Burnt lime", "lime", norm({ CaO: 0.95, MgO: 0.02, SiO2: 0.02, Al2O3: 0.01 }), 120.0),
      mat("dolo", "Burnt dolomite", "dolo", norm({ CaO: 0.57, MgO: 0.39, SiO2: 0.02, Al2O3: 0.02 }), 130.0),
    ];
    const out = {};
    for (const m of lib) out[m.key] = m;
    return out;
  }

  const GRADES = {
    rebar: { name: "Rebar billet", Cu: 0.40, Sn: 0.040, Ni: 0.30, Cr: 0.30, Mo: 0.10 },
    wire: { name: "Wire rod (drawing)", Cu: 0.20, Sn: 0.020, Ni: 0.15, Cr: 0.15, Mo: 0.05 },
    flat: { name: "Flat (deep drawing)", Cu: 0.10, Sn: 0.012, Ni: 0.08, Cr: 0.08, Mo: 0.03 },
  };

  function cloneMat(m) { return JSON.parse(JSON.stringify(m)); }
  function withDriParams(m, changes) {
    const n = cloneMat(m);
    Object.assign(n.dri, changes);
    n.comp = driComp(n.dri);
    return n;
  }
  function withScrapParams(m, changes) {
    const n = cloneMat(m);
    Object.assign(n.scrap, changes);
    n.comp = scrapComp(n.scrap);
    return n;
  }

  function expectedYield(m) {
    const c = m.comp;
    const g = (k) => c[k] || 0.0;
    if (m.kind === "scrap") {
      let met = 0.0;
      for (const k of METAL) met += g(k);
      met = met - g("C") - g("Si");
      return met * 0.975;
    }
    if (m.kind === "pig") return (1.0 - c.C - c.Si - 0.7 * c.Mn) * 0.975;
    if (m.kind === "dri" || m.kind === "hbi") {
      const fe_in_feo = c.FeO / FEO_PER_FE;
      const reducible = Math.min(fe_in_feo, c.C / M.C * M.Fe * 0.95);
      return (c.Fe + 0.9 * reducible + 0.3 * (fe_in_feo - reducible)) * 0.985;
    }
    return 0.0;
  }

  // seeded RNG for Monte Carlo (mulberry32 + Box-Muller)
  function makeRng(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let spare = null;
    const gauss = (mu, sd) => {
      if (spare !== null) { const s = spare; spare = null; return mu + sd * s; }
      let u = 0, v = 0;
      while (u === 0) u = next();
      v = next();
      const r = Math.sqrt(-2.0 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return mu + sd * r * Math.cos(2 * Math.PI * v);
    };
    return { next, gauss };
  }
  function tnorm(rng, mu, sd, lo, hi) {
    if (sd <= 0) return mu;
    for (let i = 0; i < 50; i++) { const x = rng.gauss(mu, sd); if (x >= lo && x <= hi) return x; }
    return Math.min(Math.max(mu, lo), hi);
  }
  function sampleMaterial(m, rng, driSd) {
    if (m.scrap) {
      const kw = Object.assign({}, m.scrap);
      for (const [el, sd] of Object.entries(m.residual_sd)) kw[el] = tnorm(rng, kw[el], sd, 0.0, 3.0 * kw[el] + 3 * sd);
      const m0 = kw.metallic;
      const m1 = tnorm(rng, m0, m.metallic_sd, m0 - 0.06, Math.min(0.995, m0 + 0.04));
      const nonmet = kw.rust + kw.dirt + (kw.oil_C || 0.0);
      const scale = nonmet > 0 ? (1.0 - m1) / nonmet : 1.0;
      kw.metallic = m1; kw.rust *= scale; kw.dirt *= scale;
      if (kw.oil_C) kw.oil_C *= scale;
      const n = cloneMat(m); n.scrap = kw; n.comp = scrapComp(kw); return n;
    }
    if (m.dri) {
      const sd = driSd || { met: 0.008, C: 0.0025, gangue: 0.08 };
      const kw = Object.assign({}, m.dri);
      kw.met = tnorm(rng, kw.met, sd.met, 0.85, 0.97);
      kw.C = tnorm(rng, kw.C, sd.C, 0.002, 0.05);
      const g = tnorm(rng, 1.0, sd.gangue, 0.7, 1.3);
      for (const k of ["SiO2", "Al2O3", "CaO", "MgO"]) kw[k] *= g;
      const n = cloneMat(m); n.dri = kw; n.comp = driComp(kw); return n;
    }
    return m;
  }

  // ------------------------------------------------------------------ config
  function Furnace(o) {
    return Object.assign({
      tap_t: 150.0, heel_t: 25.0, P_max_MW: 120.0, P_min_MW: 15.0, eta_el: 0.92,
      eta_arc_cov: 0.92, eta_arc_open: 0.55, eta_arc_foam: 0.90, P_wall_on_MW: 4.0,
      P_wall_off_MW: 1.8, P_roof_open_MW: 6.0, air_on_Nm3_min: 120.0, air_off_Nm3_min: 30.0,
      T_offgas_C: 1300.0, eta_fb_melt: 0.45, eta_fb_flat: 0.25, r_pc: 0.20, eta_O2: 0.92,
      dust_frac: 0.005, electrode_kg_MWh: 4.0, slag_max_frac: 0.08,
    }, o || {});
  }
  function scaled(f, tap_t) {
    const g = Object.assign({}, f);
    const s = Math.pow(tap_t / f.tap_t, 2.0 / 3.0);
    g.tap_t = tap_t;
    for (const k of ["P_wall_on_MW", "P_wall_off_MW", "P_roof_open_MW", "air_on_Nm3_min", "air_off_Nm3_min"]) g[k] = f[k] * s;
    return g;
  }
  function Practice(o) {
    return Object.assign({
      mix: { hms: 0.55, shred: 0.25, ps: 0.10, bush: 0.05, pig: 0.05 },
      bucket_split: [0.6, 0.4], dri_T_C: 25.0, dri_feed_kg_min_MW: 30.0, dri_feed_T_set_C: 1570.0,
      O2_Nm3_min: 160.0, C_inj_kg_min: 40.0, C_inj_max_kg_t: 18.0, coal_kg_t: 10.0,
      coal_dissolve: 0.6, NG_Nm3_min: 40.0, burner_min: 8.0, B2_target: 2.0, MgO_target_pct: 7.0,
      lime_min_kg_t: 25.0, T_tap_C: 1630.0, C_aim_pct: 0.08, t_charge_min: 2.5, t_bore_min: 3.0,
      t_tap_min: 3.0, t_turnaround_min: 5.0, next_bucket_frac: 0.30, grade: "rebar",
    }, o || {});
  }
  function Environment(o) {
    const e = Object.assign({ clock_start_h: 8.0, cap_MW: 1.0e9, windows: [], price: new Array(24).fill(75.0), grid_ef: 0.42 }, o || {});
    e.cap_at = function (t_s) {
      const h = (this.clock_start_h + t_s / 3600.0) % 24.0;
      let cap = this.cap_MW;
      for (const w of this.windows) {
        const a = w[0], b = w[1], c = w[2];
        const inside = a <= b ? (a <= h && h < b) : (h >= a || h < b);
        if (inside && c < cap) cap = c;
      }
      return cap;
    };
    e.price_at = function (t_s) {
      const h = Math.floor((this.clock_start_h + t_s / 3600.0) % 24.0);
      return this.price[h];
    };
    return e;
  }
  function Economics(o) {
    return Object.assign({ O2_per_Nm3: 0.06, NG_per_Nm3: 0.30, electrode_per_t: 4500.0, steel_price: 560.0, co2_price: 0.0, price_override: {} }, o || {});
  }
  const TR_PRICE = [62, 58, 55, 54, 55, 60, 72, 84, 86, 78, 64, 52, 46, 45, 50, 60, 78, 104, 118, 112, 96, 84, 74, 66];
  function preset(market) {
    if (market === "turkey") {
      return [Furnace(), Practice(), Environment({ price: TR_PRICE.slice(), grid_ef: 0.42, cap_MW: 1.0e9 }),
        Economics({ steel_price: 560.0, NG_per_Nm3: 0.35, co2_price: 0.0 })];
    }
    if (market === "iran") {
      const fur = scaled(Furnace({ heel_t: 40.0, P_max_MW: 140.0 }), 180.0);
      fur.heel_t = 40.0;
      const pr = Practice({ mix: { dri: 0.85, local: 0.15 }, bucket_split: [1.0], dri_T_C: 25.0,
        O2_Nm3_min: 110.0, C_inj_kg_min: 40.0, coal_kg_t: 0.0, NG_Nm3_min: 30.0, burner_min: 5.0,
        B2_target: 1.9, lime_min_kg_t: 20.0, T_tap_C: 1640.0, C_aim_pct: 0.06, next_bucket_frac: 0.3 });
      return [fur, pr, Environment({ price: new Array(24).fill(20.0), grid_ef: 0.60, cap_MW: 1.0e9 }),
        Economics({ steel_price: 470.0, NG_per_Nm3: 0.05, O2_per_Nm3: 0.04, price_override: { dri: 250.0, local: 260.0 } })];
    }
    throw new Error("unknown market " + market);
  }

  // ------------------------------------------------------------------ plan
  function oxideSources(lib, charge, inj_kg) {
    const ox = { SiO2: 0.0, Al2O3: 0.0, CaO: 0.0, MgO: 0.0, MnO: 0.0 };
    for (const [key, kg] of Object.entries(charge)) {
      const c = lib[key].comp;
      for (const k of ["SiO2", "Al2O3", "CaO", "MgO"]) ox[k] += kg * (c[k] || 0.0);
      ox.SiO2 += kg * (c.Si || 0.0) * M.SiO2 / M.Si;
      ox.MnO += kg * (c.Mn || 0.0) * 0.75 * M.MnO / M.Mn;
    }
    const inj = lib.injc.comp;
    for (const k of ["SiO2", "Al2O3", "CaO", "MgO"]) ox[k] += inj_kg * (inj[k] || 0.0);
    return ox;
  }
  function fluxRequirement(lib, charge, inj_kg, B2, MgO_pct, FeO_frac) {
    FeO_frac = FeO_frac === undefined ? 0.30 : FeO_frac;
    const ox = oxideSources(lib, charge, inj_kg);
    const L = lib.lime.comp, D = lib.dolo.comp;
    const g = (o, k) => o[k] || 0;
    let lime = 0.0, dolo = 0.0, W = 0.0;
    for (let i = 0; i < 40; i++) {
      const S = ox.SiO2 + g(L, "SiO2") * lime + g(D, "SiO2") * dolo;
      lime = Math.max(0.0, (B2 * S - ox.CaO - D.CaO * dolo) / L.CaO);
      W = (S + ox.Al2O3 + g(L, "Al2O3") * lime + g(D, "Al2O3") * dolo
        + ox.CaO + L.CaO * lime + D.CaO * dolo
        + ox.MgO + g(L, "MgO") * lime + D.MgO * dolo + ox.MnO) / (1.0 - FeO_frac);
      dolo = Math.max(0.0, (MgO_pct / 100.0 * W - ox.MgO - g(L, "MgO") * lime) / D.MgO);
    }
    return [lime, dolo, W];
  }
  function makePlan(furnace, practice, lib) {
    const tap_kg = furnace.tap_t * 1000.0;
    let mix = {};
    for (const [k, v] of Object.entries(practice.mix)) if (v > 0) mix[k] = v;
    let s = 0.0;
    for (const v of Object.values(mix)) s += v;
    const mix2 = {};
    for (const [k, v] of Object.entries(mix)) mix2[k] = v / s;
    mix = mix2;
    let y = 0.0;
    for (const [k, f] of Object.entries(mix)) y += f * expectedYield(lib[k]);
    const total = tap_kg / y;
    const charge = {};
    for (const [k, f] of Object.entries(mix)) charge[k] = f * total;
    let dri_key = null;
    for (const k of Object.keys(charge)) if (lib[k].kind === "dri") { dri_key = k; break; }
    const dri_kg = dri_key ? charge[dri_key] : 0.0;
    const bucket_mat = {};
    for (const [k, v] of Object.entries(charge)) if (k !== dri_key) bucket_mat[k] = v;
    let split = Object.keys(bucket_mat).length ? practice.bucket_split.filter((x) => x > 0) : [];
    let ssum = 0.0;
    for (const x of split) ssum += x;
    if (!ssum) ssum = 1.0;
    split = split.map((x) => x / ssum);
    const inj_est = 0.5 * practice.C_inj_max_kg_t * furnace.tap_t;
    let [lime, dolo, W] = fluxRequirement(lib, charge, inj_est, practice.B2_target, practice.MgO_target_pct);
    lime = Math.max(lime, practice.lime_min_kg_t * furnace.tap_t);
    const coal = split.length ? practice.coal_kg_t * furnace.tap_t : 0.0;
    let met_total = 0.0;
    for (const v of Object.values(charge)) met_total += v;
    let bm = 0.0;
    for (const v of Object.values(bucket_mat)) bm += v;
    const bucket_share = met_total ? bm / met_total : 0.0;
    const buckets = [];
    for (const frac of split) {
      const b = {};
      for (const [k, v] of Object.entries(bucket_mat)) b[k] = v * frac;
      if (coal) b.coal = coal * frac;
      b.lime = lime * bucket_share * frac;
      b.dolo = dolo * bucket_share * frac;
      buckets.push(b);
    }
    const heel = { C: practice.C_aim_pct, Si: 0.0, Mn: 0.08, P: 0.010, S: 0.025 };
    for (const el of ["Cu", "Ni", "Mo", "Sn", "Cr"]) {
      let kg = 0.0;
      for (const [k, v] of Object.entries(charge)) kg += v * (lib[k].comp[el] || 0.0);
      heel[el] = 100.0 * kg / tap_kg * (el === "Cr" ? 0.6 : 1.0);
    }
    let hs = 0.0;
    for (const v of Object.values(heel)) hs += v;
    heel.Fe = 100.0 - hs;
    return { charge, buckets, dri_key, dri_kg, dri_lime_kg: lime * (1 - bucket_share),
      dri_dolo_kg: dolo * (1 - bucket_share), lime_kg: lime, dolo_kg: dolo, coal_kg: coal,
      expected_tap_kg: tap_kg, heel_pct: heel, slag_estimate_kg: W };
  }

  // ------------------------------------------------------------------ model
  const SLAG = ["FeO", "SiO2", "CaO", "MgO", "Al2O3", "MnO", "P2O5", "Cr2O3"];
  const SLAGS = SLAG.concat(["S_slag"]);
  const LIQ = METAL.concat(SLAG, ["S_slag"]);
  const SOL = METAL.concat(OXIDES, ["Ccoal"]);
  const SLAG_SET = new Set(SLAG), OX_SET = new Set(OXIDES);
  const K = {
    tau_ls: 60.0, dT_sh: 30.0, inj_red: 0.70, inj_dis: 0.15, insitu: 0.95, C_eq: 0.02, C_crit: 0.20,
    eta_dc: 0.95, tau_foam: 45.0, k_Mn: 2.0, k_Cr: 0.32, L_S: 4.0, tau_eq: 120.0, tau_coal: 180.0,
    slag_heel: 0.01, dust_s: 2400.0, small_solid: 500.0, beta_arc: 0.6, FeO_set: 32.0, C_tol: 0.03,
    P_approach: 0.3, O2_bore: 0.5, O2_early: 0.8, FeO_max: 50.0, Cinj_xs: 0.85,
  };

  function h_l(sp, T) {
    if (SLAG_SET.has(sp)) {
      const h = H_oxide(sp, T, true);
      return sp === "FeO" ? h : h + L_SLAG * M[sp];
    }
    if (sp === "S_slag") return H_metal("S", T, true);
    return H_metal(sp, T, true);
  }
  function cp_l(sp, T) {
    if (SLAG_SET.has(sp)) return Cp_oxide(sp, T, true);
    if (sp === "S_slag") return Cp_metal("S", T, true);
    return Cp_metal(sp, T, true);
  }
  function h_s(sp, T) {
    if (OX_SET.has(sp)) return H_oxide(sp, T, false);
    if (sp === "Ccoal") return tableH("Cgr", T);
    return H_metal(sp, T, false);
  }
  function cp_s(sp, T) {
    if (OX_SET.has(sp)) return Cp_oxide(sp, T, false);
    if (sp === "Ccoal") return tableCp("Cgr", T);
    return Cp_metal(sp, T, false);
  }
  const H_REF = {};
  for (const sp of METAL) H_REF[sp] = H_metal(sp, T_REF, false);
  for (const sp of SLAG) H_REF[sp] = DHF[sp];
  H_REF.S_slag = H_metal("S", T_REF, false);
  H_REF.Ccoal = 0.0;

  function zoneH(n, keys, T, hf) {
    let s = 0.0;
    for (const sp of keys) { const v = n[sp]; if (v > 0.0) s += v * hf(sp, T); }
    return s;
  }
  function zoneCp(n, keys, T, cf) {
    let s = 0.0;
    for (const sp of keys) { const v = n[sp]; if (v > 0.0) s += v * cf(sp, T); }
    return s;
  }
  function solveT(n, keys, E, T0, hf, cf) {
    let T = T0;
    for (let it = 0; it < 60; it++) {
      let H = 0.0, C = 0.0;
      for (const sp of keys) {
        const v = n[sp];
        if (v > 0.0) { H += v * hf(sp, T); C += v * cf(sp, T); }
      }
      if (C <= 0.0) return T0;
      let dT = (E - H) / C;
      if (dT > 150.0) dT = 150.0; else if (dT < -150.0) dT = -150.0;
      T += dT;
      if (T < 250.0) T = 250.0;
      if (-1e-7 < dT && dT < 1e-7) break;
    }
    return T;
  }
  function mass(n, keys) {
    let s = 0.0;
    for (const sp of keys) s += n[sp] * (sp === "S_slag" ? M.S : M[sp]);
    return s;
  }
  const LEDGER = ["el_in", "el_loss", "cool_arc", "cool_wall", "E_in", "ref_in", "E_out", "ref_out",
    "steel_abs", "steel_ref", "slag_abs", "slag_ref", "gas_abs", "gas_ref", "dust_abs", "dust_ref",
    "offgas_extra", "q_C", "q_Fe", "q_red", "q_ox", "q_burner"];
  const LOG = ["t_min", "phase", "P_MW", "cap_MW", "price", "T_C", "Ts_C", "solid_t", "metal_t",
    "slag_t", "C_pct", "FeO_pct", "foam", "eta_arc", "O2", "Cinj", "NG", "DRI_kg_min",
    "kWh_t", "cost", "CO2_kg", "outage"];

  class HeatSim {
    constructor(furnace, practice, env, econ, opts) {
      opts = opts || {};
      this.f = furnace; this.p = practice; this.env = env; this.eco = econ;
      this.lib = opts.lib || defaultLibrary();
      this.plan = opts.plan || makePlan(furnace, practice, this.lib);
      this.dt = opts.dt || 5.0;
      this.log_every = Math.max(1, Math.round((opts.log_dt || 10.0) / this.dt));
      this.max_s = (opts.max_min || 300.0) * 60.0;
      this.T_og = furnace.T_offgas_C + 273.15;
      this.T_tap = practice.T_tap_C + 273.15;
      this.t = 0.0; this.nstep = 0;
      this.nl = {}; for (const sp of LIQ) this.nl[sp] = 0.0;
      this.ns = {}; for (const sp of SOL) this.ns[sp] = 0.0;
      this.Es = 0.0; this.Ts = T_REF;
      this.L = {}; for (const k of LEDGER) this.L[k] = 0.0;
      this.cost = { metallics: 0.0, fluxes: 0.0, carbon: 0.0, electricity: 0.0, oxygen: 0.0, gas: 0.0, electrodes: 0.0 };
      this.cum = { MWh: 0.0, O2_lance: 0.0, O2_burner: 0.0, NG: 0.0, Cinj: 0.0, electrode: 0.0, dust: 0.0,
        slag_out: 0.0, CO_mol: 0.0, CO2_mol: 0.0, dri_fed: 0.0, lime: 0.0, dolo: 0.0, coal: 0.0,
        outage_s: 0.0, power_on_s: 0.0 };
      this.charged = {}; this.mol_in = {}; this.mol_out = {};
      const heel_kg = furnace.heel_t * 1000.0;
      for (const [sp, pct] of Object.entries(this.plan.heel_pct)) this.nl[sp] += heel_kg * pct / 100.0 / M[sp];
      const slag0 = K.slag_heel * furnace.tap_t * 1000.0;
      for (const [sp, w] of [["FeO", 0.30], ["CaO", 0.35], ["SiO2", 0.15], ["MgO", 0.10], ["Al2O3", 0.06], ["MnO", 0.04]]) {
        this.nl[sp] += slag0 * w / M[sp];
      }
      this.Tl = this.T_tap - 40.0;
      this.El = zoneH(this.nl, LIQ, this.Tl, h_l);
      this.E0 = this.El;
      this.ref0 = this._refStorage();
      this.buckets = this.plan.buckets.slice();
      this.k = 0; this.bucket_mass = 0.0;
      this.dri_left = this.plan.dri_kg;
      this.coal_pool = 0.0; this.foam = 0.0; this.eta_arc = 0.0; this.burner_left = 0.0;
      this.phase = this.buckets.length ? "charge" : "bore";
      this.timer = this.buckets.length ? practice.t_charge_min * 60.0 : 60.0;
      this.feeding = false; this.flags = []; this.tap = null;
      this.log = {}; for (const k of LOG) this.log[k] = [];
      let mc = 0.0; for (const v of Object.values(this.plan.charge)) mc += v;
      this.met_charge_kg = mc;
      this.last = {};
      this.events = [];
      this.mol0 = this.storageMol();
    }
    _price(key) { const o = this.eco.price_override; return (key in o) ? o[key] : this.lib[key].price; }
    _refStorage() {
      let a = 0.0; for (const sp of LIQ) a += this.nl[sp] * H_REF[sp];
      let b = 0.0; for (const sp of SOL) b += this.ns[sp] * H_REF[sp];
      return a + b;
    }
    storageMol() {
      const out = {};
      for (const sp of LIQ) out[sp] = (out[sp] || 0.0) + this.nl[sp];
      for (const sp of SOL) out[sp] = (out[sp] || 0.0) + this.ns[sp];
      out.Ccoal = (out.Ccoal || 0.0) + this.coal_pool;
      return out;
    }
    _flag(name) { if (!this.flags.includes(name)) { this.flags.push(name); this.events.push({ t: this.t, kind: "flag", name }); } }
    _bookMaterial(key, kg) {
      this.charged[key] = (this.charged[key] || 0.0) + kg;
      const kind = this.lib[key].kind;
      const c = kg / 1000.0 * this._price(key);
      if (kind === "lime" || kind === "dolo") { this.cost.fluxes += c; this.cum[kind] += kg; }
      else if (kind === "coal" || kind === "injc") this.cost.carbon += c;
      else this.cost.metallics += c;
    }
    _count(book, sp, n) { book[sp] = (book[sp] || 0.0) + n; }
    _addLiq(sp, n, T) {
      this._count(this.mol_in, sp, n);
      const e = n * h_s(sp, T);
      this.nl[sp] += n; this.El += e; this.L.E_in += e; this.L.ref_in += n * H_REF[sp];
    }
    _addSol(sp, n, T) {
      this._count(this.mol_in, sp, n);
      const e = n * h_s(sp, T);
      this.ns[sp] += n; this.Es += e; this.L.E_in += e; this.L.ref_in += n * H_REF[sp];
    }
    bathPct(sp) { const mm = mass(this.nl, METAL); return mm > 0 ? 100.0 * this.nl[sp] * M[sp] / mm : 0.0; }
    slagPct(sp) { const ms = mass(this.nl, SLAGS); return ms > 0 ? 100.0 * this.nl[sp] * M[sp] / ms : 0.0; }
    _liquidus() { return liquidus_K(this.bathPct("C"), this.bathPct("Si"), this.bathPct("Mn")); }
    _solidTm() {
      const mm = mass(this.ns, METAL);
      if (mm <= 0) return 1809.0;
      const c = 100.0 * this.ns.C * M.C / mm, si = 100.0 * this.ns.Si * M.Si / mm, mn = 100.0 * this.ns.Mn * M.Mn / mm;
      return clamp(liquidus_K(c, si, mn), 1420.0, 1809.0);
    }
    _chargeBucket() {
      const b = this.buckets[this.k];
      this.k += 1;
      let met = 0.0;
      for (const [key, kg] of Object.entries(b)) {
        if (kg <= 0) continue;
        const m = this.lib[key];
        this._bookMaterial(key, kg);
        if (m.kind === "lime" || m.kind === "dolo") {
          for (const [sp, w] of Object.entries(m.comp)) this._addSol(sp, kg * w / M[sp], T_REF);
          continue;
        }
        if (m.kind === "coal") {
          this.cum.coal += kg;
          for (const [sp, w] of Object.entries(m.comp)) {
            const n = kg * w / M[sp];
            if (sp === "Ccoal") {
              const nd = n * this.p.coal_dissolve;
              this._addSol("Ccoal", nd, T_REF);
              this.coal_pool += n - nd;
              this._count(this.mol_in, "Ccoal", n - nd);
            } else this._addSol(sp, n, T_REF);
          }
          continue;
        }
        met += kg;
        for (const [sp, w] of Object.entries(m.comp)) this._addSol(sp, kg * w / M[sp], T_REF);
      }
      this.bucket_mass = met;
      this.Ts = solveT(this.ns, SOL, this.Es, Math.min(this.Ts, 1800.0), h_s, cp_s);
      this.burner_left = this.p.burner_min * 60.0;
      this.events.push({ t: this.t, kind: "bucket", n: this.k, t_mass: met / 1000.0 });
    }
    _removeLiq(sp, n, kind) {
      this._count(this.mol_out, sp, n);
      const e = n * h_l(sp, this.Tl);
      this.nl[sp] -= n; this.El -= e;
      this.L.E_out += e; this.L.ref_out += n * H_REF[sp];
      this.L[kind + "_abs"] += e; this.L[kind + "_ref"] += n * H_REF[sp];
    }
    _doTap() {
      const mm = mass(this.nl, METAL);
      const heel = this.f.heel_t * 1000.0;
      const tap = Math.max(0.0, mm - heel);
      const ms = mass(this.nl, SLAGS);
      const chem = {}; for (const sp of METAL) chem[sp] = this.bathPct(sp);
      const slag = {}; for (const sp of SLAG) slag[sp] = this.slagPct(sp);
      this.tap = { t_min: this.t / 60.0, T_C: this.Tl - 273.15, kg: tap, chem, slag_pct: slag, slag_kg_in_furnace: ms };
      const frac = mm > 0 ? tap / mm : 0.0;
      for (const sp of METAL) { const n = this.nl[sp] * frac; if (n > 0) this._removeLiq(sp, n, "steel"); }
      for (const sp of SLAGS) { const n = this.nl[sp]; if (n > 0) this._removeLiq(sp, n, "slag"); }
      this.cum.slag_out += ms;
      if (tap < 0.5 * this.f.tap_t * 1000.0) this._flag("short_tap");
      this.events.push({ t: this.t, kind: "tap", t_mass: tap / 1000.0, T_C: this.tap.T_C });
    }
    _phaseLogic() {
      const p = this.p, ph = this.phase;
      if ((ph === "charge" || ph === "bore" || ph === "melt" || ph === "refine") && this.t >= this.max_s) {
        this._flag("timeout"); this._doTap(); this.phase = "tap"; this.timer = p.t_tap_min * 60.0; return;
      }
      if (ph === "charge") {
        if (this.timer <= 0) { this._chargeBucket(); this.phase = "bore"; this.timer = p.t_bore_min * 60.0; }
      } else if (ph === "bore") {
        if (this.timer <= 0) this.phase = "melt";
      } else if (ph === "melt") {
        const ms = mass(this.ns, SOL);
        if (this.k < this.buckets.length) {
          if (ms <= p.next_bucket_frac * this.bucket_mass) { this.phase = "charge"; this.timer = p.t_charge_min * 60.0; }
        } else if (ms <= 0.0 && this.dri_left <= 1e-9) this.phase = "refine";
      } else if (ph === "refine") {
        if (this.Tl >= this.T_tap && this.bathPct("C") <= p.C_aim_pct + K.C_tol) {
          this._doTap(); this.phase = "tap"; this.timer = p.t_tap_min * 60.0;
        }
      } else if (ph === "tap") {
        if (this.timer <= 0) { this.phase = "turnaround"; this.timer = p.t_turnaround_min * 60.0; }
      } else if (ph === "turnaround") {
        if (this.timer <= 0) this.phase = "done";
      }
    }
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
      for (const sp of SOL) {
        const v = this.ns[sp];
        if (v <= 0.0) continue;
        const dn = phi >= 1.0 ? v : v * phi;
        this.ns[sp] = phi >= 1.0 ? 0.0 : v - dn;
        if (sp === "Ccoal") { this.nl.C += dn; this.L.q_C += dn * (H_REF.Ccoal - H_REF.C); }
        else this.nl[sp] += dn;
      }
      this.El += transfer; this.Es -= transfer;
      if (phi >= 1.0) { this.Es = 0.0; this.Ts = T_REF; }
    }
    _partition(dt) {
      const nl = this.nl;
      const ms = mass(nl, SLAGS), mm = mass(nl, METAL);
      if (ms < 100.0 || mm < 1000.0) return;
      const feo = 100.0 * nl.FeO * M.FeO / ms;
      const r = 1.0 - Math.exp(-dt / K.tau_eq);
      let q = 0.0;
      let R = K.k_Mn * feo * (ms / mm) * (M.Mn / M.MnO);
      let eq = (nl.Mn + nl.MnO) / (1.0 + R);
      let d = (nl.Mn - eq) * r;
      d = d > 0 ? Math.min(d, nl.FeO) : Math.max(d, -Math.min(nl.MnO, nl.Fe));
      nl.Mn -= d; nl.MnO += d; nl.FeO -= d; nl.Fe += d;
      q += d * (H_REF.Mn + DHF.FeO - DHF.MnO - H_REF.Fe);
      R = K.k_Cr * feo * (ms / mm) * (M.Cr / M.Cr2O3);
      eq = (nl.Cr + 2.0 * nl.Cr2O3) / (1.0 + 2.0 * R);
      let x = 0.5 * (nl.Cr - eq) * r;
      x = x > 0 ? Math.min(x, nl.FeO / 3.0) : Math.max(x, -Math.min(nl.Cr2O3, nl.Fe / 3.0));
      nl.Cr -= 2 * x; nl.Cr2O3 += x; nl.FeO -= 3 * x; nl.Fe += 3 * x;
      q += x * (2 * H_REF.Cr + 3 * DHF.FeO - DHF.Cr2O3 - 3 * H_REF.Fe);
      const cao = 100.0 * nl.CaO * M.CaO / ms;
      const fet = Math.max(feo * M.Fe / M.FeO, 0.5);
      const LP = K.P_approach * Math.pow(10.0, 22350.0 / this.Tl + 0.08 * cao + 2.5 * Math.log10(fet) - 16.0);
      eq = (nl.P + 2.0 * nl.P2O5) / (1.0 + LP * ms / mm);
      x = 0.5 * (nl.P - eq) * r;
      x = x > 0 ? Math.min(x, nl.FeO / 5.0) : Math.max(x, -Math.min(nl.P2O5, nl.Fe / 5.0));
      nl.P -= 2 * x; nl.P2O5 += x; nl.FeO -= 5 * x; nl.Fe += 5 * x;
      q += x * (2 * H_REF.P + 5 * DHF.FeO - DHF.P2O5 - 5 * H_REF.Fe);
      eq = (nl.S + nl.S_slag) / (1.0 + K.L_S * ms / mm);
      d = (nl.S - eq) * r;
      nl.S -= d; nl.S_slag += d;
      this.L.q_ox += q;
    }
    _overflow() {
      const ms = mass(this.nl, SLAGS);
      const cap = this.f.slag_max_frac * this.f.tap_t * 1000.0;
      if (ms > cap && ms > 0) {
        const frac = (ms - cap) / ms;
        for (const sp of SLAGS) { const n = this.nl[sp] * frac; if (n > 0) this._removeLiq(sp, n, "slag"); }
        this.cum.slag_out += ms - cap;
      }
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
      if (!(this.phase === "tap" || this.phase === "turnaround" || this.phase === "done")) this._flag("bath_freezing");
    }

    step() {
      const f = this.f, p = this.p, dt = this.dt, L = this.L;
      const t = this.t;
      const cap = this.env.cap_at(t);
      const price = this.env.price_at(t);
      const Tog = this.T_og;
      this._phaseLogic();
      const ph = this.phase;
      const nl = this.nl;

      let m_met = mass(nl, METAL);
      let m_slag = mass(nl, SLAGS);
      let m_sol = mass(this.ns, SOL);
      const liquid = m_met > 500.0;
      const xs = (m_sol + m_met) > 0 ? m_sol / (m_sol + m_met) : 0.0;
      const shield = clamp(1.5 * xs, 0.0, 1.0);
      const c_pct = liquid ? 100.0 * nl.C * M.C / m_met : 0.0;
      let feo_pct = m_slag > 1.0 ? 100.0 * nl.FeO * M.FeO / m_slag : 0.0;
      const T_liq = liquid ? this._liquidus() : 1809.0;

      let req;
      if (ph === "charge" || ph === "tap" || ph === "turnaround" || ph === "done") req = 0.0;
      else if (ph === "bore") req = 0.7;
      else if (ph === "melt") req = 1.0;
      else {
        const excess_C = Math.max(0.0, c_pct - (p.C_aim_pct + K.C_tol));
        const d = this.T_tap - Math.min(40.0, 250.0 * excess_C) - this.Tl;
        req = d > 30.0 ? 1.0 : (d > 0 ? 0.3 + 0.7 * d / 30.0 : 0.0);
      }
      let P = Math.min(req * f.P_max_MW, cap);
      if (P < f.P_min_MW) P = 0.0;
      const on = P > 0.0;
      const outage = req > 0.0 && cap < f.P_min_MW;
      if (outage) this.cum.outage_s += dt;

      const avail = cap >= f.P_min_MW;
      let O2 = 0.0;
      if (avail && liquid && (ph === "bore" || ph === "melt" || ph === "refine")) {
        const feo_f = (clamp((K.FeO_max - feo_pct) / 10.0, 0.3, 1.0)
          * clamp(Math.min(cap, f.P_max_MW) / f.P_max_MW, 0.5, 1.0));
        if (ph === "refine") O2 = c_pct > p.C_aim_pct ? p.O2_Nm3_min * feo_f : 0.0;
        else {
          const base = ph === "bore" ? K.O2_bore : (xs > 0.6 ? K.O2_early : 1.0);
          O2 = p.O2_Nm3_min * base * feo_f;
        }
      }
      let Cinj = 0.0;
      if (avail && liquid && (ph === "melt" || ph === "refine") && xs < K.Cinj_xs && feo_pct > 18.0
        && this.cum.Cinj < p.C_inj_max_kg_t * f.tap_t) {
        Cinj = p.C_inj_kg_min * clamp(1.0 + (feo_pct - K.FeO_set) / 8.0, 0.25, 2.0);
      }
      const NG = (on && this.burner_left > 0 && m_sol > 0.3 * this.bucket_mass && m_sol > 0) ? p.NG_Nm3_min : 0.0;
      let feed = 0.0;
      if (on && ph === "melt" && this.dri_left > 0 && this.k >= this.buckets.length
        && (!this.buckets.length || m_sol <= 0.5 * this.bucket_mass) && this.Tl >= T_liq + 15.0) {
        const g = clamp(1.0 + (this.Tl - (p.dri_feed_T_set_C + 273.15)) / 40.0, 0.2, 1.5);
        feed = Math.min(this.dri_left, p.dri_feed_kg_min_MW / 60.0 * P * g * dt);
      }
      this.feeding = feed > 0;
      const air = on ? f.air_on_Nm3_min : f.air_off_Nm3_min;

      const E_el = P * dt * 1000.0;
      const Q_arc = f.eta_el * E_el;
      const eta_arc = shield * f.eta_arc_cov + (1.0 - shield) * (f.eta_arc_open + (f.eta_arc_foam - f.eta_arc_open) * this.foam);
      this.eta_arc = eta_arc;
      const Q_arc_c = eta_arc * Q_arc;
      L.el_in += E_el; L.el_loss += E_el - Q_arc; L.cool_arc += Q_arc - Q_arc_c;
      let Qs, Ql;
      if (!liquid) { Qs = Q_arc_c; Ql = 0.0; }
      else {
        const fs = m_sol > 0 ? clamp(1.1 * xs, 0.0, 0.85) : 0.0;
        Qs = fs * Q_arc_c; Ql = (1.0 - fs) * Q_arc_c;
      }
      let Qd = K.beta_arc * Qs;
      Qs -= Qd;

      let CO_b = 0.0, fbC = 0.0, O2_pool = 0.0, eCO;
      if (liquid) {
        const nO2 = O2 * dt / 60.0 * MOL_PER_NM3;
        let nO = 2.0 * f.eta_O2 * nO2;
        O2_pool += (1.0 - f.eta_O2) * nO2;
        let d = Math.min(nl.Si, nO / 2.0);
        nl.Si -= d; nl.SiO2 += d; nO -= 2.0 * d;
        L.q_ox += d * (H_REF.Si - DHF.SiO2);
        const eff = K.eta_dc * clamp((c_pct - K.C_eq) / (K.C_crit - K.C_eq), 0.0, 1.0);
        d = Math.min(nl.C, eff * nO);
        nl.C -= d; CO_b += d; nO -= d;
        L.q_C += d * (H_REF.C - DHF.CO);
        d = Math.min(0.5 * nl.Fe, nO);
        nl.Fe -= d; nl.FeO += d; nO -= d;
        L.q_Fe += d * (H_REF.Fe - DHF.FeO);
        O2_pool += nO / 2.0;
        if (Cinj > 0) {
          const kg = Cinj * dt / 60.0;
          const m = this.lib.injc;
          this._bookMaterial("injc", kg);
          this.cum.Cinj += kg;
          const nC = kg * m.comp.Ccoal / M.C;
          this._count(this.mol_in, "Ccoal", nC);
          for (const [sp, w] of Object.entries(m.comp)) if (sp !== "Ccoal") this._addLiq(sp, kg * w / M[sp], T_REF);
          const red = Math.min(K.inj_red * nC, nl.FeO);
          const dis = K.inj_dis * nC;
          nl.FeO -= red; nl.Fe += red; CO_b += red;
          L.q_red += red * (DHF.FeO + H_REF.Ccoal - H_REF.Fe - DHF.CO);
          nl.C += dis;
          L.q_C += dis * (H_REF.Ccoal - H_REF.C);
          fbC += nC - red - dis;
        }
        if (feed > 0) {
          const key = this.plan.dri_key;
          const m = this.lib[key];
          this._bookMaterial(key, feed);
          this.cum.dri_fed += feed;
          const Tdri = p.dri_T_C + 273.15;
          const nin = {};
          for (const [sp, w] of Object.entries(m.comp)) { nin[sp] = feed * w / M[sp]; this._addLiq(sp, nin[sp], Tdri); }
          const red = Math.min(K.insitu * (nin.FeO || 0.0), nin.C || 0.0);
          nl.FeO -= red; nl.C -= red; nl.Fe += red; CO_b += red;
          L.q_red += red * (DHF.FeO + H_REF.C - H_REF.Fe - DHF.CO);
          const frac = feed / this.plan.dri_kg;
          for (const [key2, tot] of [["lime", this.plan.dri_lime_kg], ["dolo", this.plan.dri_dolo_kg]]) {
            const kg = tot * frac;
            if (kg > 0) {
              this._bookMaterial(key2, kg);
              for (const [sp, w] of Object.entries(this.lib[key2].comp)) this._addLiq(sp, kg * w / M[sp], T_REF);
            }
          }
          this.dri_left -= feed;
          if (this.dri_left < 1e-6) this.dri_left = 0.0;
        }
        if (on) {
          const nd = Math.min(f.dust_frac * this.met_charge_kg * dt / K.dust_s / M.Fe, 0.001 * nl.Fe);
          this.cum.dust += nd * M.Fe;
          this._removeLiq("Fe", nd, "dust");
        }
        eCO = CO_b * H_gas("CO", Tog);
        this.El -= eCO;
      } else eCO = 0.0;

      if (on) {
        const ekg = f.electrode_kg_MWh * P * dt / 3600.0;
        this.cum.electrode += ekg;
        this.cost.electrodes += ekg / 1000.0 * this.eco.electrode_per_t;
        fbC += ekg / M.C;
        this._count(this.mol_in, "Ccoal", ekg / M.C);
      }
      if (this.coal_pool > 0) {
        const b = this.coal_pool * (1.0 - Math.exp(-dt / K.tau_coal));
        this.coal_pool -= b;
        fbC += b;
      }

      const nair = air * dt / 60.0 * MOL_PER_NM3;
      const nN2 = 0.79 * nair;
      O2_pool += 0.21 * nair;
      const nCH4 = NG * dt / 60.0 * MOL_PER_NM3;
      const H_in = eCO + nCH4 * DHF.CH4;
      L.E_in += nCH4 * DHF.CH4;
      L.ref_in += nCH4 * DHF.CH4;
      O2_pool = Math.max(0.0, O2_pool - 0.5 * fbC);
      const CO_tot = CO_b + fbC;
      L.q_C += fbC * (H_REF.Ccoal - DHF.CO);
      const npc = Math.min(f.r_pc * CO_tot, 2.0 * O2_pool);
      O2_pool -= 0.5 * npc;
      L.q_C += npc * (DHF.CO - DHF.CO2);
      L.q_burner += nCH4 * LHV_CH4;
      const nCO = CO_tot - npc;
      const nCO2 = npc + nCH4;
      const nH2O = 2.0 * nCH4;
      const H_out = (nCO * H_gas("CO", Tog) + nCO2 * H_gas("CO2", Tog) + nH2O * H_gas("H2O", Tog)
        + nN2 * H_gas("N2", Tog) + O2_pool * H_gas("O2", Tog));
      const ref_out = nCO * DHF.CO + nCO2 * DHF.CO2 + nH2O * DHF.H2O;
      const Qav = H_in - H_out;
      let Qb = 0.0;
      if (nCH4 > 0) {
        const eta_b = 0.05 + 0.75 * clamp((1300.0 - this.Ts) / 700.0, 0.0, 1.0);
        Qb = Math.min(eta_b * LHV_CH4 * nCH4, Math.max(Qav, 0.0));
      }
      const Qrem = Qav - Qb;
      const eta_fb = f.eta_fb_flat + (f.eta_fb_melt - f.eta_fb_flat) * shield;
      const Qc = Qrem > 0 ? eta_fb * Qrem : Qrem;
      const Qun = Qav - Qb - Qc;
      L.E_out += H_out + Qun; L.gas_abs += H_out + Qun;
      L.ref_out += ref_out; L.gas_ref += ref_out;
      L.offgas_extra += Qun;
      this.cum.CO_mol += nCO; this.cum.CO2_mol += nCO2;
      this._count(this.mol_in, "CH4", nCH4);
      this._count(this.mol_out, "CO", nCO);
      this._count(this.mol_out, "CO2", nCO2);
      if (m_sol > 0) {
        Qs += Qb;
        if (Qc > 0) { const sfb = clamp(1.2 * xs, 0.0, 0.9); Qs += sfb * Qc; Ql += (1.0 - sfb) * Qc; }
        else if (liquid) Ql += Qc;
        else Qs += Qc;
      } else Ql += Qb + Qc;

      const Pw = ph === "charge" ? f.P_roof_open_MW : (on ? f.P_wall_on_MW : f.P_wall_off_MW);
      const Qw = Pw * dt * 1000.0;
      L.cool_wall += Qw;
      if (liquid) Ql -= Qw; else Qs -= Qw;

      this.El += Ql;
      if (liquid) this.Tl = solveT(nl, LIQ, this.El, this.Tl, h_l, cp_l);
      m_sol = mass(this.ns, SOL);
      if (liquid && m_sol > 1.0) {
        const exc = this.Tl - (this._liquidus() + K.dT_sh);
        if (exc > 0) {
          const Cl = zoneCp(nl, LIQ, this.Tl, cp_l);
          const contact = Math.min(1.0, m_sol / (0.002 * m_met));
          const Qls = Cl / K.tau_ls * exc * dt * contact;
          this.El -= Qls;
          Qd += Qls;
        }
      }
      this._solidsUpdate(Qs, Qd);
      if (liquid) this._partition(dt);
      this._overflow();
      if (mass(nl, METAL) > 500.0) {
        this.Tl = solveT(nl, LIQ, this.El, this.Tl, h_l, cp_l);
        this._freezeCheck();
      }

      m_met = mass(nl, METAL);
      m_slag = mass(nl, SLAGS);
      feo_pct = m_slag > 1.0 ? 100.0 * nl.FeO * M.FeO / m_slag : 0.0;
      let Fs;
      if (m_met > 500.0) {
        const Gref = 0.35 * p.O2_Nm3_min * MOL_PER_NM3 / 60.0 * 2.0;
        const gF = clamp((feo_pct - 10.0) / 10.0, 0.0, 1.0) * clamp((50.0 - feo_pct) / 10.0, 0.0, 1.0);
        const gS = clamp(m_slag / (0.03 * m_met), 0.0, 1.0);
        Fs = Gref > 0 ? clamp((CO_b / dt) / Gref, 0.0, 1.0) * gF * gS : 0.0;
      } else Fs = 0.0;
      this.foam += (Fs - this.foam) * (1.0 - Math.exp(-dt / K.tau_foam));

      const mwh = P * dt / 3600.0;
      this.cum.MWh += mwh;
      this.cost.electricity += mwh * price;
      this.cum.O2_lance += O2 * dt / 60.0;
      this.cum.O2_burner += 2.0 * NG * dt / 60.0;
      this.cum.NG += NG * dt / 60.0;
      this.cost.oxygen += (O2 + 2.0 * NG) * dt / 60.0 * this.eco.O2_per_Nm3;
      this.cost.gas += NG * dt / 60.0 * this.eco.NG_per_Nm3;
      if (on) { this.cum.power_on_s += dt; if (this.burner_left > 0) this.burner_left -= dt; }
      if (ph === "charge" || ph === "bore" || ph === "tap" || ph === "turnaround") this.timer -= dt;
      this.last = { P, cap, price, O2, Cinj, NG, feed_kg_min: feed / dt * 60.0, outage, on, CO_rate: CO_b / dt };
      this.t += dt;
      this.nstep += 1;
      if (this.nstep % this.log_every === 0 || this.phase === "done") this._log();
    }
    _log() {
      const lg = this.log, la = this.last;
      const mm = mass(this.nl, METAL);
      const ph = (this.phase === "melt" && this.feeding) ? "feed" : this.phase;
      const msol = mass(this.ns, SOL);
      let costSum = 0.0; for (const v of Object.values(this.cost)) costSum += v;
      const vals = [this.t / 60.0, ph, la.P || 0.0, Math.min(la.cap === undefined ? 0.0 : la.cap, 1e4),
        la.price || 0.0, this.Tl - 273.15, msol > 0 ? this.Ts - 273.15 : null,
        msol / 1000.0, mm / 1000.0, mass(this.nl, SLAGS) / 1000.0, this.bathPct("C"),
        this.slagPct("FeO"), this.foam, this.eta_arc, la.O2 || 0.0, la.Cinj || 0.0, la.NG || 0.0,
        la.feed_kg_min || 0.0, this.cum.MWh * 1000.0 / this.f.tap_t, costSum,
        (this.cum.CO_mol + this.cum.CO2_mol) * 0.04401, !!la.outage];
      for (let i = 0; i < LOG.length; i++) lg[LOG[i]].push(vals[i]);
    }
    run() { while (this.phase !== "done") this.step(); return this.result(); }
    balance() {
      const L = this.L;
      const E_end = this.El + this.Es;
      const ref_end = this._refStorage();
      const closure = (L.el_in + L.E_in - L.E_out - L.cool_arc - L.cool_wall - L.el_loss - (E_end - this.E0));
      const chem = L.ref_in - L.ref_out - (ref_end - this.ref0);
      const q_sum = L.q_C + L.q_Fe + L.q_red + L.q_ox + L.q_burner;
      const inn = { electrical: L.el_in, chem_carbon: L.q_C, chem_iron: L.q_Fe, chem_Si_Mn_P_Cr: L.q_ox,
        burners: L.q_burner, FeO_reduction: L.q_red, hot_charge: L.E_in - L.ref_in };
      const out = { steel: L.steel_abs - L.steel_ref, slag: L.slag_abs - L.slag_ref, offgas: L.gas_abs - L.gas_ref,
        dust: L.dust_abs - L.dust_ref, cooling: L.cool_arc + L.cool_wall, electrical_losses: L.el_loss,
        heel_change: (E_end - ref_end) - (this.E0 - this.ref0) };
      const total_in = L.el_in + L.E_in;
      const r = { in: {}, out: {}, closure_rel: total_in ? closure / total_in : 0.0, hess_gap_rel: (chem - q_sum) / Math.max(1.0, Math.abs(chem)) };
      for (const [k, v] of Object.entries(inn)) r.in[k] = v / 1000.0;
      for (const [k, v] of Object.entries(out)) r.out[k] = v / 1000.0;
      return r;
    }
    result() {
      const tap = this.tap || { kg: 0.0, T_C: this.Tl - 273.15, chem: {}, slag_pct: {}, t_min: this.t / 60.0, slag_kg_in_furnace: 0.0 };
      const tap_t = Math.max(tap.kg / 1000.0, 1e-9);
      let met_t = 0.0, prec = 0.0;
      for (const [k, v] of Object.entries(this.charged)) if (this.lib[k].is_metallic) met_t += v;
      met_t /= 1000.0;
      for (const [k, v] of Object.entries(this.charged)) prec += v / 1000.0 * this.lib[k].co2_precursor;
      const direct = (this.cum.CO_mol + this.cum.CO2_mol) * 0.04401 / 1000.0;
      const indirect = this.cum.MWh * this.env.grid_ef;
      const grade = GRADES[this.p.grade] || GRADES.rebar;
      const chem = tap.chem;
      const off = RESIDUALS.filter((el) => (chem[el] || 0.0) > grade[el]);
      const slag = tap.slag_pct;
      const costs = Object.assign({}, this.cost);
      costs.carbon_price = this.eco.co2_price * (direct + prec);
      let total_cost = 0.0; for (const v of Object.values(costs)) total_cost += v;
      const bal = this.balance();
      const per_t = (mj) => mj / 3.6 / tap_t;
      const eIn = {}, eOut = {}, cost_t = {};
      for (const [k, v] of Object.entries(bal.in)) eIn[k] = per_t(v);
      for (const [k, v] of Object.entries(bal.out)) eOut[k] = per_t(v);
      for (const [k, v] of Object.entries(costs)) cost_t[k] = v / tap_t;
      return {
        tap_t, yield_pct: met_t ? 100.0 * tap_t / met_t : 0.0, tap_to_tap_min: this.t / 60.0,
        tap_time_min: tap.t_min, power_on_min: this.cum.power_on_s / 60.0, outage_min: this.cum.outage_s / 60.0,
        kWh_t: this.cum.MWh * 1000.0 / tap_t, MWh: this.cum.MWh, T_tap_C: tap.T_C, chem_pct: chem,
        slag_kg_t: this.cum.slag_out / tap_t, slag_FeO_pct: slag.FeO || 0.0,
        slag_B2: slag.SiO2 ? (slag.CaO || 0.0) / slag.SiO2 : 0.0, slag_MgO_pct: slag.MgO || 0.0,
        O2_Nm3_t: (this.cum.O2_lance + this.cum.O2_burner) / tap_t, O2_lance_Nm3_t: this.cum.O2_lance / tap_t,
        Cinj_kg_t: this.cum.Cinj / tap_t, coal_kg_t: this.cum.coal / tap_t, NG_Nm3_t: this.cum.NG / tap_t,
        lime_kg_t: this.cum.lime / tap_t, dolo_kg_t: this.cum.dolo / tap_t, electrode_kg_t: this.cum.electrode / tap_t,
        productivity_t_h: tap_t / (this.t / 3600.0),
        co2_t_t: { direct: direct / tap_t, precursors: prec / tap_t, cbam_boundary: (direct + prec) / tap_t, electricity: indirect / tap_t },
        cost_usd_t: cost_t, cost_total_usd_t: total_cost / tap_t, margin_usd_t: this.eco.steel_price - total_cost / tap_t,
        grade: this.p.grade, off_spec: off, energy_kWh_t: { in: eIn, out: eOut },
        closure_rel: bal.closure_rel, hess_gap_rel: bal.hess_gap_rel, flags: this.flags.slice(),
        charged_kg: Object.assign({}, this.charged),
      };
    }
    // live view for the twin
    state() {
      const mm = mass(this.nl, METAL), ms = mass(this.nl, SLAGS), msol = mass(this.ns, SOL);
      return { t: this.t, phase: (this.phase === "melt" && this.feeding) ? "feed" : this.phase,
        Tl_C: this.Tl - 273.15, Ts_C: this.Ts - 273.15, metal_t: mm / 1000, slag_t: ms / 1000, solid_t: msol / 1000,
        C_pct: this.bathPct("C"), FeO_pct: this.slagPct("FeO"), Cu_pct: this.bathPct("Cu"), foam: this.foam,
        eta_arc: this.eta_arc, last: this.last, cum: this.cum, cost: this.cost, dri_left_t: this.dri_left / 1000,
        dri_total_t: this.plan.dri_kg / 1000, k: this.k, nb: this.buckets.length, liquidus_C: this._liquidus() - 273.15,
        feeding: this.feeding, flags: this.flags };
    }
  }

  function percentile(xs, q) {
    const s = xs.slice().sort((a, b) => a - b);
    if (!s.length) return NaN;
    const k = (s.length - 1) * q, f = Math.floor(k), c = Math.min(f + 1, s.length - 1);
    return s[f] + (s[c] - s[f]) * (k - f);
  }
  function monteCarlo(furnace, practice, env, econ, opts) {
    opts = opts || {};
    const n = opts.n || 200, rng = makeRng(opts.seed || 1);
    const base = opts.lib || defaultLibrary();
    const plan = makePlan(furnace, practice, base);
    const rows = [];
    for (let i = 0; i < n; i++) {
      const lib_i = {};
      for (const [k, m] of Object.entries(base)) lib_i[k] = sampleMaterial(m, rng);
      rows.push(new HeatSim(furnace, practice, env, econ, { lib: lib_i, plan, log_dt: 1e9 }).run());
    }
    return rows;
  }

  return {
    M, DHF, LHV_CH4, shomateH, shomateCp, tableH, H_metal, H_oxide, liquidus_K, clamp,
    METAL, OXIDES, RESIDUALS, GRADES, K, defaultLibrary, withDriParams, withScrapParams,
    scrapComp, driComp, expectedYield, sampleMaterial, makeRng,
    Furnace, Practice, Environment, Economics, scaled, preset, makePlan, fluxRequirement,
    HeatSim, monteCarlo, percentile,
    // shared with the induction furnace model (twin/cif_model.js)
    T_REF, L_SLAG, H_gas, FEO_PER_FE, norm, mat, scrapMat, cloneMat, TR_PRICE,
    h_l, h_s, cp_l, cp_s, zoneH, zoneCp, solveT, mass, H_REF, LIQ, SOL, SLAG, SLAGS,
  };
});
