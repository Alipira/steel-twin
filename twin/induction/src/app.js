/* Induction Melt Twin: animation, trends, forecast and controls around window.CIF (cif_model.js). */
(function () {
  "use strict";
  const CIF = window.CIF;
  const $ = (id) => document.getElementById(id);
  const RM = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const mod24 = (h) => ((h % 24) + 24) % 24;

  // ------------------------------------------------------------------ formatting
  const NF = new Map();
  function fmt(v, d) {
    if (v === null || v === undefined || !isFinite(v)) return "–";
    d = d || 0;
    let f = NF.get(d);
    if (!f) { f = new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); NF.set(d, f); }
    let s = f.format(v);
    if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
    return s.replace("-", "−");
  }
  function hhmm(h) {
    const m = Math.floor(mod24(h) * 60 + 1e-6) % 1440;
    return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  }
  function mmss(sec) {
    sec = Math.max(0, Math.floor(sec));
    return String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const ICON = {
    crit: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 1.5 16.5 9 9 16.5 1.5 9Z" fill="var(--critical)"/><path d="M9 5v5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="9" cy="12.6" r="1.1" fill="#fff"/></svg>',
    warn: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2 17 16H1Z" fill="var(--warning-mark)"/><path d="M9 7v4" stroke="#1b1300" stroke-width="2" stroke-linecap="round"/><circle cx="9" cy="13.4" r="1.05" fill="#1b1300"/></svg>',
    ok: '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7" fill="none" stroke="var(--good)" stroke-width="1.6"/><path d="M5.6 9.2 8 11.5l4.4-4.6" fill="none" stroke="var(--good)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    up: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1.5 9 8.5H1Z" fill="currentColor"/></svg>',
    down: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 8.5 1 1.5h8Z" fill="currentColor"/></svg>',
    check: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.3 4.8 9 10 3.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    over: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1 11 10.5H1Z" fill="currentColor"/></svg>',
    info: '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  };

  // ------------------------------------------------------------------ presets
  const TARIFF = {
    ir: { price: () => new Array(24).fill(20.0), note: "Flat industrial tariff (illustrative)", ef: 0.60 },
    tr: { price: () => [62, 58, 55, 54, 55, 60, 72, 84, 86, 78, 64, 52, 46, 45, 50, 60, 78, 104, 118, 112, 96, 84, 74, 66], note: "Illustrative hourly day-ahead price shape", ef: 0.42 },
  };
  const PRESETS = {
    steel: {
      tag: (f) => `IF-1 · ${fmt(f.cap_t)} t crucible · ${fmt(f.P_rated_MW)} MW · ${fmt(f.f_rated_Hz)} Hz · spinel lining`,
      label: "steel mini-mill preset",
      materials: ["shred", "hms1", "ps", "bush", "turn", "pig", "dri"],
      mix: { shred: 50, hms1: 25, ps: 15, turn: 10 },
      grades: ["rebar", "wire"], grade: "rebar", tariff: "ir",
      delay: "Caster not ready", tapTo: "the ladle for the caster",
      Trange: [1450, 1720], metalWord: "steel",
    },
    iron: {
      tag: (f) => `IF-2 · ${fmt(f.cap_t)} t crucible · ${fmt(f.P_rated_MW)} MW · ${fmt(f.f_rated_Hz)} Hz · silica lining`,
      label: "iron foundry preset",
      materials: ["bush", "returns", "fpig", "pig", "shred", "turn"],
      mix: { bush: 30, returns: 50, fpig: 20 },
      grades: ["grey", "ductile"], grade: "grey", tariff: "tr",
      delay: "Moulding line stopped", tapTo: "the pouring ladle",
      Trange: [1150, 1580], metalWord: "iron",
    },
  };
  const SHORT = { shred: "Shredded E40", hms1: "HMS 1, cut", ps: "Plate & structural", bush: "Busheling / punchings", turn: "Turnings E5M",
    pig: "Pig iron (basic)", fpig: "Foundry pig iron", returns: "Foundry returns", dri: "DRI (sponge iron)" };
  const PHASE_NAME = { charge: "Charge", melt: "Melt", deslag: "Deslag", sample: "Sample", trim: "Trim", hold: "Hold", superheat: "Superheat", tap: "Tap", turnaround: "Turnaround", done: "Done" };
  const PHASE_VAR = { charge: "--ph-charge", melt: "--ph-melt", deslag: "--ph-deslag", sample: "--ph-sample", trim: "--ph-trim", hold: "--ph-hold", superheat: "--ph-superheat", tap: "--ph-tap", turnaround: "--ph-charge", done: "--ph-charge" };
  const PHASE_INK = { charge: "--ph-ink-lo", melt: "--ph-ink-lo", deslag: "--ph-ink-lo", sample: "--ph-ink-lo", trim: "--ph-ink-hi", hold: "--ph-ink-hi", superheat: "--ph-ink-hi", tap: "--ph-ink-hi", turnaround: "--ph-ink-lo", done: "--ph-ink-lo" };

  function presetSetup(key) {
    const m = PRESETS[key];
    return { preset: key, mix: Object.assign({}, m.mix), pack: 1.0, heel: 0, grade: m.grade, startH: null };
  }
  function presetSetpoints(key) {
    const [f, p] = CIF.preset(key);
    return { power: Math.round(p.power_level * 100), lid: Math.round(p.lid_open_frac * 100), T_tap: p.T_tap_C, T_hold: p.T_hold_C, feeder: f.feeder_t_min };
  }
  function buildConfig(S, SP, tariff) {
    const [fur, pr, env, eco] = CIF.preset(S.preset);
    const lib = CIF.library();
    const mix = {};
    let tot = 0;
    for (const [k, v] of Object.entries(S.mix)) if (v > 0 && lib[k]) { mix[k] = v; tot += v; }
    if (tot <= 0) Object.assign(mix, PRESETS[S.preset].mix);
    pr.mix = mix; // makePlan normalises the weights
    pr.pack_factor = S.pack;
    pr.heel_frac = S.heel / 100;
    pr.grade = S.grade;
    pr.power_level = SP.power / 100;
    pr.lid_open_frac = SP.lid / 100;
    pr.T_tap_C = SP.T_tap;
    pr.T_hold_C = SP.T_hold;
    fur.feeder_t_min = SP.feeder;
    const T = TARIFF[tariff || PRESETS[S.preset].tariff];
    env.price = T.price();
    env.grid_ef = T.ef;
    return { fur, pr, env, eco, lib };
  }

  // ------------------------------------------------------------------ app state
  const APP = {
    preset: "steel", setup: null, draft: null, sp: null, tariff: "ir",
    grid: { cap: null, events: [], seq: 0 },
    startAbs: 8.0, heatNo: 2041,
    cfg: null, sim: null, fc: null, final: null, extra: null, geom: null, fx: null,
    lining: null, heel: null, pending: null, delays: 0,
    playing: !RM, speed: 60, acc: 0, done: false,
    baseline: null, labels: true, field: true, hoverT: null, hoverChart: null,
    dirty: { charts: true, strip: true, report: true, alarms: true, price: true, log: true, camp: true },
    last: { ui: 0, charts: 0, alarms: 0, log: 0, logLen: -1 },
    mc: { running: false, key: null, rows: null, worker: null },
    camp: { running: false, rows: null, key: null },
  };
  function markAllDirty() { for (const k of Object.keys(APP.dirty)) APP.dirty[k] = true; }
  const capT = () => APP.cfg.fur.cap_t;
  const pMax = () => APP.cfg.fur.P_rated_MW;
  const nowAbs = () => APP.startAbs + (APP.sim ? APP.sim.t / 3600 : 0);

  // ------------------------------------------------------------------ simulation
  const SHARED = new Set(["f", "p", "env", "eco", "lib", "plan", "g"]);
  function cloneSim(s) {
    const c = Object.create(Object.getPrototypeOf(s));
    for (const k of Object.keys(s)) {
      const v = s[k];
      if (SHARED.has(k)) c[k] = v;
      else if (k === "log") { c.log = {}; for (const kk of Object.keys(v)) c.log[kk] = v[kk].slice(); }
      else if (v !== null && typeof v === "object") c[k] = JSON.parse(JSON.stringify(v));
      else c[k] = v;
    }
    return c;
  }
  function reforecast() {
    const s = APP.sim;
    if (!s) return;
    if (s.phase === "done") { APP.fc = { log: s.log, Pav: APP.extra.Pav, res: s.result(), events: s.events, tEnd: s.t / 60 }; }
    else {
      const c = cloneSim(s);
      const Pav = APP.extra.Pav.slice();
      let n = c.log.t_min.length, guard = 0;
      while (c.phase !== "done" && guard++ < 40000) {
        c.step();
        if (c.log.t_min.length > n) { Pav.push(pavOf(c)); n = c.log.t_min.length; }
      }
      APP.fc = { log: c.log, Pav, res: c.result(), events: c.events, tEnd: c.t / 60, at: s.t };
    }
    APP.dirty.charts = APP.dirty.strip = APP.dirty.report = APP.dirty.alarms = APP.dirty.price = APP.dirty.camp = true;
  }
  let fcTimer = 0;
  function scheduleForecast() {
    if (fcTimer) return;
    fcTimer = setTimeout(() => { fcTimer = 0; reforecast(); }, 90);
  }

  function pavOf(s) { const L = s.last || {}; return (L.c || 0) < CIF.K.c_min ? 0 : (L.P_av || 0); }
  const CAMPAIGN_HEATS = { steel: 72, iron: 200 };
  function envWindows() { return APP.grid.events.map((e) => [mod24(e.a), mod24(e.b), e.cap]); }
  function newHeat() {
    const cfg = buildConfig(APP.setup, APP.sp, APP.tariff);
    cfg.env.clock_start_h = mod24(APP.startAbs);
    cfg.env.cap_MW = APP.grid.cap === null ? 1.0e9 : APP.grid.cap;
    APP.grid.events = APP.grid.events.filter((e) => e.b > APP.startAbs);
    cfg.env.windows = envWindows();
    APP.cfg = cfg;
    if (APP.pending === "reline") { APP.lining = CIF.liningNew(cfg.fur); APP.heel = null; }
    else if (APP.pending === "cold" && APP.lining) { APP.lining = Object.assign({}, APP.lining, { T_lin_C: cfg.fur.T_water_C }); APP.heel = null; }
    else if (APP.pending === "cold") { APP.lining = CIF.liningWorn(cfg.fur, cfg.fur.wear_default, cfg.fur.T_water_C, Math.round(cfg.fur.wear_default * CAMPAIGN_HEATS[APP.setup.preset])); }
    APP.pending = null;
    if (!APP.lining) APP.lining = CIF.liningWorn(cfg.fur, cfg.fur.wear_default, null, Math.round(cfg.fur.wear_default * CAMPAIGN_HEATS[APP.setup.preset]));
    const heel = cfg.pr.heel_frac > 0 ? APP.heel : null;
    APP.sim = new CIF.HeatSim(cfg.fur, cfg.pr, cfg.env, cfg.eco, { lib: cfg.lib, lining: APP.lining, heel });
    APP.lining0 = Object.assign({}, APP.lining);
    APP.extra = { Pav: [] };
    APP.acc = 0; APP.done = false; APP.final = null; APP.delays = 0;
    APP.geom = makeGeom(cfg.fur);
    resetFx();
    reforecast();
    markAllDirty();
    $("donecard").hidden = true;
    $("furnace-tag").textContent = PRESETS[APP.setup.preset].tag(cfg.fur);
    $("heat-no").textContent = String(APP.heatNo);
    $("delay-label").textContent = PRESETS[APP.setup.preset].delay;
    $("out-delay").textContent = "no delay";
    syncGridControls();
    renderSetpoints();
    renderEvents();
    updateApplyNote();
    setPlaying(APP.playing);
  }
  function advance(n) {
    const s = APP.sim;
    for (let i = 0; i < n && s.phase !== "done"; i++) {
      const nLog = s.log.t_min.length, nEv = s.events.length;
      s.step();
      if (s.log.t_min.length > nLog) APP.extra.Pav.push(pavOf(s));
      for (let j = nEv; j < s.events.length; j++) onEvent(s.events[j]);
    }
    if (s.phase === "done" && !APP.done) onDone();
  }
  function onEvent(ev) {
    const fx = APP.fx, s = APP.sim;
    if (ev.kind === "tap") {
      // liquid height just before the tap, from the metal that left plus the heel that stays
      const metal = ev.t_mass / (1 - CIF.K.tap_loss), heel = s.p.heel_frac * capT();
      const hL = (metal + heel) / s.f.rho_liq / (Math.PI * s.D * s.D / 4);
      fx.tapFrom = { metal, T: ev.T_C, hL, heel };
      APP.dirty.strip = APP.dirty.report = true;
    } else if (ev.kind === "trim") {
      fx.trimAt = s.t;
      APP.dirty.strip = true;
    } else if (ev.kind === "sample" || ev.kind === "delay") {
      APP.dirty.strip = true;
    } else if (ev.kind === "flag") {
      APP.dirty.alarms = true;
    }
  }
  function onDone() {
    APP.done = true;
    APP.final = APP.sim.result();
    APP.lining = APP.sim.liningState();
    APP.heel = APP.sim.heelState();
    reforecast();
    const r = APP.final;
    $("done-text").textContent = `Heat ${APP.heatNo} tapped ${fmt(r.tap_t, 1)} t at ${fmt(r.T_tap_C)} °C · ${fmt(r.kWh_t)} kWh/t · ${fmt(r.tap_to_tap_min, 1)} min tap-to-tap · lining −${fmt(r.lining.wear_sl_mm, 2)} mm`;
    $("donecard").hidden = false;
    setPlaying(false);
    $("btn-play").textContent = "Next heat";
    markAllDirty();
  }
  function nextHeat() {
    APP.startAbs += APP.sim.t / 3600;
    APP.heatNo += 1;
    newHeat();
    renderSetup();
    setPlaying(true);
  }
  function skipToTap() {
    const s = APP.sim;
    let g = 0;
    while (!(s.phase === "tap" || s.phase === "turnaround" || s.phase === "done") && g++ < 40000) advance(1);
    APP.dirty.charts = APP.dirty.strip = true;
  }

  // ------------------------------------------------------------------ geometry (metres; gs scales furniture with furnace size)
  const R = { cv: null, ctx: null, W: 0, H: 0, dpr: 1, s: 1, ox: 0, oy: 0, time: 0 };
  let VIEW = { x0: -4.0, x1: 3.5, y0: -1.75, y1: 3.95 };
  const X = (x) => R.ox + x * R.s;
  const Y = (y) => R.oy - y * R.s;
  function makeGeom(f) {
    const g = CIF.geometry(f);
    const gs = g.D0 / 1.6;
    const Rc = g.Dc / 2;
    const G = { gs, D0: g.D0, H: g.H, Hc: g.Hc, Rc, t0: f.t0_m, tmin: f.t_min_m, cx: -0.3 * gs };
    G.frame = Rc + 0.32 * gs;
    G.coilIn = Rc + 0.012 * gs; G.coilOut = Rc + 0.105 * gs;
    G.yokeIn = Rc + 0.13 * gs; G.yokeOut = Rc + 0.245 * gs;
    G.top = g.Hc + 0.1 * gs;                       // top of the castable ring
    G.bot = -1.5 * f.t0_m;                          // underside of the bottom lining
    G.base = -0.3 * gs;                             // underside of the tilting body
    G.floor = -1.55 * gs;
    G.pivot = [G.cx + Rc + 0.95 * gs, g.Hc + 0.04 * gs];
    G.platY = G.top;                                // working platform level (left)
    G.platX1 = G.cx - G.frame - 0.04 * gs;
    G.ladleX = G.pivot[0] + 0.12 * gs;
    G.cab = [G.cx - Rc - 2.6 * gs, G.cx - Rc - 1.35 * gs];
    G.pan = [G.cx - Rc - 1.2 * gs, G.cx - Rc - 0.6 * gs];
    VIEW = { x0: -4.0 * gs, x1: 3.5 * gs, y0: -1.75 * gs, y1: 3.95 * gs };
    return G;
  }
  // lining hot-face half-width at height y (slag-line notch at the working level)
  function hotFace(st, G, y) {
    const t = st.t_w + (st.t_sl - st.t_w) * Math.exp(-Math.pow((y - G.H) / (0.12 * G.gs), 2));
    return G.Rc - t;
  }
  function interiorPoly(st, G) {
    const pts = [];
    const n = 28;
    for (let i = 0; i <= n; i++) { const y = (G.Hc * i) / n; pts.push([-hotFace(st, G, y), y]); }
    for (let i = n; i >= 0; i--) { const y = (G.Hc * i) / n; pts.push([hotFace(st, G, y), y]); }
    return pts;
  }

  // ------------------------------------------------------------------ visual state
  const PARTS = [];
  const PIECE_COLS = [[86, 90, 93], [102, 104, 106], [72, 76, 80], [116, 78, 52], [97, 64, 45], [128, 90, 62], [60, 62, 64], [92, 84, 76]];
  function resetFx() {
    APP.fx = { lid: 1, feeder: 0, pieces: [], tapFrom: null, trimAt: -1e9, tracers: [], acc: { scrap: 0, fume: 0, slag: 0 } };
    PARTS.length = 0;
    const r = CIF.makeRng(APP.heatNo * 131 + 7).next;
    const out = [];
    const iron = APP.setup.preset === "iron";
    for (let i = 0; i < 190; i++) {
      const kind = r();
      const type = iron ? (kind < 0.35 ? "chunk" : kind < 0.6 ? "plate" : kind < 0.8 ? "pig" : "rod") : (kind < 0.35 ? "plate" : kind < 0.62 ? "rod" : kind < 0.82 ? "beam" : "chunk");
      const len = (type === "beam" ? 0.35 + r() * 0.25 : type === "plate" ? 0.22 + r() * 0.25 : type === "rod" ? 0.3 + r() * 0.3 : type === "pig" ? 0.2 + r() * 0.08 : 0.08 + r() * 0.08);
      const th = type === "beam" ? 0.06 + r() * 0.03 : type === "plate" ? 0.025 + r() * 0.02 : type === "rod" ? 0.02 + r() * 0.015 : type === "pig" ? 0.08 : 0;
      const pts = [];
      if (type === "chunk") { const m = 6; for (let k = 0; k < m; k++) { const a = (k / m) * Math.PI * 2; const rr = len * (0.7 + 0.5 * r()); pts.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.75]); } }
      out.push({ u: r() * 2 - 1, v: r(), type, len, th, pts, a: (r() - 0.5) * Math.PI * 0.9,
        c: PIECE_COLS[Math.floor(r() * PIECE_COLS.length)], hv: 0.9 + r() * 0.2 });
    }
    out.sort((a, b) => a.v - b.v);
    APP.fx.pieces = out;
    const tr = [];
    for (let i = 0; i < 64; i++) tr.push({ loop: i % 4, a: r() * Math.PI * 2, k: 0.55 + 0.45 * r() });
    APP.fx.tracers = tr;
  }

  // ---- lip-axis tilting: the crucible rotates about the spout nose; while pouring, the
  //      operator keeps the metal at the lip, so the tilt follows the metal still inside
  function rotRect(G, phi, hw) {
    const [px, py] = G.pivot;
    const c = Math.cos(phi), s = Math.sin(phi);
    const rot = (x, y) => { const dx = x - px, dy = y - py; return [px + dx * c + dy * s, py - dx * s + dy * c]; };
    return [[G.cx - hw, 0], [G.cx + hw, 0], [G.cx + hw, G.Hc], [G.cx - hw, G.Hc]].map((p) => rot(p[0], p[1]));
  }
  function clipBelow(poly, L) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ina = a[1] <= L, inb = b[1] <= L;
      if (ina) out.push(a);
      if (ina !== inb) { const t = (L - a[1]) / (b[1] - a[1]); out.push([a[0] + t * (b[0] - a[0]), L]); }
    }
    let A = 0;
    for (let i = 0; i < out.length; i++) { const p = out[i], q = out[(i + 1) % out.length]; A += p[0] * q[1] - q[0] * p[1]; }
    return { A: Math.abs(A) / 2, pts: out };
  }
  function tiltForArea(G, area, hw) {
    const cap = (phi) => clipBelow(rotRect(G, phi, hw), G.pivot[1]).A;
    if (cap(0) <= area) return 0;
    let lo = 0, hi = 1.75;
    for (let i = 0; i < 36; i++) { const m = 0.5 * (lo + hi); if (cap(m) > area) lo = m; else hi = m; }
    return 0.5 * (lo + hi);
  }
  function tiltedLiquid(G, phi, area, hw) {
    const poly = rotRect(G, phi, hw);
    let lo = Math.min(...poly.map((p) => p[1])), hi = Math.min(G.pivot[1], Math.max(...poly.map((p) => p[1])));
    if (hi <= lo) return { L: lo, pts: [] };
    for (let i = 0; i < 40; i++) { const m = 0.5 * (lo + hi); if (clipBelow(poly, m).A < area) lo = m; else hi = m; }
    return { L: lo, pts: clipBelow(poly, lo).pts };
  }

  function computeVisual(st, dt) {
    const s = APP.sim, G = APP.geom, fx = APP.fx, p = s.p;
    const ph = s.phase, L = st.last || {};
    const V = { st, ph };
    V.P = L.P || 0; V.on = !!L.on; V.outage = !!L.outage; V.charging = !!L.charging;
    V.lfForced = (L.lf || 0) >= 0.999;
    V.chargeP = ph === "charge" ? clamp(1 - s.timer / (p.t_first_charge_min * 60), 0, 1) : 1;
    V.tapP = ph === "tap" ? clamp(1 - s.timer / (p.t_tap_min * 60), 0, 1) : (ph === "turnaround" || ph === "done") ? 1 : 0;
    V.turnP = ph === "turnaround" ? clamp(1 - s.timer / (p.t_turnaround_min * 60), 0, 1) : ph === "done" ? 1 : 0;
    V.sampleP = ph === "sample" ? clamp(1 - s.timer / (p.t_sample_min * 60), 0, 1) : 0;
    V.deslagP = ph === "deslag" ? clamp(1 - s.timer / (p.t_deslag_min * 60), 0, 1) : 0;
    // lid and feeder move smoothly toward their targets
    const lidTarget = V.lfForced ? 1 : (p.lid_open_frac >= 0.5 ? 1 : 0);
    fx.lid += (lidTarget - fx.lid) * (1 - Math.exp(-dt * (RM ? 30 : 2.4)));
    fx.feeder += ((V.charging && ph === "melt" ? 1 : 0) - fx.feeder) * (1 - Math.exp(-dt * (RM ? 30 : 1.8)));
    V.lid = fx.lid; V.feeder = fx.feeder;
    // tilt: lift until the metal reaches the lip, pour at the lip, return upright
    V.tilt = 0; V.area = 0;
    V.pour = ph === "tap" ? ease((V.tapP - 0.12) / 0.68) : (ph === "turnaround" || ph === "done") ? 1 : 0;
    if (ph === "tap" && fx.tapFrom) {
      const hw = st.D / 2, tf = fx.tapFrom;
      const A0 = 2 * hw * Math.max(0.001, tf.hL);
      const heelFrac = tf.heel > 0 ? clamp(tf.heel / (tf.metal + tf.heel), 0, 1) : 0;
      V.area = A0 * (heelFrac + (1 - heelFrac) * (1 - V.pour));
      if (V.tapP < 0.12) V.tilt = tiltForArea(G, A0, hw) * ease(V.tapP / 0.12);
      else if (V.tapP < 0.82) V.tilt = tiltForArea(G, V.area, hw);
      else V.tilt = tiltForArea(G, Math.max(V.area, 0.002 * A0), hw) * (1 - ease((V.tapP - 0.82) / 0.18));
    }
    V.tapStream = ph === "tap" && V.tapP > 0.12 && V.tapP < 0.82;
    V.ladleX = G.ladleX;
    V.ladle = 0;
    if (ph === "tap") V.ladle = V.pour;
    else if (ph === "turnaround" || ph === "done") { V.ladle = 1; V.ladleX = G.ladleX + 6 * G.gs * ease((V.turnP - 0.2) / 0.6); }
    // bath and charge
    V.metal = st.metal_t; V.solid = st.solid_t; V.slag = st.slag_t;
    V.hL = st.hL; V.hs = st.hs; V.D = st.D;
    if (ph === "charge") {
      // first basket drops in during the second half of the charge time
      const k = ease((V.chargeP - 0.45) / 0.35);
      V.hs = st.hs * k; V.solid = st.solid_t * k;
    }
    V.stir = V.on && V.metal > 0.5 ? Math.sqrt(clamp(V.P / pMax(), 0, 1)) : 0;
    V.meniscus = V.stir * 0.07 * G.gs * (V.hs > 0.08 ? 0 : 1);
    V.trimming = s.t - fx.trimAt < 30 && ph === "trim";
    return V;
  }

  // ------------------------------------------------------------------ colours
  const INC = [[380, 58, 18, 10], [520, 112, 24, 12], [660, 160, 36, 15], [800, 205, 62, 20], [950, 236, 104, 30],
    [1100, 250, 145, 48], [1250, 255, 180, 76], [1400, 255, 210, 122], [1550, 255, 232, 168], [1750, 255, 246, 215]];
  const LIQ = [[1150, 196, 70, 20], [1300, 224, 104, 28], [1450, 244, 140, 40], [1550, 255, 176, 62], [1620, 255, 204, 100], [1700, 255, 226, 150], [1780, 255, 240, 196]];
  function ramp(tbl, T) {
    if (T <= tbl[0][0]) return [tbl[0][1], tbl[0][2], tbl[0][3]];
    for (let i = 1; i < tbl.length; i++) {
      if (T <= tbl[i][0]) {
        const a = tbl[i - 1], b = tbl[i], f = (T - a[0]) / (b[0] - a[0]);
        return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
      }
    }
    const z = tbl[tbl.length - 1];
    return [z[1], z[2], z[3]];
  }
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a === undefined ? 1 : a})`;
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // ------------------------------------------------------------------ drawing
  function resizeCanvas() {
    const st = $("stage");
    const w = st.clientWidth, h = st.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    R.W = w; R.H = h; R.dpr = dpr;
    R.cv.width = Math.round(w * dpr); R.cv.height = Math.round(h * dpr);
    R.s = R.s0 = Math.min(w / (VIEW.x1 - VIEW.x0), h / (VIEW.y1 - VIEW.y0));
    R.ox = R.ox0 = w / 2 - ((VIEW.x1 + VIEW.x0) / 2) * R.s;
    R.oy = R.oy0 = h / 2 + ((VIEW.y1 + VIEW.y0) / 2) * R.s;
    $("btn-labels").hidden = w < 560;
  }
  function drawScene(dt) {
    const ctx = R.ctx;
    if (!ctx || !APP.sim || !R.W) return;
    if (!APP.geom.viewSet) { APP.geom.viewSet = true; resizeCanvas(); }
    R.time += dt;
    const s = APP.sim, st = s.state(), G = APP.geom;
    const V = computeVisual(st, dt);
    // camera pulls back while the furnace tilts so the body stays in view
    const fx = APP.fx;
    const zt = 1 - 0.27 * clamp(V.tilt / (66 * Math.PI / 180), 0, 1);
    fx.zoom = fx.zoom === undefined || RM ? zt : fx.zoom + (zt - fx.zoom) * (1 - Math.exp(-dt * 5));
    const ax = G.pivot[0], ay = G.floor;
    const sx = R.ox0 + ax * R.s0, sy = R.oy0 - ay * R.s0;
    R.s = R.s0 * fx.zoom; R.ox = sx - ax * R.s; R.oy = sy + ay * R.s;
    ctx.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    const bg = ctx.createLinearGradient(0, 0, 0, R.H);
    bg.addColorStop(0, "#0c1012"); bg.addColorStop(1, "#141a1d");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, R.W, R.H);
    ambientGlow(ctx, V, G, st);
    drawFloor(ctx, V, G);
    drawCabinet(ctx, V, G, st);
    drawPedestal(ctx, V, G);
    drawLadle(ctx, V, G, st);
    drawCylinder(ctx, V, G);
    drawCables(ctx, V, G);
    // ---- tilting furnace body
    ctx.save();
    applyTilt(ctx, V, G);
    drawBody(ctx, V, G, st);
    ctx.save();
    ctx.translate(X(G.cx) - X(0), 0);
    polyPath(ctx, interiorPoly(st, G), 0);
    ctx.fillStyle = "#0a0d0f"; ctx.fill();
    ctx.clip();
    cavityGlow(ctx, V, G, st);
    if (!V.tilt) { drawBath(ctx, V, G, st); drawPile(ctx, V, G, st); drawTracers(ctx, V, G, st, dt); }
    ctx.restore();
    drawLiningFace(ctx, V, G, st);
    if (APP.field) drawField(ctx, V, G, st);
    drawLid(ctx, V, G, st);
    ctx.restore();
    if (V.tilt) drawTiltedBath(ctx, V, G, st);
    // ---- around the furnace
    drawPlatform(ctx, V, G);
    drawSlagPan(ctx, V, G, st);
    drawFeeder(ctx, V, G, st, dt);
    drawBucket(ctx, V, G);
    drawTools(ctx, V, G, st);
    drawStream(ctx, V, G, st);
    particles(ctx, V, G, st, dt);
    const hb = ctx.createLinearGradient(0, 0, 0, 96);
    hb.addColorStop(0, "rgba(10,13,15,0.86)"); hb.addColorStop(1, "rgba(10,13,15,0)");
    ctx.fillStyle = hb; ctx.fillRect(0, 0, R.W, 96);
    drawScaleBar(ctx, G);
    if (APP.labels && R.W >= 560) drawLabels(ctx, V, G, st);
  }
  function applyTilt(ctx, V, G) {
    if (!V.tilt) return;
    const px = X(G.pivot[0]), py = Y(G.pivot[1]);
    ctx.translate(px, py); ctx.rotate(V.tilt); ctx.translate(-px, -py);
  }
  function rotW(V, G, x, y) {
    if (!V.tilt) return [x, y];
    const [px, py] = G.pivot, c = Math.cos(V.tilt), s = Math.sin(V.tilt);
    const dx = x - px, dy = y - py;
    return [px + dx * c + dy * s, py - dx * s + dy * c];
  }
  function polyPath(ctx, pts, ox) {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0] + ox), Y(p[1])) : ctx.moveTo(X(p[0] + ox), Y(p[1]))));
    ctx.closePath();
  }
  function ambientGlow(ctx, V, G, st) {
    if (V.metal < 0.3 || V.tilt) return;
    const T = st.Tl_C;
    if (T < 1000) return;
    const a = 0.05 + 0.14 * V.lid;
    const g = ctx.createRadialGradient(X(G.cx), Y(G.Hc), 5, X(G.cx), Y(G.Hc), R.s * 3.2 * G.gs);
    g.addColorStop(0, rgba(ramp(LIQ, T), a)); g.addColorStop(1, "rgba(255,140,60,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, R.W, R.H);
  }
  function drawFloor(ctx, V, G) {
    ctx.fillStyle = "#182024";
    ctx.fillRect(0, Y(G.floor), R.W, R.H - Y(G.floor));
    ctx.fillStyle = "#222b30";
    ctx.fillRect(0, Y(G.floor), R.W, Math.max(2, 0.05 * G.gs * R.s));
  }
  function drawPedestal(ctx, V, G) {
    const x0 = G.cx - G.Rc - 0.22 * G.gs, x1 = G.cx + G.Rc + 0.22 * G.gs;
    ctx.fillStyle = "#1f272b";
    ctx.fillRect(X(x0), Y(G.base), (x1 - x0) * R.s, (G.base - G.floor) * R.s);
    ctx.strokeStyle = "#34424a"; ctx.lineWidth = 1;
    ctx.strokeRect(X(x0) + 0.5, Y(G.base) + 0.5, (x1 - x0) * R.s - 1, (G.base - G.floor) * R.s - 1);
    // pivot bearing under the spout
    const [px, py] = G.pivot;
    ctx.fillStyle = "#2a3439";
    ctx.fillRect(X(px - 0.08 * G.gs), Y(py), 0.16 * G.gs * R.s, (py - G.floor) * R.s);
    ctx.beginPath(); ctx.arc(X(px), Y(py), Math.max(3, 0.07 * G.gs * R.s), 0, Math.PI * 2);
    ctx.fillStyle = "#56656b"; ctx.fill();
  }
  function drawCylinder(ctx, V, G) {
    const ax = G.cx - G.Rc - 0.05 * G.gs, ay = G.floor;
    const [bx, by] = rotW(V, G, G.cx - G.frame + 0.06 * G.gs, G.base + 0.05 * G.gs);
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
    const barrel = Math.min(L * 0.62, 1.15 * G.gs);
    const ux = dx / L, uy = dy / L;
    ctx.lineCap = "butt";
    ctx.strokeStyle = "#3b474d"; ctx.lineWidth = Math.max(4, 0.11 * G.gs * R.s);
    ctx.beginPath(); ctx.moveTo(X(ax), Y(ay)); ctx.lineTo(X(ax + ux * barrel), Y(ay + uy * barrel)); ctx.stroke();
    ctx.strokeStyle = "#8d9aa0"; ctx.lineWidth = Math.max(2, 0.045 * G.gs * R.s);
    ctx.beginPath(); ctx.moveTo(X(ax + ux * barrel), Y(ay + uy * barrel)); ctx.lineTo(X(bx), Y(by)); ctx.stroke();
  }
  function drawCabinet(ctx, V, G, st) {
    const [x0, x1] = G.cab, y0 = G.floor, y1 = G.floor + 1.2 * G.gs;
    ctx.fillStyle = "#222b30";
    ctx.fillRect(X(x0), Y(y1), (x1 - x0) * R.s, (y1 - y0) * R.s);
    ctx.strokeStyle = "#45545a"; ctx.lineWidth = 1;
    ctx.strokeRect(X(x0) + 0.5, Y(y1) + 0.5, (x1 - x0) * R.s - 1, (y1 - y0) * R.s - 1);
    // vents
    ctx.strokeStyle = "#2f3b40";
    for (let k = 0; k < 5; k++) { const y = y0 + 0.12 * G.gs + k * 0.07 * G.gs; ctx.beginPath(); ctx.moveTo(X(x0 + 0.1 * G.gs), Y(y)); ctx.lineTo(X(x1 - 0.1 * G.gs), Y(y)); ctx.stroke(); }
    // display
    const dx0 = x0 + 0.08 * G.gs, dx1 = x1 - 0.08 * G.gs, dy1 = y1 - 0.08 * G.gs, dy0 = y1 - 0.62 * G.gs;
    ctx.fillStyle = "#0b1114";
    ctx.fillRect(X(dx0), Y(dy1), (dx1 - dx0) * R.s, (dy1 - dy0) * R.s);
    const L = st.last || {};
    const fs = clamp(0.085 * G.gs * R.s, 8, 13);
    ctx.font = `500 ${fs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
    ctx.textBaseline = "middle";
    const on = !!L.on;
    const lines = [["P", `${fmt(L.P || 0, 1)} MW`], ["f", `${fmt(L.f_Hz || 0)} Hz`], ["η coil", `${fmt(100 * (L.eta_c || 0))} %`]];
    const lh = (dy1 - dy0) / 3.6;
    lines.forEach(([k, v], i) => {
      const y = dy1 - lh * (0.8 + i);
      ctx.fillStyle = "#7e9aa6"; ctx.textAlign = "left"; ctx.fillText(k, X(dx0 + 0.05 * G.gs), Y(y));
      ctx.fillStyle = on ? "#9fe3a8" : "#6f8a92"; ctx.textAlign = "right"; ctx.fillText(v, X(dx1 - 0.05 * G.gs), Y(y));
    });
    ctx.textAlign = "left";
    // status lamp
    ctx.beginPath(); ctx.arc(X(x1 - 0.14 * G.gs), Y(dy0 - 0.1 * G.gs), Math.max(2.5, 0.035 * G.gs * R.s), 0, Math.PI * 2);
    ctx.fillStyle = V.outage ? "#e5484d" : on ? "#46c46a" : "#55636a"; ctx.fill();
  }
  function drawCables(ctx, V, G) {
    const [x0, x1] = G.cab;
    const sx = x1, sy = G.floor + 0.42 * G.gs;
    const [tx, ty] = rotW(V, G, G.cx - G.frame, 0.1 * G.gs);
    ctx.lineCap = "round";
    for (const [dy, col] of [[0, "#3c3530"], [0.07, "#4a3f37"]]) {
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(3, 0.06 * G.gs * R.s);
      ctx.beginPath();
      ctx.moveTo(X(sx), Y(sy + dy * G.gs));
      ctx.bezierCurveTo(X(sx + 0.5 * G.gs), Y(sy + dy * G.gs - 0.25 * G.gs), X(tx - 0.6 * G.gs), Y(ty - 0.3 * G.gs), X(tx), Y(ty + dy * G.gs));
      ctx.stroke();
    }
  }
  function drawBody(ctx, V, G, st) {
    const cx = G.cx, gs = G.gs;
    // steel frame
    ctx.fillStyle = "#1d2529";
    ctx.fillRect(X(cx - G.frame), Y(G.top), 2 * G.frame * R.s, (G.top - G.base) * R.s);
    ctx.strokeStyle = "#56656b"; ctx.lineWidth = 1;
    ctx.strokeRect(X(cx - G.frame) + 0.5, Y(G.top) + 0.5, 2 * G.frame * R.s - 1, (G.top - G.base) * R.s - 1);
    // frame ribs
    ctx.fillStyle = "#2b353a";
    for (const side of [-1, 1]) ctx.fillRect(X(cx + side * G.frame - (side > 0 ? 0.05 * gs : 0)), Y(G.top), 0.05 * gs * R.s, (G.top - G.base) * R.s);
    // yokes (laminated)
    for (const side of [-1, 1]) {
      const xa = side < 0 ? cx - G.yokeOut : cx + G.yokeIn, w = G.yokeOut - G.yokeIn;
      const y0 = -0.06 * gs, y1 = G.H + 0.1 * gs;
      ctx.fillStyle = "#3a4348";
      ctx.fillRect(X(xa), Y(y1), w * R.s, (y1 - y0) * R.s);
      ctx.strokeStyle = "rgba(20,26,29,0.7)"; ctx.lineWidth = 1;
      const step = Math.max(3 / R.s, 0.04 * gs);
      ctx.beginPath();
      for (let y = y0 + step; y < y1; y += step) { ctx.moveTo(X(xa + 0.01 * gs), Y(y)); ctx.lineTo(X(xa + w - 0.01 * gs), Y(y)); }
      ctx.stroke();
    }
    // coil turns (copper tube with water channel)
    const pitch = 0.095 * gs, th = 0.072 * gs;
    const on = V.on ? clamp(V.P / pMax(), 0, 1) : 0;
    for (const side of [-1, 1]) {
      const xa = side < 0 ? cx - G.coilOut : cx + G.coilIn, w = G.coilOut - G.coilIn;
      for (let y = 0.06 * gs; y + th <= G.H + 0.04 * gs; y += pitch) {
        const g = ctx.createLinearGradient(X(xa), 0, X(xa + w), 0);
        g.addColorStop(0, "#7a4a24"); g.addColorStop(0.45, "#c07a3c"); g.addColorStop(1, "#6d4020");
        ctx.fillStyle = g;
        ctx.fillRect(X(xa), Y(y + th), w * R.s, th * R.s);
        ctx.fillStyle = "#1c3440";
        ctx.fillRect(X(xa + w * 0.3), Y(y + th * 0.68), w * 0.4 * R.s, th * 0.36 * R.s);
        if (on > 0.02) { ctx.fillStyle = `rgba(255,190,120,${0.1 * on})`; ctx.fillRect(X(xa), Y(y + th), w * R.s, th * R.s); }
      }
    }
    // insulation / grout between coil and lining
    for (const side of [-1, 1]) {
      const xa = side < 0 ? cx - G.Rc : cx + G.Rc - 0.012 * gs;
      ctx.fillStyle = "#6b6258";
      ctx.fillRect(X(xa), Y(G.Hc), 0.012 * gs * R.s, (G.Hc - G.bot) * R.s);
    }
    // bottom block below the lining
    ctx.fillStyle = "#3b3530";
    ctx.fillRect(X(cx - G.Rc), Y(G.bot), 2 * G.Rc * R.s, (G.bot - G.base) * R.s);
    // lining: wall and bottom (refractory), hot-face glow from the lining temperature
    const Tl = st.T_lin_C;
    const face = Tl > 600 ? ramp(INC, 0.55 * Tl + 330) : [92, 74, 60];
    for (const side of [-1, 1]) {
      ctx.beginPath();
      const n = 28;
      for (let i = 0; i <= n; i++) { const y = (G.Hc * i) / n; const x = cx + side * hotFace(st, G, y); i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)); }
      ctx.lineTo(X(cx + side * (G.Rc - 0.012 * gs)), Y(G.Hc));
      ctx.lineTo(X(cx + side * (G.Rc - 0.012 * gs)), Y(0));
      ctx.closePath();
      const g = ctx.createLinearGradient(X(cx + side * (G.Rc - st.t_w)), 0, X(cx + side * G.Rc), 0);
      g.addColorStop(0, rgba(mix3([124, 104, 88], face, Tl > 600 ? 0.55 : 0)));
      g.addColorStop(0.35, "#6e5e50"); g.addColorStop(1, "#4c4038");
      ctx.fillStyle = g; ctx.fill();
    }
    ctx.fillStyle = "#6e5e50";
    ctx.fillRect(X(cx - G.Rc + 0.012 * gs), Y(0), (2 * G.Rc - 0.024 * gs) * R.s, (0 - G.bot) * R.s);
    // castable top ring and spout
    ctx.fillStyle = "#57504a";
    ctx.fillRect(X(cx - G.frame), Y(G.top), (G.frame - hotFace(st, G, G.Hc)) * R.s, (G.top - G.Hc) * R.s);
    ctx.fillRect(X(cx + hotFace(st, G, G.Hc)), Y(G.top), (G.frame - hotFace(st, G, G.Hc)) * R.s, (G.top - G.Hc) * R.s);
    const [px, py] = G.pivot;
    ctx.beginPath();
    ctx.moveTo(X(cx + G.frame), Y(G.top)); ctx.lineTo(X(px + 0.02 * gs), Y(py + 0.07 * gs)); ctx.lineTo(X(px + 0.02 * gs), Y(py - 0.04 * gs));
    ctx.lineTo(X(cx + G.frame), Y(G.Hc - 0.12 * gs)); ctx.closePath();
    ctx.fillStyle = "#4d4640"; ctx.fill();
    ctx.strokeStyle = "#6a6058"; ctx.stroke();
    ctx.fillStyle = "#2a1e18";
    ctx.beginPath(); ctx.moveTo(X(cx + G.frame), Y(G.top - 0.03 * gs)); ctx.lineTo(X(px), Y(py + 0.035 * gs)); ctx.lineTo(X(px), Y(py + 0.005 * gs)); ctx.lineTo(X(cx + G.frame), Y(G.top - 0.075 * gs)); ctx.closePath(); ctx.fill();
  }
  function cavityGlow(ctx, V, G, st) {
    const T = st.T_lin_C;
    if (T < 650) return;
    const hw = st.D / 2;
    const a = clamp((T - 650) / 900, 0, 0.5);
    const top = V.metal > 0.3 ? Math.max(V.hL, 0) : 0;
    const g = ctx.createLinearGradient(X(-hw), 0, X(hw), 0);
    const c = ramp(INC, T + 60);
    g.addColorStop(0, rgba(c, a)); g.addColorStop(0.18, rgba(c, a * 0.15)); g.addColorStop(0.82, rgba(c, a * 0.15)); g.addColorStop(1, rgba(c, a));
    ctx.fillStyle = g;
    ctx.fillRect(X(-hw - 0.2), Y(G.Hc + 0.2), (2 * hw + 0.4) * R.s, (G.Hc + 0.2 - top) * R.s);
  }
  function surfaceY(V, G, x, hw) {
    const u = x / hw;
    return V.hL + V.meniscus * (1 - u * u - 2 / 3) + (RM ? 0 : 0.012 * G.gs * V.stir * Math.sin(6 * x / G.gs + R.time * 3.1));
  }
  function drawBath(ctx, V, G, st) {
    if (V.metal < 0.05) return;
    const hw = st.D / 2;
    const T = st.Tl_C;
    const g = ctx.createLinearGradient(0, Y(V.hL), 0, Y(0));
    g.addColorStop(0, rgba(ramp(LIQ, T + 20)));
    g.addColorStop(0.4, rgba(ramp(LIQ, T - 30)));
    g.addColorStop(1, rgba(ramp(LIQ, T - 120)));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(X(-hw - 0.2), Y(-0.1));
    for (let i = 0; i <= 40; i++) { const x = -hw + (2 * hw * i) / 40; ctx.lineTo(X(x), Y(surfaceY(V, G, x, hw))); }
    ctx.lineTo(X(hw + 0.2), Y(-0.1));
    ctx.closePath(); ctx.fill();
    // slag: thin, pushed to the wall by the meniscus
    if (V.slag > 0.005 && V.hs < 0.08) {
      const avg = (V.slag / 2.8) / (Math.PI * hw * hw);
      ctx.fillStyle = "rgba(74,50,36,0.96)";
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) { const x = -hw + (2 * hw * i) / 40; ctx.lineTo(X(x), Y(surfaceY(V, G, x, hw))); }
      for (let i = 40; i >= 0; i--) { const x = -hw + (2 * hw * i) / 40, u = x / hw; ctx.lineTo(X(x), Y(surfaceY(V, G, x, hw) + avg * (0.4 + 1.8 * u * u))); }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = rgba(ramp(LIQ, T - 260), 0.8); ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) { const x = -hw + (2 * hw * i) / 40, u = x / hw; const y = surfaceY(V, G, x, hw) + avg * (0.4 + 1.8 * u * u); i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)); }
      ctx.stroke();
    }
  }
  function drawPile(ctx, V, G, st) {
    if (V.solid <= 0.01) return;
    const fx = APP.fx, hw = st.D / 2;
    const sub = st.sub;
    const top = V.hL + V.hs;
    const base = 0;
    const Ts = st.solid_t > 0 ? st.Ts_C : 25;
    const n = fx.pieces.length;
    const show = Math.round(n * clamp(0.25 + 0.75 * V.solid / (0.28 * capT()), 0.2, 1));
    for (let i = 0; i < show; i++) {
      const pc = fx.pieces[i];
      const y = base + pc.v * (top - base);
      const x = pc.u * hw * 0.94;
      const below = y < V.hL;
      // induced current flows near the wall: pieces at the periphery heat first; fresh
      // charge sits on top; pieces resting on the pool take its heat
      const u = Math.abs(pc.u);
      let T = Math.max(25, Ts) * (0.72 + 0.32 * u * u) * (1.18 - 0.36 * pc.v) * pc.hv;
      if (V.metal > 0.3) { const near = Math.exp(-Math.max(0, y - V.hL) / (0.22 * G.gs)); T += (st.Tl_C - 90 - T) * 0.6 * near; }
      if (below) T = Math.max(T, st.Tl_C - 150);
      T = Math.min(1480, T);
      const k = ease((T - 470) / 560);
      const col = k > 0 ? mix3(pc.c, ramp(INC, T), k) : pc.c;
      ctx.save();
      ctx.translate(X(x), Y(y));
      ctx.rotate(pc.a);
      ctx.globalAlpha = below ? 0.35 : 1;
      ctx.fillStyle = rgba(col);
      if (pc.type === "chunk") {
        ctx.beginPath();
        pc.pts.forEach((p, j) => (j ? ctx.lineTo(p[0] * G.gs * R.s, p[1] * G.gs * R.s) : ctx.moveTo(p[0] * G.gs * R.s, p[1] * G.gs * R.s)));
        ctx.closePath(); ctx.fill();
        if (!below) { ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = 1; ctx.stroke(); }
      } else {
        const Lp = pc.len * G.gs * R.s, h = Math.max(1.5, pc.th * G.gs * R.s);
        ctx.fillRect(-Lp / 2, -h / 2, Lp, h);
        if (pc.type === "beam") { ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.fillRect(-Lp / 2, -h * 0.12, Lp, h * 0.24); }
        if (!below && h > 2.5) { ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = 1; ctx.strokeRect(-Lp / 2, -h / 2, Lp, h); }
      }
      ctx.restore();
    }
    void sub;
  }
  function loopPoint(loop, a, hw, h) {
    // double-loop stirring: loops 0/1 upper, 2/3 lower; even = right half, odd = left half
    const side = loop % 2 === 0 ? 1 : -1;
    const upper = loop < 2;
    const cxl = side * hw * 0.5, cyl = upper ? h * 0.72 : h * 0.28;
    const rx = hw * 0.36, ry = h * 0.2;
    const dir = (upper ? -1 : 1) * side;   // upper loop rises on the axis, lower loop sinks on it
    return [cxl + rx * Math.cos(dir * a), cyl + ry * Math.sin(dir * a)];
  }
  function drawTracers(ctx, V, G, st, dt) {
    if (!APP.field || V.stir <= 0.02 || V.hL < 0.25 * G.gs || V.hs > 0.3 * G.gs) return;
    const hw = st.D / 2 * 0.95, h = V.hL;
    const fx = APP.fx;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (const t of fx.tracers) {
      if (!RM) t.a += dt * 0.9 * V.stir * t.k;
      const p0 = loopPoint(t.loop, t.a, hw, h), p1 = loopPoint(t.loop, t.a - 0.35, hw, h);
      ctx.strokeStyle = `rgba(255,248,225,${0.32 * V.stir})`;
      ctx.lineWidth = Math.max(1.2, 0.012 * G.gs * R.s);
      ctx.beginPath(); ctx.moveTo(X(p1[0]), Y(p1[1])); ctx.lineTo(X(p0[0]), Y(p0[1])); ctx.stroke();
    }
    ctx.restore();
  }
  function drawLiningFace(ctx, V, G, st) {
    // slag-line notch highlight
    const y = G.H;
    const wear = clamp((G.t0 - st.t_sl) / (G.t0 - G.tmin), 0, 1);
    if (wear < 0.05) return;
    ctx.strokeStyle = wear > 0.85 ? "rgba(240,100,97,0.9)" : "rgba(229,168,59,0.75)";
    ctx.lineWidth = Math.max(1.5, 0.02 * G.gs * R.s);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      for (let k = -8; k <= 8; k++) { const yy = y + k * 0.03 * G.gs; const x = G.cx + side * hotFace(st, G, yy); k === -8 ? ctx.moveTo(X(x), Y(yy)) : ctx.lineTo(X(x), Y(yy)); }
      ctx.stroke();
    }
  }
  function drawField(ctx, V, G, st) {
    if (!V.on || V.tilt) return;
    const a = 0.2 * Math.sqrt(clamp(V.P / pMax(), 0, 1));
    const hw = st.D / 2;
    ctx.save();
    ctx.strokeStyle = `rgba(150,196,255,${a})`;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = RM ? 0 : -(R.time * 22) % 10;
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const xi = G.cx + side * (0.22 + 0.27 * k) * hw;
        const xo = G.cx + side * (G.yokeIn + G.yokeOut) / 2;
        const ty = G.H + (0.28 + 0.12 * k) * G.gs, by = -(0.2 + 0.07 * k) * G.gs;
        ctx.beginPath();
        ctx.moveTo(X(xi), Y(-0.02 * G.gs));
        ctx.lineTo(X(xi), Y(G.H));
        ctx.bezierCurveTo(X(xi), Y(ty), X(xo), Y(ty), X(xo), Y(G.H + 0.05 * G.gs));
        ctx.lineTo(X(xo), Y(0));
        ctx.bezierCurveTo(X(xo), Y(by), X(xi), Y(by), X(xi), Y(-0.02 * G.gs));
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  function drawLid(ctx, V, G, st) {
    const gs = G.gs;
    const hx = G.cx - G.frame + 0.06 * gs;          // hinge post
    const full = 2 * G.frame - 0.12 * gs;
    const w = full * (1 - 0.86 * V.lid);
    const y0 = G.top + 0.02 * gs + 0.05 * gs * V.lid, y1 = y0 + 0.17 * gs;
    ctx.fillStyle = "#2c363b";
    ctx.fillRect(X(hx - 0.05 * gs), Y(y1 + 0.18 * gs), 0.1 * gs * R.s, (y1 + 0.18 * gs - G.top) * R.s);
    ctx.fillStyle = "#39464c";
    ctx.fillRect(X(hx), Y(y1), w * R.s, (y1 - y0) * R.s);
    ctx.strokeStyle = "#5b6d74"; ctx.lineWidth = 1;
    ctx.strokeRect(X(hx) + 0.5, Y(y1) + 0.5, w * R.s - 1, (y1 - y0) * R.s - 1);
    // refractory underside glows when the lid sits over a hot bath
    if (V.lid < 0.5 && V.metal > 0.3) {
      ctx.fillStyle = rgba(ramp(INC, Math.min(1300, 0.7 * st.Tl_C)), 0.55 * (1 - V.lid * 2));
      ctx.fillRect(X(hx + 0.04 * gs), Y(y0 + 0.035 * gs), (w - 0.08 * gs) * R.s, 0.035 * gs * R.s);
    }
  }
  function drawTiltedBath(ctx, V, G, st) {
    const tf = APP.fx.tapFrom;
    if (!tf || V.area <= 1e-4) return;
    const r = tiltedLiquid(G, V.tilt, V.area, st.D / 2);
    if (r.pts.length < 3) return;
    ctx.save();
    polyPath(ctx, r.pts, 0);
    const g = ctx.createLinearGradient(0, Y(r.L), 0, Y(r.L - 1.2 * G.gs));
    g.addColorStop(0, rgba(ramp(LIQ, tf.T + 20))); g.addColorStop(1, rgba(ramp(LIQ, tf.T - 120)));
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
  }
  function drawPlatform(ctx, V, G) {
    const y = G.platY, x0 = VIEW.x0 - 1, x1 = G.platX1;
    ctx.fillStyle = "#263036";
    ctx.fillRect(X(x0), Y(y), (x1 - x0) * R.s, 0.1 * G.gs * R.s);
    ctx.strokeStyle = "#3d4b51"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(x0), Y(y) + 0.5); ctx.lineTo(X(x1), Y(y) + 0.5); ctx.stroke();
    // support columns
    ctx.fillStyle = "#1e272b";
    for (const cxp of [G.cab[1] + 0.12 * G.gs, x1 - 0.12 * G.gs]) ctx.fillRect(X(cxp - 0.05 * G.gs), Y(y - 0.1 * G.gs), 0.1 * G.gs * R.s, (y - 0.1 * G.gs - G.floor) * R.s);
    // railing
    ctx.strokeStyle = "#35434a";
    ctx.beginPath(); ctx.moveTo(X(x0), Y(y + 0.9 * G.gs)); ctx.lineTo(X(G.pan[0] - 0.1 * G.gs), Y(y + 0.9 * G.gs)); ctx.stroke();
    for (let xr = VIEW.x0 + 0.1 * G.gs; xr < G.pan[0] - 0.1 * G.gs; xr += 0.55 * G.gs) { ctx.beginPath(); ctx.moveTo(X(xr), Y(y)); ctx.lineTo(X(xr), Y(y + 0.9 * G.gs)); ctx.stroke(); }
  }
  function drawSlagPan(ctx, V, G, st) {
    const [x0, x1] = G.pan, y0 = G.platY + 0.1 * G.gs, y1 = y0 + 0.28 * G.gs;
    ctx.beginPath();
    ctx.moveTo(X(x0), Y(y1)); ctx.lineTo(X(x1), Y(y1)); ctx.lineTo(X(x1 - 0.05 * G.gs), Y(y0)); ctx.lineTo(X(x0 + 0.05 * G.gs), Y(y0)); ctx.closePath();
    ctx.fillStyle = "#2a3236"; ctx.fill();
    ctx.strokeStyle = "#4a585e"; ctx.lineWidth = 1; ctx.stroke();
    const s = APP.sim;
    const f = clamp(s.cum.slag_out / 1000 / (0.02 * capT()), 0, 0.9);
    if (f > 0.01) {
      const lvl = lerp(y0 + 0.02 * G.gs, y1 - 0.03 * G.gs, f);
      ctx.fillStyle = V.ph === "deslag" ? "rgba(170,74,32,0.95)" : "rgba(70,46,34,0.95)";
      ctx.fillRect(X(x0 + 0.06 * G.gs), Y(lvl), (x1 - x0 - 0.12 * G.gs) * R.s, (lvl - y0 - 0.02 * G.gs) * R.s);
    }
  }
  function drawLadle(ctx, V, G, st) {
    const cx = V.ladleX, gs = G.gs, rim = G.floor + 1.12 * gs, bot = G.floor, wt = 0.55 * gs, wb = 0.47 * gs;
    if (cx - wt > VIEW.x1 + 0.5) return;
    const shape = (inset) => { ctx.beginPath(); ctx.moveTo(X(cx - wt + inset), Y(rim)); ctx.lineTo(X(cx + wt - inset), Y(rim)); ctx.lineTo(X(cx + wb - inset), Y(bot)); ctx.lineTo(X(cx - wb + inset), Y(bot)); ctx.closePath(); };
    shape(0); ctx.fillStyle = "#283034"; ctx.fill(); ctx.strokeStyle = "#4b595f"; ctx.lineWidth = 1; ctx.stroke();
    shape(0.05 * gs); ctx.fillStyle = "#4a3b33"; ctx.fill();
    shape(0.11 * gs); ctx.fillStyle = "#15191b"; ctx.fill();
    if (V.ladle > 0.005) {
      const T = APP.fx.tapFrom ? APP.fx.tapFrom.T : st.Tl_C;
      const top = lerp(bot, rim - 0.1 * gs, V.ladle);
      const k = (top - bot) / (rim - bot);
      const w = lerp(wb, wt, k) - 0.11 * gs;
      const cool = V.ph === "turnaround" || V.ph === "done" ? 0.25 * V.turnP : 0;
      const g = ctx.createLinearGradient(0, Y(top), 0, Y(bot));
      g.addColorStop(0, rgba(ramp(LIQ, T - 15 - 120 * cool))); g.addColorStop(1, rgba(ramp(LIQ, T - 150)));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(X(cx - w), Y(top)); ctx.lineTo(X(cx + w), Y(top)); ctx.lineTo(X(cx + wb - 0.11 * gs), Y(bot)); ctx.lineTo(X(cx - wb + 0.11 * gs), Y(bot)); ctx.closePath(); ctx.fill();
      if (V.ph !== "tap") { ctx.fillStyle = "rgba(52,36,28,0.92)"; ctx.fillRect(X(cx - w), Y(top) - 1, 2 * w * R.s, Math.max(2, 0.03 * gs * R.s)); }
    }
  }
  function drawFeeder(ctx, V, G, st, dt) {
    const gs = G.gs, y = G.top + 0.42 * gs;
    const park = G.cx - G.frame - 0.05 * gs, adv = G.cx - 0.2 * gs;
    const tip = lerp(park, adv, V.feeder);
    const x0 = tip - 2.3 * gs;
    // hopper and vibrator on the platform
    const hx = x0 + 0.15 * gs;
    ctx.fillStyle = "#2f3a3f";
    ctx.beginPath(); ctx.moveTo(X(hx), Y(y + 0.55 * gs)); ctx.lineTo(X(hx + 0.8 * gs), Y(y + 0.55 * gs)); ctx.lineTo(X(hx + 0.62 * gs), Y(y + 0.08 * gs)); ctx.lineTo(X(hx + 0.18 * gs), Y(y + 0.08 * gs)); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#4e5f66"; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = "#26303a";
    ctx.fillRect(X(hx + 0.2 * gs), Y(y - 0.02 * gs), 0.4 * gs * R.s, (y - 0.02 * gs - G.platY - 0.1 * gs) * R.s);
    // tray
    const shake = V.charging && !RM ? 0.006 * gs * Math.sin(R.time * 70) : 0;
    ctx.fillStyle = "#3b474d";
    ctx.fillRect(X(x0), Y(y + 0.06 * gs + shake), (tip - x0) * R.s, 0.06 * gs * R.s);
    ctx.strokeStyle = "#5b6c73"; ctx.strokeRect(X(x0) + 0.5, Y(y + 0.06 * gs + shake) + 0.5, (tip - x0) * R.s - 1, 0.06 * gs * R.s - 1);
    // scrap riding the tray
    if (V.charging && V.feeder > 0.6) {
      const fx = APP.fx;
      ctx.fillStyle = "#6a6a66";
      for (let k = 0; k < 18; k++) {
        const f = RM ? k / 18 : ((R.time * 0.35 + k / 18) % 1);
        const px = lerp(x0 + 0.9 * gs, tip, f);
        ctx.fillRect(X(px), Y(y + 0.1 * gs + 0.02 * gs * ((k * 37) % 3)), Math.max(2, 0.08 * gs * R.s), Math.max(1.5, 0.025 * gs * R.s));
      }
      fx.acc.scrap += (RM ? 0 : dt) * 14;
      while (fx.acc.scrap >= 1) {
        fx.acc.scrap -= 1;
        const pc = fx.pieces[Math.floor(Math.random() * fx.pieces.length)];
        spawn({ k: "scrap", x: tip + (Math.random() - 0.5) * 0.08 * gs, y: y + 0.06 * gs, vx: 0.25 + Math.random() * 0.4, vy: -0.2, g: 9.8, life: 0, max: 2, pc, a: Math.random() * 6, va: (Math.random() - 0.5) * 4 });
      }
    }
  }
  function drawBucket(ctx, V, G) {
    if (V.ph !== "charge") return;
    const q = V.chargeP, gs = G.gs;
    if (q < 0.1 || q > 0.92) return;
    const yIn = G.top + 0.35 * gs, yOut = VIEW.y1 + 1.4 * gs;
    let by;
    if (q < 0.35) by = lerp(yOut, yIn, ease((q - 0.1) / 0.25));
    else if (q < 0.78) by = yIn;
    else by = lerp(yIn, yOut, ease((q - 0.78) / 0.14));
    const open = ease((q - 0.42) / 0.08);
    const full = 1 - ease((q - 0.45) / 0.32);
    const hB = 0.95 * gs, wt = 0.72 * gs, wb = 0.6 * gs, cx = G.cx;
    ctx.strokeStyle = "#56656b"; ctx.lineWidth = Math.max(1, 0.02 * gs * R.s);
    ctx.beginPath(); ctx.moveTo(X(cx - wt + 0.1 * gs), Y(by + hB)); ctx.lineTo(X(cx), Y(by + hB + 0.6 * gs)); ctx.lineTo(X(cx + wt - 0.1 * gs), Y(by + hB)); ctx.moveTo(X(cx), Y(by + hB + 0.6 * gs)); ctx.lineTo(X(cx), Y(VIEW.y1 + 1)); ctx.stroke();
    if (full > 0.02) {
      ctx.fillStyle = "#4e4a45";
      ctx.beginPath(); ctx.moveTo(X(cx - wt + 0.05 * gs), Y(by + hB));
      for (let x = -wt + 0.05 * gs; x <= wt - 0.05 * gs; x += 0.1 * gs) ctx.lineTo(X(cx + x), Y(by + hB + full * (0.15 + 0.08 * Math.sin(x * 9 + 1)) * gs * (1 - (x / wt) ** 2)));
      ctx.lineTo(X(cx + wt - 0.05 * gs), Y(by + hB)); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "#3b464b"; ctx.strokeStyle = "#65777e"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(cx - wt), Y(by + hB)); ctx.lineTo(X(cx + wt), Y(by + hB)); ctx.lineTo(X(cx + wb), Y(by + 0.2 * gs)); ctx.lineTo(X(cx - wb), Y(by + 0.2 * gs)); ctx.closePath(); ctx.fill(); ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(X(cx + side * wb), Y(by + 0.2 * gs));
      ctx.rotate(side * open * 1.1);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(-side * wb * R.s, 0); ctx.quadraticCurveTo(-side * wb * 0.6 * R.s, 0.25 * gs * R.s, 0, 0.2 * gs * R.s); ctx.closePath();
      ctx.fillStyle = "#34404a"; ctx.fill(); ctx.strokeStyle = "#65777e"; ctx.stroke();
      ctx.restore();
    }
    if (!RM && q > 0.45 && q < 0.7) {
      APP.fx.acc.scrap += 0.8;
      while (APP.fx.acc.scrap >= 1) {
        APP.fx.acc.scrap -= 1;
        const pc = APP.fx.pieces[Math.floor(Math.random() * APP.fx.pieces.length)];
        spawn({ k: "scrap", x: cx + (Math.random() - 0.5) * 1.0 * gs, y: by + 0.2 * gs, vx: (Math.random() - 0.5) * 0.3, vy: -1 - Math.random(), g: 9.8, life: 0, max: 2, pc, a: Math.random() * 6, va: (Math.random() - 0.5) * 3 });
      }
    }
  }
  function drawTools(ctx, V, G, st) {
    const gs = G.gs, cx = G.cx, hw = st.D / 2;
    // sampler lance dips for the first part of the sample phase
    if (V.ph === "sample" && V.sampleP < 0.3) {
      const d = Math.sin(Math.PI * V.sampleP / 0.3);
      const tipY = lerp(G.top + 0.9 * gs, V.hL - 0.25 * gs, d);
      const x = cx + 0.25 * hw;
      ctx.strokeStyle = "#9aa7ad"; ctx.lineWidth = Math.max(2, 0.025 * gs * R.s);
      ctx.beginPath(); ctx.moveTo(X(x + 1.2 * gs), Y(VIEW.y1 + 0.5)); ctx.lineTo(X(x), Y(tipY)); ctx.stroke();
      ctx.fillStyle = "#c9b48a"; ctx.fillRect(X(x) - 3, Y(tipY) - 3, 6, 10);
    }
    // skimming rake during deslag
    if (V.ph === "deslag") {
      const sweep = RM ? 0.5 : 0.5 + 0.5 * Math.sin(R.time * 1.6);
      const tipX = cx + lerp(-hw * 0.6, hw * 0.55, sweep), tipY = V.hL + 0.05 * gs;
      ctx.strokeStyle = "#7e8c92"; ctx.lineWidth = Math.max(2, 0.02 * gs * R.s);
      ctx.beginPath(); ctx.moveTo(X(G.pan[0] - 0.4 * gs), Y(G.top + 1.1 * gs)); ctx.lineTo(X(tipX), Y(tipY)); ctx.stroke();
      ctx.fillStyle = "#8a969b"; ctx.fillRect(X(tipX) - 2, Y(tipY + 0.05 * gs), 4, 0.12 * gs * R.s);
      APP.fx.acc.slag += RM ? 0 : 0.12;
      if (APP.fx.acc.slag >= 1) { APP.fx.acc.slag = 0; spawn({ k: "slag", x: cx - hw + 0.05 * gs, y: G.top + 0.05 * gs, vx: -0.8 - Math.random() * 0.4, vy: 0.4, g: 9.8, life: 0, max: 1.5, r: 0.03 * gs }); }
    }
    // alloy additions right after the trim
    if (V.trimming && !RM) {
      for (let k = 0; k < 2; k++) spawn({ k: "alloy", x: cx + (Math.random() - 0.5) * hw, y: G.top + 0.8 * gs, vx: 0, vy: -1, g: 9.8, life: 0, max: 1.4, r: 0.02 * gs, c: ["#8d9297", "#3b3b3b", "#5f5a55"][Math.floor(Math.random() * 3)] });
    }
  }
  function drawStream(ctx, V, G, st) {
    if (!V.tapStream || !APP.fx.tapFrom) return;
    const T = APP.fx.tapFrom.T;
    const [sx, sy] = G.pivot;
    const lvl = lerp(G.floor, G.floor + 1.0 * G.gs, V.ladle);
    const w = 0.07 * G.gs, t = R.time;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createLinearGradient(X(sx - 0.3 * G.gs), 0, X(sx + 0.3 * G.gs), 0);
    glow.addColorStop(0, "rgba(255,160,70,0)"); glow.addColorStop(0.5, "rgba(255,180,90,0.32)"); glow.addColorStop(1, "rgba(255,160,70,0)");
    ctx.fillStyle = glow; ctx.fillRect(X(sx - 0.3 * G.gs), Y(sy), 0.6 * G.gs * R.s, (sy - lvl) * R.s);
    ctx.restore();
    ctx.fillStyle = rgba(ramp(LIQ, T + 20));
    ctx.beginPath();
    const n = 14;
    for (let k = 0; k <= n; k++) { const y = lerp(sy, lvl, k / n); const wob = RM ? 0 : 0.01 * G.gs * Math.sin(t * 20 + k); ctx.lineTo(X(sx + 0.03 * G.gs - w / 2 + wob), Y(y)); }
    for (let k = n; k >= 0; k--) { const y = lerp(sy, lvl, k / n); const wob = RM ? 0 : 0.01 * G.gs * Math.sin(t * 20 + k + 1.3); ctx.lineTo(X(sx + 0.03 * G.gs + w / 2 + wob), Y(y)); }
    ctx.closePath(); ctx.fill();
    if (!RM && Math.random() < 0.6) spawn({ k: "spark", x: sx + (Math.random() - 0.5) * 0.2 * G.gs, y: lvl + 0.03, vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random() * 2, g: 9.8, life: 0, max: 0.4, r: 0.02 * G.gs });
  }
  function spawn(p) { if (PARTS.length < 400) PARTS.push(p); }
  function particles(ctx, V, G, st, dt) {
    ctx.save();
    for (let i = PARTS.length - 1; i >= 0; i--) {
      const p = PARTS[i];
      p.life += dt;
      p.vy -= (p.g || 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      let dead = p.life > p.max;
      const inside = Math.abs(p.x - G.cx) < st.D / 2;
      const surf = Math.max(V.hL + V.hs, V.hL);
      if ((p.k === "scrap" || p.k === "alloy") && inside && p.y <= surf + 0.02) dead = true;
      if (p.k === "slag" && p.y <= G.platY + 0.25 * G.gs && p.x < G.pan[1]) dead = true;
      if (dead) { PARTS.splice(i, 1); continue; }
      if (p.k === "spark") {
        const f = 1 - p.life / p.max;
        ctx.fillStyle = `rgba(255,${190 + 50 * f | 0},${110 + 90 * f | 0},${0.9 * f})`;
        ctx.fillRect(X(p.x) - 1, Y(p.y) - 1, Math.max(1.5, p.r * R.s), Math.max(1.5, p.r * R.s));
      } else if (p.k === "scrap") {
        p.a += p.va * dt;
        ctx.save(); ctx.translate(X(p.x), Y(p.y)); ctx.rotate(p.a);
        ctx.fillStyle = rgba(p.pc.c);
        const Lp = Math.min(0.3, p.pc.len) * G.gs * R.s, h = Math.max(1.5, (p.pc.th || 0.06) * G.gs * R.s);
        ctx.fillRect(-Lp / 2, -h / 2, Lp, h);
        ctx.restore();
      } else if (p.k === "slag") {
        ctx.fillStyle = "rgba(190,90,40,0.95)";
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), Math.max(2, p.r * R.s), 0, Math.PI * 2); ctx.fill();
      } else if (p.k === "alloy") {
        ctx.fillStyle = p.c;
        ctx.fillRect(X(p.x) - 1.5, Y(p.y) - 1.5, Math.max(3, p.r * R.s), Math.max(3, p.r * R.s));
      }
    }
    ctx.restore();
  }
  function drawScaleBar(ctx, G) {
    const x0 = VIEW.x0 + 0.25 * G.gs, y = G.floor - 0.12 * G.gs;
    const L = 1.0 * R.s;
    ctx.strokeStyle = "#8e9ca1"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(x0), Y(y)); ctx.lineTo(X(x0) + L, Y(y)); ctx.moveTo(X(x0), Y(y) - 3); ctx.lineTo(X(x0), Y(y) + 3); ctx.moveTo(X(x0) + L, Y(y) - 3); ctx.lineTo(X(x0) + L, Y(y) + 3); ctx.stroke();
    ctx.fillStyle = "#a6b3b8"; ctx.font = '500 10.5px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
    ctx.textBaseline = "top"; ctx.fillText("1 m", X(x0) + L + 6, Y(y) - 6);
  }
  function drawLabels(ctx, V, G, st) {
    const small = R.W < 760;
    const fs = small ? 10 : 11;
    const dim = "rgba(170,186,192,0.9)", lit = "#eef4f6", bg = "rgba(12,16,18,0.74)";
    ctx.save();
    ctx.font = `500 ${fs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
    ctx.textBaseline = "middle";
    const put = (text, x, y, align, color, ax, ay) => {
      const w = ctx.measureText(text).width, h = fs + 7;
      const px = X(x), py = clamp(Y(y), 100, R.H - 12);
      const x0 = clamp(align === "right" ? px - w - 8 : align === "center" ? px - w / 2 - 4 : px, 4, R.W - w - 12);
      if (ax !== undefined) {
        ctx.strokeStyle = "rgba(170,186,192,0.45)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(align === "right" ? x0 + w + 8 : x0, py); ctx.lineTo(X(ax), Y(ay)); ctx.stroke();
        ctx.fillStyle = "rgba(210,222,226,0.8)"; ctx.beginPath(); ctx.arc(X(ax), Y(ay), 2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = bg; ctx.fillRect(x0, py - h / 2, w + 8, h);
      ctx.fillStyle = color; ctx.fillText(text, x0 + 4, py + 0.5);
    };
    const ph = V.ph, gs = G.gs, L = st.last || {};
    const upright = !V.tilt;
    const coilMW = (L.P || 0) * APP.cfg.fur.eta_ps * (1 - (L.eta_c || 0));
    if (upright) {
      put(V.on ? `COIL · ${fmt(coilMW, 1)} MW to water` : "COIL · water-cooled copper", G.cx - G.frame - 0.15 * gs, 0.55 * G.H, "right", V.on ? lit : dim, G.cx - G.coilOut + 0.02 * gs, 0.5 * G.H);
      put(`LINING · slag line ${fmt(1000 * st.t_sl)} mm`, G.cx + G.frame + 0.12 * gs, G.H + 0.32 * gs, "left", (st.t_sl - G.tmin) < 0.15 * (G.t0 - G.tmin) ? lit : dim, G.cx + hotFace(st, G, G.H) + 0.01 * gs, G.H);
      put("YOKE", G.cx + G.frame + 0.12 * gs, 0.22 * G.H, "left", dim, G.cx + (G.yokeIn + G.yokeOut) / 2, 0.25 * G.H);
      if (V.metal > 0.3 && V.hL > 0.12 * gs) put(`BATH ${fmt(st.Tl_C)} °C`, G.cx, Math.max(0.12 * gs, V.hL * 0.42), "center", lit);
      if (V.solid > 0.2 && V.hs > 0.1 * gs) {
        const x = G.cx - 0.2 * st.D, y = Math.min(V.hL + V.hs * 0.8, G.Hc - 0.1 * gs);
        put(`CHARGE ${fmt(V.solid, 1)} t · ${fmt(st.Ts_C)} °C`, G.cx - G.frame - 0.15 * gs, clamp(y, 0.75 * G.H, G.Hc - 0.5 * gs), "right", lit, x, y);
      }
      put(V.lid > 0.5 ? "LID OPEN" : "LID CLOSED", G.cx - G.frame + 0.1 * gs, G.top + 0.62 * gs, "left", dim);
    }
    put(V.charging ? `FEEDER · ${fmt(APP.cfg.fur.feeder_t_min, 1)} t/min` : "VIBRATING FEEDER", VIEW.x0 + 0.2 * gs, G.top + 1.2 * gs, "left", V.charging ? lit : dim);
    put("SLAG PAN", (G.pan[0] + G.pan[1]) / 2 - 0.2 * gs, G.platY - 0.3 * gs, "center", ph === "deslag" ? lit : dim, (G.pan[0] + G.pan[1]) / 2, G.platY + 0.12 * gs);
    put("CONVERTER", (G.cab[0] + G.cab[1]) / 2, G.floor + 1.38 * gs, "center", V.on ? lit : dim);
    if (V.ladleX < VIEW.x1 - 0.3 * gs) {
      const tf = APP.fx.tapFrom;
      put(V.ladle > 0.02 && tf ? `LADLE · ${fmt(V.ladle * tf.metal, 1)} t` : "LADLE", V.ladleX - 0.62 * gs, G.floor + 0.55 * gs, "right", V.tapStream ? lit : dim, V.ladleX - 0.5 * gs, G.floor + 0.7 * gs);
    }
    if (ph === "sample" && V.sampleP < 0.35) put("SAMPLE → SPECTROMETER", G.cx + 0.25 * st.D / 2 + 0.3 * gs, G.top + 0.75 * gs, "left", lit);
    if (V.trimming) {
      const k = APP.sim.trim_kg || {};
      put(`FeMn ${fmt(k.femn || 0)} · FeSi ${fmt(k.fesi || 0)} · C ${fmt(k.carb || 0)} kg`, G.cx + 0.3 * gs, G.top + 0.95 * gs, "left", lit);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ HUD, tiles, alarms
  function phaseTitle(s, st) {
    const ph = s.phase;
    if (ph === "charge") return "Charging · first basket";
    if (ph === "melt") return st.last && st.last.charging ? "Melting · feeding scrap" : "Melting";
    if (ph === "deslag") return "Deslagging";
    if (ph === "sample") return "Sampling · spectrometer";
    if (ph === "trim") return "Alloy trim";
    if (ph === "hold") return "Holding";
    if (ph === "superheat") return "Superheating to tap";
    if (ph === "tap") return "Tapping";
    if (ph === "turnaround") return st.metal_t > 1 ? "Turnaround · heel held" : "Turnaround";
    return "Heat complete";
  }
  function phaseLine(s, st) {
    const L = st.last || {}, ph = s.phase, p = s.p;
    if (L.outage && ph !== "charge" && ph !== "tap") return "Grid outage: converter off, bath losing heat";
    if (ph === "charge") return `Crane drops ${fmt(st.solid_t, 1)} t into the crucible · power off`;
    if (ph === "melt") return `${fmt(st.solid_t, 1)} t charge on ${fmt(st.metal_t, 1)} t liquid · ${fmt(L.P || 0, 1)} of ${fmt(L.P_av || 0, 1)} MW the coupling allows · ${fmt(st.rem_t, 1)} t still to charge`;
    if (ph === "deslag") return `Skimming ${fmt(st.slag_t * 1000)} kg of slag · bath ${fmt(st.Tl_C)} °C`;
    if (ph === "sample" && s.sample) return `C ${fmt(s.sample.C, 2)} · Si ${fmt(s.sample.Si, 2)} · Mn ${fmt(s.sample.Mn, 2)} % at ${fmt(s.sample.T_C)} °C`;
    if (ph === "trim") return `FeMn ${fmt(s.trim_kg.femn || 0)} · FeSi ${fmt(s.trim_kg.fesi || 0)} · carburizer ${fmt(s.trim_kg.carb || 0)} kg dissolving`;
    if (ph === "hold") return `${PRESETS[APP.setup.preset].delay}: ${fmt(Math.max(0, s.hold_left) / 60, 1)} min left at ${fmt(p.T_hold_C)} °C · ${fmt(L.P || 0, 2)} MW`;
    if (ph === "superheat") return `Bath ${fmt(st.Tl_C)} → ${fmt(p.T_tap_C)} °C at ${fmt(L.P || 0, 1)} MW`;
    if (ph === "tap" && s.tap) return `${fmt(s.tap.kg / 1000, 1)} t into ${PRESETS[APP.setup.preset].tapTo} at ${fmt(s.tap.T_C)} °C`;
    if (ph === "turnaround") return `Lining check · slag line ${fmt(1000 * st.t_sl)} mm · ${st.metal_t > 1 ? "heel kept hot" : "crucible cooling"}`;
    return "Ready for the next heat";
  }
  function updateUI() {
    const s = APP.sim, st = s.state(), L = st.last || {}, p = s.p, f = s.f;
    $("clk-t").textContent = mmss(s.t);
    $("clk-wall").textContent = hhmm(nowAbs());
    $("hud-phase").textContent = phaseTitle(s, st);
    $("hud-sub").textContent = phaseLine(s, st);
    $("hud-mw").textContent = fmt(L.P || 0, 1);
    const ban = $("banner");
    if (L.outage && s.phase !== "done") { ban.innerHTML = ICON.crit + "<span>Grid outage · converter off</span>"; ban.hidden = false; }
    else ban.hidden = true;
    const liquid = st.metal_t > 0.3;
    const active = ["melt", "deslag", "sample", "trim", "hold", "superheat"].includes(s.phase);
    $("v-bath").textContent = liquid ? fmt(st.Tl_C) : "–";
    const [lo, hi] = PRESETS[APP.setup.preset].Trange;
    const gp = (T) => (100 * clamp((T - lo) / (hi - lo), 0, 1)).toFixed(1) + "%";
    $("g-bath").style.width = liquid ? gp(st.Tl_C) : "0%";
    const liqC = st.liquidus_C;
    $("g-bath-liq").hidden = liqC === null;
    if (liqC !== null) $("g-bath-liq").style.left = gp(liqC);
    $("g-bath-aim").style.left = gp(p.T_tap_C);
    $("s-bath").textContent = `liquidus ${liqC === null ? "–" : fmt(liqC)} · tap aim ${fmt(p.T_tap_C)}`;
    const tb = $("t-bath");
    tb.classList.toggle("crit", s.flags.includes("bath_freezing") && active);
    tb.classList.toggle("warn", liquid && active && liqC !== null && st.Tl_C < liqC + 20 && !s.flags.includes("bath_freezing"));
    const P = L.P || 0, cap = s.env.cap_at(s.t), Pav = L.P_av || 0;
    $("v-power").textContent = fmt(P, 1);
    $("g-power").style.width = (100 * clamp(P / pMax(), 0, 1)).toFixed(1) + "%";
    $("g-power-av").style.left = (100 * clamp(Pav / pMax(), 0, 1)).toFixed(1) + "%";
    const capMk = $("g-power-cap");
    if (cap < pMax()) { capMk.hidden = false; capMk.style.left = (100 * clamp(cap / pMax(), 0, 1)).toFixed(1) + "%"; } else capMk.hidden = true;
    const gridLim = L.on && cap < pMax() && P >= cap - 1e-6;
    const coupLim = L.on && s.phase === "melt" && Pav < p.power_level * pMax() - 0.05 && P >= Pav - 1e-6;
    $("s-power").textContent = L.outage ? "outage: grid allows 0 MW" : gridLim ? `grid limit ${fmt(cap, 1)} MW · limiting` : coupLim ? `coupling allows ${fmt(Pav, 1)} of ${fmt(pMax())} MW` : `rated ${fmt(pMax())} MW${cap < pMax() ? ` · grid limit ${fmt(cap, 1)}` : ""}`;
    const tp = $("t-power");
    tp.classList.toggle("crit", !!L.outage);
    tp.classList.toggle("warn", !L.outage && !!gridLim);
    $("v-metal").textContent = fmt(st.metal_t, 1);
    $("s-metal").textContent = `capacity ${fmt(f.cap_t)} t${p.heel_frac > 0 ? ` · heel ${fmt(p.heel_frac * f.cap_t, 1)} t` : ""}`;
    $("v-solid").textContent = fmt(st.solid_t, 1);
    $("s-solid").textContent = st.solid_t > 0.05 ? `pile ${fmt(st.Ts_C)} °C · ${fmt(st.rem_t, 1)} t still to charge` : st.rem_t > 0.05 ? `${fmt(st.rem_t, 1)} t still to charge` : "all melted";
    $("v-eta").textContent = L.on ? fmt(100 * (L.eta_c || 0)) : "–";
    $("s-eta").textContent = `coupling ${fmt(L.c || 0, 2)} · ${fmt(L.f_Hz || 0)} Hz`;
    $("t-eta").classList.toggle("warn", !!L.on && (L.eta_c || 0) < 0.7);
    $("v-fill").textContent = fmt(100 * (st.fill || 0));
    $("s-fill").textContent = `charge ${fmt(s.plan.rho_b, 2)} t/m³ bulk`;
    $("t-fill").classList.toggle("warn", s.plan.rho_b < 1.3);
    const kwh = s.cum.MWh * 1000 / f.cap_t;
    $("v-kwh").textContent = fmt(kwh);
    $("s-kwh").textContent = `${fmt(s.cum.MWh, 2)} MWh · forecast ${APP.fc ? fmt(APP.fc.res.kWh_t) : "–"} kWh/t`;
    $("v-lining").textContent = fmt(1000 * st.t_sl);
    const left = APP.fc && APP.fc.res ? APP.fc.res.lining.heats_left : null;
    $("s-lining").textContent = `reline at ${fmt(1000 * f.t_min_m)} mm · ${left === null ? "–" : "~" + fmt(left)} heats left · hot zone ${fmt(st.T_lin_C)} °C`;
    const tl = $("t-lining");
    const margin = (st.t_sl - f.t_min_m) / (f.t0_m - f.t_min_m);
    tl.classList.toggle("crit", margin < 0.03);
    tl.classList.toggle("warn", margin >= 0.03 && margin < 0.12);
    $("v-c").textContent = liquid ? fmt(st.C_pct, st.C_pct >= 1 ? 2 : 3) : "–";
    const aim = CIF.GRADES[p.grade].aim;
    $("s-c").textContent = liquid ? `Si ${fmt(st.Si_pct, 2)} · Mn ${fmt(st.Mn_pct, 2)} % · aim C ${fmt(aim.C, 2)}` : `aim C ${fmt(aim.C, 2)} · Si ${fmt(aim.Si, 2)} · Mn ${fmt(aim.Mn, 2)} %`;
    const coilMW = P * f.eta_ps * (1 - (L.eta_c || 0));
    const linMW = (L.q_lin || 0) / 1000;
    $("v-water").textContent = fmt(coilMW + linMW, 2);
    $("s-water").textContent = `coil ${fmt(coilMW, 2)} · lining ${fmt(linMW, 2)} MW`;
  }
  function computeAlarms() {
    const s = APP.sim, st = s.state(), L = st.last || {}, out = [], p = s.p, f = s.f;
    const ph = s.phase, active = ["melt", "deslag", "sample", "trim", "hold", "superheat"].includes(ph);
    if (L.outage && ph !== "done") out.push(["crit", "Grid outage", "Converter power is 0 MW; the bath and the charge lose heat."]);
    if (s.flags.includes("bath_freezing")) out.push(["crit", "Bath froze", "The bath fell to its liquidus and part of it solidified."]);
    if (s.flags.includes("timeout")) out.push(["crit", "Heat timed out", "Tapped at the 300 min limit."]);
    const margin = (st.t_sl - f.t_min_m) / (f.t0_m - f.t_min_m);
    if (margin < 0.03) out.push(["crit", "Lining at reline limit", `Slag line ${fmt(1000 * st.t_sl)} mm against a ${fmt(1000 * f.t_min_m)} mm limit. Reline before the next heat.`]);
    else if (margin < 0.12) out.push(["warn", "Lining thin", `Slag line ${fmt(1000 * st.t_sl)} mm; about ${APP.fc && APP.fc.res ? fmt(APP.fc.res.lining.heats_left) : "–"} heats left.`]);
    if (s.flags.includes("short_tap")) out.push(["warn", "Short tap", "Less than half the capacity left the furnace."]);
    const cap = s.env.cap_at(s.t);
    if (!L.outage && L.on && cap < pMax() && (L.P || 0) >= cap - 1e-6) out.push(["warn", "Power limited", `Grid limit holds the converter at ${fmt(cap, 1)} MW of ${fmt(pMax())} MW.`]);
    if (ph === "melt" && L.on && (L.P_av || 0) < 0.72 * pMax() && (L.P || 0) >= (L.P_av || 0) - 1e-6) out.push(["warn", "Low coupling", `The converter can put only ${fmt(L.P_av, 1)} MW into this charge (${fmt(s.plan.rho_b, 2)} t/m³, ${fmt((st.Ts_C || 0))} °C pile).`]);
    if (active && st.metal_t > 1 && st.liquidus_C !== null && st.Tl_C < st.liquidus_C + 20 && !s.flags.includes("bath_freezing")) out.push(["warn", "Bath near liquidus", `${fmt(st.Tl_C)} °C against a liquidus of ${fmt(st.liquidus_C)} °C.`]);
    if (ph === "melt" && st.solid_t > 0.1 * f.cap_t && st.metal_t > 1 && st.Tl_C > p.T_tap_C + 20) out.push(["warn", "Bridging risk", "Superheated pool under unmelted charge: push the charge down."]);
    if (active && st.metal_t > 1 && st.Tl_C > p.T_tap_C + 40) out.push(["warn", "Bath overheated", "Lining wear roughly doubles every 50 °C."]);
    const r = APP.done ? APP.final : APP.fc && APP.fc.res;
    if (r && r.off_spec.length) {
      const g = CIF.GRADES[s.p.grade];
      for (const el of r.off_spec) {
        const base = el.split(" ")[0];
        const v = r.chem_pct[base];
        const lim = el.includes(" ") ? g.aim[base] : g.max[base];
        const why = el.endsWith("low") ? "The trim could not reach the aim." : "An induction furnace cannot remove it; only the charge (or dilution) can.";
        out.push(["warn", `${el.includes(" ") ? el : el + " over limit"}${APP.done ? "" : " (forecast)"}`, `${fmt(v, 3)} % against ${el.includes(" ") ? "an aim of" : "a limit of"} ${fmt(lim, 3)} % for ${g.name.toLowerCase()}. ${why}`]);
      }
    }
    return out;
  }
  function renderAlarms() {
    const list = computeAlarms();
    let h;
    if (!list.length) h = `<li class="ok">${ICON.ok}<span>No active alarms</span></li>`;
    else h = list.map(([k, t, d]) => `<li class="${k}">${ICON[k]}<span><span class="pri">${k === "crit" ? "Critical" : "Warning"}</span><b>${esc(t)}</b> · ${esc(d)}</span></li>`).join("");
    const el = $("alarms");
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
  }

  // ------------------------------------------------------------------ trends
  const CHARTS = [
    { id: "power", title: "Converter power", unit: "MW", series: [{ key: "P_MW", label: "Drawn", c: "--s1", d: 1 }, { key: "Pav", label: "Coupling allows", c: "--s2", d: 1 }] },
    { id: "temp", title: "Temperature", unit: "°C", series: [{ key: "T_C", label: "Bath", c: "--s1", d: 0 }, { key: "Ts_C", label: "Charge", c: "--s2", d: 0 }] },
    { id: "contents", title: "Crucible contents", unit: "t", series: [{ key: "metal_t", label: "Liquid", c: "--s1", d: 1 }, { key: "solid_t", label: "Charge", c: "--s2", d: 1 }] },
    { id: "freq", title: "Converter frequency", unit: "Hz · model", series: [{ key: "f_Hz", label: "Frequency", c: "--s1", d: 0 }] },
  ];
  const CH = {};
  function buildCharts() {
    const host = $("charts");
    host.innerHTML = CHARTS.map((c) => `<figure class="chart" id="ch-${c.id}"><figcaption><span class="ct">${c.title}<span>${c.unit}</span></span><span class="legend" id="lg-${c.id}"></span></figcaption><div class="plot"><svg id="sv-${c.id}" tabindex="0" role="img" aria-label="${c.title} over the heat, simulated and forecast"></svg><div class="tip" id="tp-${c.id}" hidden></div></div></figure>`).join("")
      + `<p class="chart-note" style="grid-column:1/-1">The frequency trace follows the load's inductance: low while the cold charge is magnetic, a step up at the Curie point, rising as the crucible fills with liquid and as the lining thins. Plants log it; phase 2 can use it as a soft sensor.</p>`;
    for (const c of CHARTS) {
      const svg = $("sv-" + c.id);
      CH[c.id] = { spec: c, svg, tip: $("tp-" + c.id), plot: svg.parentElement, geom: null };
      const onMove = (ev) => {
        const g = CH[c.id].geom;
        if (!g) return;
        const r = svg.getBoundingClientRect();
        const x = ev.clientX - r.left;
        APP.hoverT = clamp(((x - g.m.l) / g.iw) * g.xMax, 0, g.xMax); APP.hoverChart = c.id;
        drawCrosshairs();
      };
      svg.addEventListener("pointermove", onMove);
      svg.addEventListener("pointerdown", onMove);
      svg.addEventListener("pointerleave", () => { APP.hoverT = null; APP.hoverChart = null; drawCrosshairs(); });
      svg.addEventListener("keydown", (ev) => {
        const g = CH[c.id].geom;
        if (!g) return;
        if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
          ev.preventDefault();
          const base = APP.hoverT === null ? APP.sim.t / 60 : APP.hoverT;
          APP.hoverT = clamp(base + (ev.key === "ArrowLeft" ? -1 : 1), 0, g.xMax);
          APP.hoverChart = c.id;
          drawCrosshairs();
        } else if (ev.key === "Escape") { APP.hoverT = null; drawCrosshairs(); }
      });
      svg.addEventListener("focus", () => { if (APP.hoverT === null) { APP.hoverT = APP.sim.t / 60; APP.hoverChart = c.id; drawCrosshairs(); } });
      svg.addEventListener("blur", () => { APP.hoverT = null; APP.hoverChart = null; drawCrosshairs(); });
    }
  }
  function seriesArrays(key) {
    const s = APP.sim, fc = APP.fc;
    const hist = key === "Pav" ? APP.extra.Pav : s.log[key];
    const fut = fc ? (key === "Pav" ? fc.Pav : fc.log[key]) : null;
    return { th: s.log.t_min, vh: hist, tf: fc ? fc.log.t_min : null, vf: fut };
  }
  function xMaxMin() {
    const tEnd = APP.fc ? APP.fc.tEnd : 60;
    return Math.max(10, tEnd, APP.sim.t / 60);
  }
  function niceTicks(lo, hi, n) {
    const span = hi - lo;
    if (!(span > 0)) return [lo];
    const step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0))), err = step0 / mag;
    const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
    const out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9 * step; v += step) out.push(+v.toFixed(10));
    return out;
  }
  function tickFmt(v, step) { const d = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9)); return fmt(v, d); }
  function runs(bools, ts) {
    const out = [];
    let a = null;
    for (let i = 0; i < bools.length; i++) {
      if (bools[i] && a === null) a = Math.max(0, ts[i] - 1 / 6);
      if (!bools[i] && a !== null) { out.push([a, ts[i - 1]]); a = null; }
    }
    if (a !== null) out.push([a, ts[ts.length - 1]]);
    return out;
  }
  function pathD(ts, vs, i0, i1, xs, ys) {
    let d = "", pen = false;
    for (let i = i0; i < i1; i++) {
      const v = vs[i];
      if (v === null || v === undefined || !isFinite(v)) { pen = false; continue; }
      d += (pen ? "L" : "M") + xs(ts[i]).toFixed(1) + " " + ys(v).toFixed(1);
      pen = true;
    }
    return d;
  }
  function renderChart(id) {
    const ch = CH[id], spec = ch.spec, s = APP.sim, fc = APP.fc;
    const W = Math.max(220, ch.plot.clientWidth), H = 168;
    const m = { l: 42, r: 12, t: 12, b: 22 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const xMax = xMaxMin();
    const xs = (t) => m.l + (clamp(t, 0, xMax) / xMax) * iw;
    const n = s.log.t_min.length;
    const list = spec.series;
    const allVals = [];
    for (const se of list) {
      const a = seriesArrays(se.key);
      for (let i = 0; i < n; i++) if (a.vh[i] !== null && isFinite(a.vh[i])) allVals.push(a.vh[i]);
      if (a.vf) for (let i = Math.max(0, n - 1); i < a.vf.length; i++) if (a.vf[i] !== null && isFinite(a.vf[i])) allVals.push(a.vf[i]);
    }
    const vmax = allVals.length ? Math.max(...allVals) : 1;
    let lo = 0, hi = 1;
    if (id === "power") { lo = 0; hi = pMax() * 1.1; }
    else if (id === "temp") { lo = 0; hi = Math.ceil(Math.max(s.p.T_tap_C + 60, vmax + 20) / 200) * 200; }
    else if (id === "contents") { lo = 0; hi = Math.max(capT() * 1.08, vmax * 1.05); }
    else { const vals = allVals.filter((v) => v > 1); const mn = vals.length ? Math.min(...vals) : 150; lo = Math.floor(Math.min(mn - 10, 150) / 50) * 50; hi = Math.ceil(Math.max(s.f.f_rated_Hz * 1.12, vmax + 10) / 50) * 50; }
    const ys = (v) => m.t + ih - ((clamp(v, lo, hi) - lo) / (hi - lo)) * ih;
    const yt = niceTicks(lo, hi, 3);
    const ystep = yt.length > 1 ? yt[1] - yt[0] : 1;
    let g = "";
    for (const tv of yt) {
      const y = ys(tv).toFixed(1);
      if (tv !== lo) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" style="stroke:var(--grid)" stroke-width="1"/>`;
      g += `<text x="${m.l - 6}" y="${y}" text-anchor="end" dominant-baseline="middle">${tickFmt(tv, ystep)}</text>`;
    }
    const xstep = xMax > 70 ? 20 : xMax > 30 ? 10 : 5;
    g += `<text x="${W - m.r}" y="${H - 5}" text-anchor="end">min</text>`;
    for (let tv = 0; tv <= xMax + 1e-9; tv += xstep) {
      const x = xs(tv);
      if (x > W - m.r - 36) continue;
      g += `<text x="${x.toFixed(1)}" y="${H - 5}" text-anchor="${tv === 0 ? "start" : "middle"}">${tv}</text>`;
    }
    const outH = s.log.outage, tH = s.log.t_min;
    const bandsH = runs(outH, tH);
    const bandsF = fc ? runs(fc.log.outage.slice(n), fc.log.t_min.slice(n)) : [];
    for (const [a, b] of bandsH.concat(bandsF)) {
      const x0 = xs(a), x1 = Math.max(xs(b), x0 + 2);
      g += `<rect x="${x0.toFixed(1)}" y="${m.t}" width="${(x1 - x0).toFixed(1)}" height="${ih}" style="fill:var(--band)"/>`;
      if (id === "power" && x1 - x0 > 34) g += `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${m.t + 10}" text-anchor="middle">outage</text>`;
    }
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}" style="stroke:var(--axis)" stroke-width="1"/>`;
    const refLine = (v, label, anchorEnd) => {
      const y = ys(v).toFixed(1);
      g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" style="stroke:var(--ink-2)" stroke-width="1" stroke-dasharray="4 3"/>`;
      g += `<text x="${anchorEnd === false ? m.l + 4 : W - m.r}" y="${(+y - 5).toFixed(1)}" text-anchor="${anchorEnd === false ? "start" : "end"}" style="fill:var(--ink-2)">${label}</text>`;
    };
    if (id === "temp") {
      refLine(s.p.T_tap_C, `tap aim ${fmt(s.p.T_tap_C)}`);
      refLine(770, "Curie point 770", false);
      const a = { th: s.log.t_min, vh: s.log.Tliq_C, tf: fc ? fc.log.t_min : null, vf: fc ? fc.log.Tliq_C : null };
      const dH = pathD(a.th, a.vh, 0, n, xs, ys), dF = a.vf ? pathD(a.tf, a.vf, Math.max(0, n - 1), a.vf.length, xs, ys) : "";
      if (dH || dF) g += `<path d="${dH}${dF}" fill="none" style="stroke:var(--muted)" stroke-width="1" stroke-dasharray="2 3"/>`;
    }
    if (id === "contents") refLine(capT(), `capacity ${fmt(capT())} t`);
    if (id === "freq") refLine(s.f.f_rated_Hz, `rated ${fmt(s.f.f_rated_Hz)} Hz`);
    if (id === "power") {
      const capH = s.log.cap_MW, capF = fc ? fc.log.cap_MW : [];
      const allT = tH.concat(fc ? fc.log.t_min.slice(n) : []);
      const allC = capH.concat(fc ? capF.slice(n) : []);
      let d = "", pen = false, lastLbl = null;
      for (let i = 0; i < allT.length; i++) {
        const c = allC[i];
        if (c < pMax() - 1e-6) {
          const x = xs(allT[i]).toFixed(1), y = ys(c).toFixed(1);
          d += (pen ? `H${x}V${y}` : `M${x} ${y}`);
          pen = true;
          if (lastLbl === null) lastLbl = [x, y, c];
        } else pen = false;
      }
      if (d) {
        g += `<path d="${d}" fill="none" style="stroke:var(--ink-2)" stroke-width="1.25" stroke-dasharray="4 3"/>`;
        g += `<text x="${(+lastLbl[0] + 4).toFixed(1)}" y="${(+lastLbl[1] - 5).toFixed(1)}" style="fill:var(--ink-2)">grid limit ${fmt(lastLbl[2], 1)}</text>`;
      }
      g += `<text x="${W - m.r}" y="${(ys(pMax()) - 5).toFixed(1)}" text-anchor="end">rated ${fmt(pMax())}</text>`;
      g += `<line x1="${m.l}" x2="${W - m.r}" y1="${ys(pMax()).toFixed(1)}" y2="${ys(pMax()).toFixed(1)}" style="stroke:var(--axis)" stroke-width="1"/>`;
    }
    for (const se of list) {
      const a = seriesArrays(se.key);
      const dH = pathD(a.th, a.vh, 0, n, xs, ys);
      const dF = a.vf ? pathD(a.tf, a.vf, Math.max(0, n - 1), a.vf.length, xs, ys) : "";
      if (dF) g += `<path d="${dF}" fill="none" style="stroke:var(${se.c})" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round" opacity="0.6"/>`;
      if (dH) g += `<path d="${dH}" fill="none" style="stroke:var(${se.c})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      const lv = n ? a.vh[n - 1] : null;
      if (n && lv !== null && lv !== undefined && isFinite(lv) && !APP.done) g += `<circle cx="${xs(a.th[n - 1]).toFixed(1)}" cy="${ys(lv).toFixed(1)}" r="4" style="fill:var(${se.c});stroke:var(--panel)" stroke-width="2"/>`;
    }
    if (!APP.done) {
      const xn = xs(s.t / 60).toFixed(1);
      g += `<line x1="${xn}" x2="${xn}" y1="${m.t - 4}" y2="${m.t + ih}" style="stroke:var(--ink)" stroke-width="1" opacity="0.5"/>`;
      if (id === "power") g += `<text x="${xn}" y="${m.t - 5}" text-anchor="middle" style="fill:var(--ink-2)">now</text>`;
    }
    ch.svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    ch.svg.innerHTML = g + `<g class="xh"></g>`;
    ch.geom = { xs, ys, m, iw, ih, W, H, xMax, lo, hi };
  }
  function nearestIdx(ts, t) {
    let lo = 0, hi = ts.length - 1;
    if (hi < 0) return -1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] < t) lo = mid; else hi = mid; }
    return Math.abs(ts[lo] - t) <= Math.abs(ts[hi] - t) ? lo : hi;
  }
  function valueAt(key, t) {
    const a = seriesArrays(key), n = a.th.length;
    const nowT = n ? a.th[n - 1] : 0;
    if (t <= nowT + 1e-9 || !a.tf) { const i = nearestIdx(a.th, t); return i < 0 ? { v: null, f: false } : { v: a.vh[i], f: false, t: a.th[i] }; }
    const i = nearestIdx(a.tf, t);
    return i < 0 ? { v: null, f: true } : { v: a.vf[i], f: true, t: a.tf[i] };
  }
  function phaseAt(t) {
    const s = APP.sim, n = s.log.t_min.length;
    if (n && t <= s.log.t_min[n - 1]) return s.log.phase[nearestIdx(s.log.t_min, t)];
    if (APP.fc) return APP.fc.log.phase[nearestIdx(APP.fc.log.t_min, t)];
    return s.phase;
  }
  function drawCrosshairs() {
    for (const c of CHARTS) {
      const ch = CH[c.id];
      if (!ch.geom) continue;
      const gx = ch.svg.querySelector(".xh");
      const t = APP.hoverT;
      const list = c.series;
      if (t === null) { if (gx) gx.innerHTML = ""; ch.tip.hidden = true; legend(c, null); continue; }
      const { xs, ys, m, ih } = ch.geom;
      const x = xs(t);
      let h = `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${m.t}" y2="${m.t + ih}" style="stroke:var(--ink-2)" stroke-width="1"/>`;
      const vals = [];
      for (const se of list) {
        const r = valueAt(se.key, t);
        vals.push(r);
        if (r.v !== null && r.v !== undefined && isFinite(r.v)) h += `<circle cx="${xs(r.t).toFixed(1)}" cy="${ys(r.v).toFixed(1)}" r="4" style="fill:var(${se.c});stroke:var(--panel)" stroke-width="2"/>`;
      }
      if (gx) gx.innerHTML = h;
      legend(c, t, vals);
      if (APP.hoverChart === c.id) {
        const tip = ch.tip;
        const fc = vals.some((r) => r.f);
        let th = `<div class="t">${fmt(t, 1)} min · ${hhmm(APP.startAbs + t / 60)} · ${PHASE_NAME[phaseAt(t)] || ""}${fc ? " · forecast" : ""}</div>`;
        list.forEach((se, i) => {
          const r = vals[i];
          th += `<div class="r"><i class="key" style="background:var(${se.c})"></i><b>${r.v === null || r.v === undefined ? "–" : fmt(r.v, se.d)} ${c.unit.split(" ")[0]}</b><span>${se.label}</span></div>`;
        });
        tip.innerHTML = th;
        tip.hidden = false;
        const tw = tip.offsetWidth, pw = ch.plot.clientWidth;
        const left = x + 14 + tw > pw ? x - 14 - tw : x + 14;
        tip.style.left = clamp(left, 0, Math.max(0, pw - tw)) + "px";
      } else ch.tip.hidden = true;
    }
  }
  function legend(c, t, vals) {
    const el = $("lg-" + c.id);
    const list = c.series;
    const n = APP.sim.log.t_min.length;
    let h = "";
    if (list.length === 1) {
      const se = list[0];
      const v = t === null ? (n ? seriesArrays(se.key).vh[n - 1] : null) : vals[0].v;
      h = `<span class="li"><b>${v === null || v === undefined ? "–" : fmt(v, se.d)}</b>&nbsp;${t === null ? (APP.done ? "at end" : "now") : "at " + fmt(t, 1) + " min"}</span>`;
    } else {
      h = list.map((se, i) => {
        const v = t === null ? (n ? seriesArrays(se.key).vh[n - 1] : null) : vals[i].v;
        return `<span class="li"><i class="key" style="background:var(${se.c})"></i>${se.label} <b>${v === null || v === undefined ? "–" : fmt(v, se.d)}</b></span>`;
      }).join("");
    }
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
  }
  function renderCharts() { for (const c of CHARTS) renderChart(c.id); drawCrosshairs(); }

  // ------------------------------------------------------------------ phase strip
  function phaseRuns(phases, ts, i0, forecast) {
    const out = [];
    let cur = null;
    for (let i = i0; i < phases.length; i++) {
      const p = phases[i] === "done" ? "turnaround" : phases[i];
      const t0 = i === 0 ? 0 : ts[i - 1], t1 = ts[i];
      if (cur && cur.p === p) cur.b = t1;
      else { cur = { p, a: t0, b: t1, f: forecast }; out.push(cur); }
    }
    return out;
  }
  function renderStrip() {
    const svg = $("strip");
    const W = Math.max(260, svg.clientWidth || svg.parentElement.clientWidth), H = 64;
    const s = APP.sim, fc = APP.fc, n = s.log.t_min.length;
    const xMax = xMaxMin();
    const m = { l: 2, r: 2 };
    const xs = (t) => m.l + (clamp(t, 0, xMax) / xMax) * (W - m.l - m.r);
    const top = 20, h = 20;
    const segs = phaseRuns(s.log.phase, s.log.t_min, 0, false);
    if (fc && fc.log.phase.length > n) segs.push(...phaseRuns(fc.log.phase, fc.log.t_min, Math.max(0, n), true));
    let g = "";
    for (const sg of segs) {
      const x0 = xs(sg.a), x1 = xs(sg.b);
      const w = Math.max(0, x1 - x0 - 1);
      if (w <= 0) continue;
      g += `<rect x="${x0.toFixed(1)}" y="${top}" width="${w.toFixed(1)}" height="${h}" style="fill:var(${PHASE_VAR[sg.p]})" opacity="${sg.f ? 0.45 : 1}"/>`;
      const label = PHASE_NAME[sg.p];
      const tw = label.length * 6.4 + 8;
      if (w > tw) g += `<text x="${(x0 + w / 2).toFixed(1)}" y="${top + h / 2}" text-anchor="middle" dominant-baseline="middle" style="fill:var(${sg.f ? "--ink" : PHASE_INK[sg.p]});font:500 11px var(--f-ui)">${label}</text>`;
    }
    // top-up charges as small ticks, key events labelled
    const evs = s.events.map((e) => Object.assign({ f: false }, e));
    if (fc) for (const e of fc.events) if (e.t > s.t + 1e-6) evs.push(Object.assign({ f: true }, e));
    let lastRight = -1e9;
    for (const e of evs) {
      const x = xs(e.t / 60).toFixed(1);
      if (e.kind === "charge") { g += `<line x1="${x}" x2="${x}" y1="${top - 4}" y2="${top}" style="stroke:var(--ink-2)" stroke-width="1" opacity="${e.f ? 0.35 : 0.7}"/>`; continue; }
      if (e.kind === "flag") continue;
      const lbl = e.kind === "sample" ? "Sample" : e.kind === "trim" ? "Trim" : e.kind === "tap" ? "Tap" : e.kind === "delay" ? `+${fmt(e.min)} min` : "";
      if (!lbl) continue;
      g += `<line x1="${x}" x2="${x}" y1="${top - 6}" y2="${top + h}" style="stroke:var(--ink)" stroke-width="1" opacity="${e.f ? 0.45 : 0.9}"/>`;
      const half = lbl.length * 3.2 + 3;
      if (+x - half > lastRight + 4) {   // skip labels that would collide on a narrow strip
        g += `<text x="${x}" y="${top - 9}" text-anchor="middle" style="fill:var(--ink-2);font:500 11px var(--f-ui)">${lbl}</text>`;
        lastRight = +x + half;
      }
    }
    if (!APP.done) {
      const xn = xs(s.t / 60).toFixed(1);
      g += `<line x1="${xn}" x2="${xn}" y1="${top - 4}" y2="${top + h + 4}" style="stroke:var(--accent)" stroke-width="2"/>`;
    }
    const xstep = xMax > 70 ? 20 : xMax > 30 ? 10 : 5;
    g += `<text x="${W - m.r}" y="${top + h + 15}" text-anchor="end" style="fill:var(--muted);font:400 11px var(--f-ui)">min</text>`;
    for (let tv = 0; tv <= xMax + 1e-9; tv += xstep) {
      const x = xs(tv);
      if (x > W - m.r - 36) continue;
      g += `<text x="${x.toFixed(1)}" y="${top + h + 15}" text-anchor="${tv === 0 ? "start" : "middle"}" style="fill:var(--muted);font:400 11px var(--f-ui)">${tv}</text>`;
    }
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = g;
    const end = fc ? fc.tEnd : s.t / 60;
    $("strip-note").textContent = APP.done
      ? `Heat ${APP.heatNo}: ${hhmm(APP.startAbs)} → ${hhmm(APP.startAbs + end / 60)} · tap-to-tap ${fmt(end, 1)} min · ${s.n_charges} charges`
      : `Started ${hhmm(APP.startAbs)} · forecast tap at ${fc && fc.res ? fmt(fc.res.tap_time_min, 1) : "–"} min (${fc && fc.res ? hhmm(APP.startAbs + fc.res.tap_time_min / 60) : "–"}) · ticks = top-up charges · solid = done, faded = forecast`;
  }

  // ------------------------------------------------------------------ report
  const KPI = [
    { k: "Electricity", get: (r) => r.kWh_t, d: 0, u: "kWh/t", better: -1 },
    { k: "Tap-to-tap", get: (r) => r.tap_to_tap_min, d: 1, u: "min", better: -1 },
    { k: "Metal yield", get: (r) => r.yield_pct, d: 1, u: "%", better: 1 },
    { k: "Tap temperature", get: (r) => r.T_tap_C, d: 0, u: "°C", better: 0 },
    { k: "Cost", get: (r) => r.cost_total_usd_t, d: 0, u: "$/t", better: -1 },
    { k: "Lining wear", get: (r) => r.lining.wear_sl_mm, d: 2, u: "mm/heat", better: -1 },
    { k: "CO₂ in CBAM scope", get: (r) => r.co2_t_t.cbam_boundary, d: 3, u: "t/t", better: -1 },
    { k: "Productivity", get: (r) => r.productivity_t_h, d: 1, u: "t/h", better: 1 },
  ];
  const E_IN = [["electrical", "Electricity"], ["chem_carbon", "Carbon → CO, CO₂"], ["chem_iron", "Iron → FeO"], ["chem_Si_Mn", "Si, Mn oxidation"], ["FeO_reduction", "FeO reduction"], ["alloy_solution", "Alloy solution heat"], ["hot_charge", "Hot charge"]];
  const E_OUT = [["metal", "Liquid metal"], ["slag", "Slag"], ["fume", "Fume"], ["converter", "Converter"], ["coil", "Coil → cooling water"], ["lining_conduction", "Lining → cooling water"], ["radiation", "Radiation"], ["lining_storage", "Lining heat stored"], ["heel_change", "Heel change"]];
  const COSTS = [["electricity", "Electricity"], ["alloys", "FeSi, FeMn"], ["carburizer", "Carburizer"], ["refractory", "Lining (per heat)"], ["carbon_price", "CO₂ price"]];
  function barList(el, rows, d) {
    const vals = rows.map((r) => r[1]);
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    const span = hi - lo || 1;
    const z = ((0 - lo) / span) * 100;
    el.innerHTML = rows.map(([label, v]) => {
      const w = (Math.abs(v) / span) * 100;
      const left = v >= 0 ? z : z - w;
      return `<div class="brow"><span class="l" title="${esc(label)}">${esc(label)}</span><span class="tr">${lo < 0 ? `<i class="z" style="left:${z.toFixed(2)}%"></i>` : ""}<i class="b${v < 0 ? " neg" : ""}" style="left:${left.toFixed(2)}%;width:${Math.max(0.4, w).toFixed(2)}%"></i></span><span class="n">${fmt(v, d)}</span></div>`;
    }).join("");
  }
  function renderReport() {
    const r = APP.done ? APP.final : APP.fc && APP.fc.res;
    if (!r) return;
    const s = APP.sim;
    $("rep-title").textContent = APP.done ? `Heat ${APP.heatNo} report` : "Forecast at tap";
    $("rep-sub").textContent = APP.done
      ? `${fmt(r.tap_t, 1)} t tapped at ${fmt(r.T_tap_C)} °C · ${PRESETS[APP.setup.preset].label}`
      : `Look-ahead from the live state at t ${mmss(APP.fc.at || 0)} · re-runs after every change`;
    const B = APP.baseline;
    $("kpis").innerHTML = KPI.map((k) => {
      const v = k.get(r);
      let dl = `<span class="d">&nbsp;</span>`;
      if (B) {
        const dv = v - k.get(B.r);
        const tiny = Math.abs(dv) < Math.pow(10, -k.d) / 2;
        const cls = tiny || !k.better ? "" : (dv * k.better > 0 ? "good" : "bad");
        dl = tiny ? `<span class="d">same as baseline</span>` : `<span class="d ${cls}">${dv > 0 ? ICON.up : ICON.down}${(dv > 0 ? "+" : "−") + fmt(Math.abs(dv), k.d)} vs baseline</span>`;
      }
      return `<div class="kpi"><div class="k">${k.k}</div><div class="v">${fmt(v, k.d)}<small>${k.u}</small></div>${dl}</div>`;
    }).join("");
    $("btn-unpin").hidden = !B;
    $("btn-pin").textContent = B ? "Re-pin baseline" : "Pin as baseline";
    const ein = E_IN.map(([k, l]) => [l, r.energy_kWh_t.in[k] || 0]).filter((x) => Math.abs(x[1]) > 0.05);
    const eout = E_OUT.map(([k, l]) => [l, r.energy_kWh_t.out[k] || 0]).filter((x) => Math.abs(x[1]) > 0.05);
    barList($("e-in"), ein, 0);
    barList($("e-out"), eout, 0);
    const si = ein.reduce((a, b) => a + b[1], 0), so = eout.reduce((a, b) => a + b[1], 0);
    const useful = (r.energy_kWh_t.out.metal || 0) / (r.energy_kWh_t.in.electrical || 1);
    $("e-note").textContent = `In ${fmt(si)} = out ${fmt(so)} kWh/t · closes to ${Math.abs(r.closure_rel).toExponential(0)} of input · ${fmt(100 * useful)} % of the electricity ends up as heat in the metal${B ? ` · baseline ${fmt(B.r.kWh_t)} kWh/t` : ""}`;
    // chemistry
    const g = CIF.GRADES[s.p.grade];
    let th = `<thead><tr><th>Element</th><th class="r">Tap %</th><th class="r">${esc(g.name)}</th><th>Status</th></tr></thead><tbody>`;
    for (const el of ["C", "Si", "Mn"]) {
      const v = r.chem_pct[el] || 0, a = g.aim[el], t = g.tol[el];
      const st = v > a + t ? "High" : v < a - t ? "Low" : "On aim";
      th += `<tr><td>${el}</td><td class="r">${fmt(v, 3)}</td><td class="r">aim ${fmt(a, 2)} ± ${fmt(t, 2)}</td><td><span class="st ${st === "On aim" ? "good" : "bad"}">${st === "On aim" ? ICON.check : ICON.over}${st}</span></td></tr>`;
    }
    for (const el of ["P", "S", "Cu", "Sn", "Ni", "Cr", "Mo"]) {
      const v = r.chem_pct[el] || 0, lim = g.max[el], over = v > lim;
      th += `<tr><td>${el}</td><td class="r">${fmt(v, 3)}</td><td class="r">max ${fmt(lim, 3)}</td><td><span class="st ${over ? "bad" : "good"}">${over ? ICON.over : ICON.check}${over ? "Over limit" : "Within"}</span></td></tr>`;
    }
    $("chem-table").innerHTML = th + "</tbody>";
    const tk = r.trim_kg || {};
    const sm = r.sample_pct || {};
    $("chem-note").textContent = `No refining in an induction furnace: P, S and the residuals come straight from the charge. The sample read C ${fmt(sm.C, 2)} · Si ${fmt(sm.Si, 2)} · Mn ${fmt(sm.Mn, 2)} %; the trim added FeMn ${fmt(tk.femn || 0)} kg, FeSi ${fmt(tk.fesi || 0)} kg and carburizer ${fmt(tk.carb || 0)} kg${r.carb_kg_t > 0 && APP.cfg.pr.carb_early_frac > 0 ? ` (plus ${fmt(APP.sim.plan.carb_early_kg)} kg charged early)` : ""}. Slag ${fmt(r.slag_kg_t, 1)} kg/t with ${fmt(r.slag_FeO_pct, 1)} % FeO.`;
    const crow = COSTS.map(([k, l]) => [l, r.cost_usd_t[k] || 0]).filter((x) => x[1] > 0.005);
    barList($("cost-bars"), crow, 1);
    const conv = crow.reduce((a, b) => a + b[1], 0);
    $("cost-note").textContent = `Conversion ${fmt(conv, 1)} $/t + metallic charge ${fmt(r.cost_usd_t.metallics, 0)} $/t = ${fmt(r.cost_total_usd_t, 0)} $/t · metal value ${fmt(APP.cfg.eco.product_price)} $/t (illustrative)`;
    const c = r.co2_t_t;
    $("co2").innerHTML = [["Direct (fume: carbon to CO₂)", c.direct], ["Precursors (pig iron, DRI, FeMn)", c.precursors], ["CBAM scope total", c.cbam_boundary, "tot"], [`Grid electricity (${fmt(s.env.grid_ef, 2)} t/MWh)`, c.electricity]]
      .map(([l, v, cls]) => `<div class="line ${cls || ""}"><span>${l}</span><span>${fmt(v, 3)}</span></div>`).join("");
  }

  // ------------------------------------------------------------------ grid panel, tariff, line delays
  function syncGridControls() {
    const rng = $("rng-cap");
    rng.min = String(Math.max(0.5, Math.round(pMax() * 0.1 * 2) / 2));
    rng.max = String(pMax());
    rng.step = pMax() > 10 ? "0.5" : "0.25";
    rng.value = String(APP.grid.cap === null ? pMax() : APP.grid.cap);
    $("out-cap").textContent = APP.grid.cap === null ? "No limit" : `${fmt(APP.grid.cap, 1)} MW`;
    const q = $("cap-quick");
    const opts = [[null, "No limit"], [0.75, "75 %"], [0.5, "50 %"]];
    q.innerHTML = opts.map(([f, l]) => `<button class="btn" type="button" data-f="${f === null ? "" : f}">${l}</button>`).join("");
    $("price-cap").textContent = TARIFF[APP.tariff].note;
    $("sel-tariff").value = APP.tariff;
  }
  function setCap(v) {
    APP.grid.cap = v === null || v >= pMax() - 1e-9 ? null : v;
    APP.sim.env.cap_MW = APP.grid.cap === null ? 1.0e9 : APP.grid.cap;
    $("rng-cap").value = String(APP.grid.cap === null ? pMax() : APP.grid.cap);
    $("out-cap").textContent = APP.grid.cap === null ? "No limit" : `${fmt(APP.grid.cap, 1)} MW`;
    scheduleForecast();
  }
  function addEvent() {
    const off = +$("ev-start").value, dur = +$("ev-dur").value, frac = +$("ev-cap").value;
    const a = nowAbs() + off / 60, b = a + dur / 60;
    APP.grid.events.push({ id: ++APP.grid.seq, a, b, cap: frac * pMax() });
    APP.sim.env.windows = envWindows();
    renderEvents();
    scheduleForecast();
  }
  function removeEvent(id) {
    APP.grid.events = APP.grid.events.filter((e) => e.id !== id);
    APP.sim.env.windows = envWindows();
    renderEvents();
    scheduleForecast();
  }
  function renderEvents() {
    const now = nowAbs();
    const ul = $("events");
    const evs = APP.grid.events.filter((e) => e.b > APP.startAbs);
    const h = evs.map((e) => {
      const live = e.a <= now && now < e.b, past = e.b <= now;
      const what = e.cap <= 0 ? "outage" : `limit ${fmt(e.cap, 1)} MW`;
      return `<li class="${live ? "live" : ""}"><span>${hhmm(e.a)}–${hhmm(e.b)} · ${what}${live ? " · now" : past ? " · over" : ""}</span><button class="btn" type="button" data-id="${e.id}" aria-label="Remove grid event ${hhmm(e.a)} to ${hhmm(e.b)}">Remove</button></li>`;
    }).join("");
    if (ul.dataset.h !== h) { ul.innerHTML = h; ul.dataset.h = h; }
  }
  function setTariff(key) {
    APP.tariff = key;
    const T = TARIFF[key];
    APP.sim.env.price = T.price();
    APP.sim.env.grid_ef = T.ef;
    APP.cfg.env.price = APP.sim.env.price; APP.cfg.env.grid_ef = T.ef;
    $("price-cap").textContent = T.note;
    APP.dirty.price = true;
    scheduleForecast();
    renderPreview();
  }
  function addDelay(min) {
    const s = APP.sim;
    if (["tap", "turnaround", "done"].includes(s.phase)) return;
    s.addDelay(min);
    APP.delays += min;
    $("out-delay").textContent = `+${fmt(APP.delays)} min this heat`;
    scheduleForecast();
  }
  function renderPrice() {
    const svg = $("price-svg");
    const W = Math.max(220, svg.clientWidth || 300), H = 64;
    const price = APP.sim.env.price;
    const pm = Math.max(...price) * 1.1 || 1;
    const m = { l: 2, r: 2, t: 4, b: 16 };
    const bw = (W - m.l - m.r) / 24;
    const start = APP.startAbs, end = APP.startAbs + (APP.fc ? APP.fc.tEnd : 60) / 60, now = nowAbs();
    let g = "";
    for (let hr = 0; hr < 24; hr++) {
      const v = price[hr];
      const h = ((H - m.t - m.b) * v) / pm;
      const x = m.l + hr * bw;
      let inHeat = false;
      for (let d = -1; d <= 1; d++) { const a = hr + 24 * (Math.floor(start / 24) + d); if (a + 1 > start && a < end) inHeat = true; }
      g += `<rect x="${(x + 1).toFixed(1)}" y="${(H - m.b - h).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" style="fill:var(${inHeat ? "--s1" : "--axis"})"><title>${String(hr).padStart(2, "0")}:00 · $${fmt(v)}/MWh</title></rect>`;
    }
    for (const hr of [0, 6, 12, 18]) g += `<text x="${(m.l + hr * bw + 1).toFixed(1)}" y="${H - 3}" style="fill:var(--muted);font:400 10.5px var(--f-ui)">${String(hr).padStart(2, "0")}:00</text>`;
    const xn = m.l + mod24(now) * bw;
    g += `<line x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="${m.t}" y2="${H - m.b}" style="stroke:var(--ink)" stroke-width="1.5"/>`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = g;
    const r = APP.done ? APP.final : APP.fc && APP.fc.res;
    const avg = r && r.MWh > 0 ? (r.cost_usd_t.electricity * r.tap_t) / r.MWh : null;
    $("price-avg").textContent = avg !== null ? `heat average $${fmt(avg)}/MWh · highlighted hours = this heat` : "";
  }

  // ------------------------------------------------------------------ setpoints
  function spDefs() {
    const iron = APP.setup.preset === "iron";
    return [
      { k: "power", label: "Melting power", unit: "% of rating", min: 30, max: 100, step: 5, d: 0 },
      { k: "lid", label: "Lid left open (melt and hold)", unit: "% of time", min: 0, max: 100, step: 10, d: 0 },
      { k: "T_tap", label: "Tap temperature aim", unit: "°C", min: iron ? 1440 : 1600, max: iron ? 1580 : 1720, step: 5, d: 0 },
      { k: "T_hold", label: "Hold temperature", unit: "°C", min: iron ? 1380 : 1540, max: iron ? 1500 : 1640, step: 5, d: 0 },
      { k: "feeder", label: "Feeder rate", unit: "t/min", min: iron ? 0.2 : 0.5, max: iron ? 1.6 : 4.0, step: iron ? 0.1 : 0.25, d: 1 },
    ];
  }
  function renderSetpoints() {
    const host = $("sp-grid");
    const defs = spDefs();
    const sig = APP.setup.preset;
    if (host.dataset.built !== sig) {
      host.innerHTML = defs.map((d) => `<div class="field"><div class="field-top"><label for="sp-${d.k}">${d.label}</label><output id="spo-${d.k}" for="sp-${d.k}"></output></div><input type="range" id="sp-${d.k}" min="${d.min}" max="${d.max}" step="${d.step}"></div>`).join("");
      host.dataset.built = sig;
      for (const d of defs) {
        $("sp-" + d.k).addEventListener("input", (ev) => {
          const v = +ev.target.value;
          APP.sp[d.k] = v;
          $("spo-" + d.k).textContent = `${fmt(v, d.d)} ${d.unit}`;
          applySetpoints();
        });
      }
    }
    for (const d of defs) {
      $("sp-" + d.k).value = String(APP.sp[d.k]);
      $("spo-" + d.k).textContent = `${fmt(APP.sp[d.k], d.d)} ${d.unit}`;
    }
  }
  function applySetpoints() {
    const pr = APP.cfg.pr, sp = APP.sp;
    pr.power_level = sp.power / 100; pr.lid_open_frac = sp.lid / 100; pr.T_tap_C = sp.T_tap; pr.T_hold_C = sp.T_hold;
    APP.cfg.fur.feeder_t_min = sp.feeder;
    scheduleForecast();
    renderPreview();
  }

  // ------------------------------------------------------------------ setup (charge)
  function draftEqualsSetup() { return JSON.stringify(APP.draft) === JSON.stringify(APP.setup); }
  function updateApplyNote() {
    $("apply-note").textContent = draftEqualsSetup() ? "The running heat uses this charge." : "Edited: the running heat still uses the previous charge.";
    const stale = APP.mc.key && APP.mc.key !== mcKey();
    $("mc-stale").hidden = !stale;
    if (stale) $("mc-stale").textContent = "The charge changed since this run. Run again to update.";
  }
  function renderSetup() {
    const D = APP.draft, lib = CIF.library(), mkt = PRESETS[D.preset];
    const host = $("mix");
    host.innerHTML = `<div class="mixrow mixhead"><span>Material</span><span class="pr">$/t</span><span>Share of charge</span><span></span></div>`
      + mkt.materials.map((k) => `<div class="mixrow"><label class="nm" for="mx-${k}" title="${esc(lib[k].name)}">${esc(SHORT[k] || lib[k].name)}</label><span class="pr">${fmt(lib[k].price)}</span><input type="range" id="mx-${k}" min="0" max="100" step="1" value="${D.mix[k] || 0}"><output id="mxo-${k}" for="mx-${k}"></output></div>`).join("");
    for (const k of mkt.materials) {
      $("mx-" + k).addEventListener("input", (ev) => { D.mix[k] = +ev.target.value; updateMixOutputs(); renderPreview(); updateApplyNote(); });
    }
    const gsel = $("sel-grade");
    gsel.innerHTML = mkt.grades.map((g) => `<option value="${g}">${esc(CIF.GRADES[g].name)}</option>`).join("");
    gsel.value = D.grade;
    const sel = $("sel-start");
    const cur = hhmm(APP.startAbs);
    let o = `<option value="">Keep ${cur}</option>`;
    for (let h = 0; h < 24; h++) o += `<option value="${h}">${String(h).padStart(2, "0")}:00</option>`;
    sel.innerHTML = o;
    sel.value = D.startH === null ? "" : String(D.startH);
    $("rng-pack").value = String(D.pack);
    $("rng-heel").value = String(D.heel);
    updateMixOutputs();
    renderPreview();
    updateApplyNote();
  }
  function packLabel(D) {
    const cfg = buildConfig(D, APP.sp, APP.tariff);
    let rb = 0;
    try { rb = CIF.makePlan(cfg.fur, cfg.pr, cfg.lib).rho_b; } catch (e) { rb = 0; }
    const word = D.pack < 0.85 ? "loose" : D.pack > 1.15 ? "baled / briquetted" : "cut to size";
    return `${word} · ${fmt(rb, 2)} t/m³`;
  }
  function updateMixOutputs() {
    const D = APP.draft, mkt = PRESETS[D.preset];
    const tot = mkt.materials.reduce((a, k) => a + (D.mix[k] || 0), 0);
    for (const k of mkt.materials) $("mxo-" + k).textContent = tot > 0 ? fmt((100 * (D.mix[k] || 0)) / tot) + " %" : "–";
    $("out-pack").textContent = packLabel(D);
    $("out-heel").textContent = D.heel > 0 ? `${fmt(D.heel)} % · ${fmt(D.heel / 100 * CIF.preset(D.preset)[0].cap_t, 1)} t` : "none (batch melting)";
  }
  function renderPreview() {
    const D = APP.draft;
    const cfg = buildConfig(D, APP.sp, APP.tariff);
    const el = $("preview");
    let plan;
    try { plan = CIF.makePlan(cfg.fur, cfg.pr, cfg.lib); } catch (e) { el.textContent = "Add at least one metallic material."; return; }
    let met = 0, cost = 0;
    for (const [k, kg] of Object.entries(plan.charge)) { met += kg; cost += (kg / 1000) * cfg.lib[k].price; }
    const tapT = (plan.target_kg - plan.heel_kg) / 1000;
    if (!(met > 0) || !(tapT > 0)) { el.textContent = "Add at least one metallic material."; return; }
    const g = CIF.GRADES[D.grade];
    const e = plan.exp_pct;
    const aimParts = ["C", "Si", "Mn"].map((k) => {
      const v = e[k], a = g.aim[k], t = g.tol[k];
      const cls = v > a + t ? "bad" : v < a - t ? "" : "good";
      const note = v > a + t ? " ▲ cannot remove" : v < a - t ? " → trim" : "";
      return `${k} <b class="${cls}">${fmt(v, 2)}</b>${note}`;
    });
    const limParts = ["P", "S", "Cu", "Sn", "Cr"].map((k) => {
      const v = e[k], lim = g.max[k], over = v > lim;
      return `${k} <b class="${over ? "bad" : ""}">${fmt(v, 3)}</b>${over ? " ▲" : ""}`;
    });
    const rb = plan.rho_b;
    el.innerHTML = `<span>Charge <b>${fmt(met / 1000, 1)} t</b> for ${fmt(tapT, 1)} t tapped (planned yield ${fmt((100 * tapT * 1000) / met, 1)} %) · <b>$${fmt(cost / tapT)}</b> per t metal · bulk <b class="${rb < 1.3 ? "warn" : "good"}">${fmt(rb, 2)} t/m³</b>${rb < 1.3 ? " (below 1.3: poor coupling, more charges)" : ""}</span>`
      + `<span>Melt-down chemistry, % (vs ${esc(g.name.toLowerCase())}): ${aimParts.join(" · ")}</span>`
      + `<span>Cannot be corrected: ${limParts.join(" · ")}</span>`
      + (plan.carb_early_kg > 0 ? `<span>Carburizer with the first basket: <b>${fmt(plan.carb_early_kg)} kg</b></span>` : "")
      + `<span class="muted">Nominal analyses; the Monte Carlo shows the spread.</span>`;
  }

  // ------------------------------------------------------------------ workers (Monte Carlo, campaign)
  let WORKER_URL = null;
  function workerUrl() {
    if (WORKER_URL) return WORKER_URL;
    const src = $("eaf-model").textContent + "\n;" + $("cif-model").textContent + "\n;(" + function () {
      self.onmessage = function (e) {
        const d = e.data, C = self.CIF;
        const fur = C.IFurnace(d.fur), pr = C.IPractice(d.pr), env = C.Environment(d.env), eco = C.IEconomics(d.eco);
        if (d.kind === "mc") {
          const base = d.lib, rng = C.makeRng(d.seed);
          const plan = C.makePlan(fur, pr, base);
          const rows = [];
          for (let i = 0; i < d.n; i++) {
            const lib = {};
            for (const k of Object.keys(base)) lib[k] = self.EAF.sampleMaterial(base[k], rng);
            const r = new C.HeatSim(fur, pr, env, eco, { lib, plan, lining: d.lining, log_dt: 1e9 }).run();
            rows.push({ kWh: r.kWh_t, y: r.yield_pct, t2t: r.tap_to_tap_min, cost: r.cost_total_usd_t, chem: r.chem_pct, off: r.off_spec });
            if ((i + 1) % 10 === 0 || i + 1 === d.n) self.postMessage({ type: "progress", done: i + 1, n: d.n });
          }
          self.postMessage({ type: "done", rows });
        } else {
          let lin = d.lining, heel = null;
          const rows = [];
          for (let i = 0; i < d.max; i++) {
            const sim = new C.HeatSim(fur, pr, env, eco, { lib: d.lib, lining: lin, heel, log_dt: 1e9 });
            const r = sim.run();
            rows.push({ n: lin.heats + 1, kWh: r.kWh_t, t_sl: 1000 * sim.t_sl, t_w: 1000 * sim.t_w, wear: r.lining.wear_sl_mm, T: r.T_tap_C, t2t: r.tap_to_tap_min, tap: r.tap_t, refr: r.cost_usd_t.refractory, cost: r.cost_total_usd_t });
            lin = sim.liningState();
            heel = sim.heelState();
            env.clock_start_h = (env.clock_start_h + r.tap_to_tap_min / 60) % 24;
            if ((i + 1) % 5 === 0) self.postMessage({ type: "progress", done: i + 1, n: d.max });
            if (lin.t_sl <= fur.t_min_m) break;
          }
          self.postMessage({ type: "done", rows });
        }
      };
    }.toString() + ")();";
    WORKER_URL = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    return WORKER_URL;
  }
  function runWorker(job, onProgress, onDone) {
    let w = null;
    try { w = new Worker(workerUrl()); } catch (e) { w = null; }
    if (w) {
      w.onmessage = (ev) => {
        const d = ev.data;
        if (d.type === "progress") onProgress(d.done / d.n);
        else if (d.type === "done") { w.terminate(); onDone(d.rows); }
      };
      w.onerror = () => { w.terminate(); runInline(job, onProgress, onDone); };
      w.postMessage(job);
    } else runInline(job, onProgress, onDone);
  }
  function runInline(job, onProgress, onDone) {
    const C = CIF;
    const fur = C.IFurnace(job.fur), pr = C.IPractice(job.pr), env = C.Environment(job.env), eco = C.IEconomics(job.eco);
    const rows = [];
    let i = 0, lin = job.lining, heel = null, stop = false;
    const rng = CIF.makeRng(job.seed || 1);
    const plan = job.kind === "mc" ? C.makePlan(fur, pr, job.lib) : null;
    const total = job.kind === "mc" ? job.n : job.max;
    const chunk = () => {
      const t0 = performance.now();
      while (i < total && !stop && performance.now() - t0 < 30) {
        if (job.kind === "mc") {
          const lib = {};
          for (const k of Object.keys(job.lib)) lib[k] = window.EAF.sampleMaterial(job.lib[k], rng);
          const r = new C.HeatSim(fur, pr, env, eco, { lib, plan, lining: job.lining, log_dt: 1e9 }).run();
          rows.push({ kWh: r.kWh_t, y: r.yield_pct, t2t: r.tap_to_tap_min, cost: r.cost_total_usd_t, chem: r.chem_pct, off: r.off_spec });
        } else {
          const sim = new C.HeatSim(fur, pr, env, eco, { lib: job.lib, lining: lin, heel, log_dt: 1e9 });
          const r = sim.run();
          rows.push({ n: lin.heats + 1, kWh: r.kWh_t, t_sl: 1000 * sim.t_sl, t_w: 1000 * sim.t_w, wear: r.lining.wear_sl_mm, T: r.T_tap_C, t2t: r.tap_to_tap_min, tap: r.tap_t, refr: r.cost_usd_t.refractory, cost: r.cost_total_usd_t });
          lin = sim.liningState(); heel = sim.heelState();
          env.clock_start_h = (env.clock_start_h + r.tap_to_tap_min / 60) % 24;
          if (lin.t_sl <= fur.t_min_m) stop = true;
        }
        i++;
      }
      onProgress(i / total);
      if (i < total && !stop) setTimeout(chunk, 0); else onDone(rows);
    };
    chunk();
  }
  function mcKey() { return JSON.stringify([APP.draft, APP.sp, APP.tariff, $("mc-n").value]); }
  function jobBase() {
    const cfg = buildConfig(APP.draft, APP.sp, APP.tariff);
    const env = { clock_start_h: mod24(APP.startAbs), cap_MW: APP.grid.cap === null ? 1.0e9 : APP.grid.cap, windows: [], price: cfg.env.price.slice(), grid_ef: cfg.env.grid_ef };
    return { fur: cfg.fur, pr: cfg.pr, env, eco: cfg.eco, lib: cfg.lib, lining: APP.sim.liningState ? Object.assign({}, APP.lining0) : null };
  }
  function runMC() {
    if (APP.mc.running) return;
    const job = Object.assign(jobBase(), { kind: "mc", n: +$("mc-n").value, seed: 17 });
    const key = mcKey();
    APP.mc.running = true;
    $("btn-mc").disabled = true;
    $("mc-bar").style.width = "0%";
    $("mc-stat").textContent = `Running ${job.n} heats…`;
    runWorker(job, (f) => { $("mc-bar").style.width = (100 * f).toFixed(0) + "%"; }, (rows) => {
      APP.mc.running = false;
      $("btn-mc").disabled = false;
      APP.mc.rows = rows; APP.mc.key = key; APP.mc.grade = APP.draft.grade;
      $("mc-bar").style.width = "100%";
      renderMC();
      updateApplyNote();
    });
  }
  function renderMC() {
    const rows = APP.mc.rows;
    if (!rows) return;
    const el = $("mc-el").value;
    const g = CIF.GRADES[APP.mc.grade || APP.draft.grade];
    const lim = g.max[el];
    const xs0 = rows.map((r) => r.chem[el] || 0);
    const pOver = xs0.filter((v) => v > lim).length / rows.length;
    const P = (q, arr) => CIF.percentile(arr, q);
    const host = $("mc-hist");
    const W = Math.max(240, host.clientWidth || 320), H = 190;
    const m = { l: 34, r: 12, t: 16, b: 24 };
    const lo = Math.min(...xs0, lim) * 0.96, hi = Math.max(...xs0, lim) * 1.04;
    const nb = 22, bw = (hi - lo) / nb;
    const counts = new Array(nb).fill(0);
    for (const v of xs0) counts[Math.min(nb - 1, Math.max(0, Math.floor((v - lo) / bw)))]++;
    const cmax = Math.max(...counts, 1);
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const X_ = (v) => m.l + ((v - lo) / (hi - lo)) * iw;
    const Y_ = (c) => m.t + ih - (c / cmax) * ih;
    let s = "";
    for (const c of niceTicks(0, cmax, 3)) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y_(c).toFixed(1)}" y2="${Y_(c).toFixed(1)}" style="stroke:var(${c === 0 ? "--axis" : "--grid"})"/><text x="${m.l - 6}" y="${Y_(c).toFixed(1)}" text-anchor="end" dominant-baseline="middle">${c}</text>`;
    const xl = X_(lim);
    if (xl < W - m.r) s += `<rect x="${xl.toFixed(1)}" y="${m.t}" width="${(W - m.r - xl).toFixed(1)}" height="${ih}" style="fill:var(--band)"/>`;
    const barW = Math.min(24, iw / nb - 2);
    for (let i = 0; i < nb; i++) {
      if (!counts[i]) continue;
      const cx = X_(lo + (i + 0.5) * bw), y = Y_(counts[i]), h = m.t + ih - y;
      const r = Math.min(4, h, barW / 2);
      const x0 = cx - barW / 2;
      s += `<path d="M${x0.toFixed(1)} ${(m.t + ih).toFixed(1)}V${(y + r).toFixed(1)}Q${x0.toFixed(1)} ${y.toFixed(1)} ${(x0 + r).toFixed(1)} ${y.toFixed(1)}H${(x0 + barW - r).toFixed(1)}Q${(x0 + barW).toFixed(1)} ${y.toFixed(1)} ${(x0 + barW).toFixed(1)} ${(y + r).toFixed(1)}V${(m.t + ih).toFixed(1)}Z" style="fill:var(--s1)"><title>${fmt(lo + i * bw, 3)}–${fmt(lo + (i + 1) * bw, 3)} %: ${counts[i]} heats</title></path>`;
    }
    s += `<line x1="${xl.toFixed(1)}" x2="${xl.toFixed(1)}" y1="${m.t - 6}" y2="${m.t + ih}" style="stroke:var(--ink)" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    s += `<text x="${(xl + (xl > W * 0.7 ? -4 : 4)).toFixed(1)}" y="${m.t - 4}" text-anchor="${xl > W * 0.7 ? "end" : "start"}" style="fill:var(--ink-2)">${esc(g.name.toLowerCase())} max ${fmt(lim, 3)} %</text>`;
    const xt = niceTicks(lo, hi, 4);
    const xstep = xt.length > 1 ? xt[1] - xt[0] : 0.01;
    for (const v of xt) if (X_(v) < W - m.r - 44) s += `<text x="${X_(v).toFixed(1)}" y="${H - 6}" text-anchor="middle">${tickFmt(v, xstep)}</text>`;
    s += `<text x="${W - m.r}" y="${H - 6}" text-anchor="end">${el} %</text>`;
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of tap ${el} across ${rows.length} simulated heats with the grade limit">${s}</svg>`;
    const kwh = rows.map((r) => r.kWh), yl = rows.map((r) => r.y), anyOff = rows.filter((r) => r.off.length).length / rows.length;
    $("mc-stat").innerHTML = `P(${el} &gt; max) <b>${fmt(pOver * 100)} %</b> · median ${fmt(P(0.5, xs0), 3)} % · 95th pct ${fmt(P(0.95, xs0), 3)} % · any element off-spec <b>${fmt(anyOff * 100)} %</b><br>Electricity p5–p95 ${fmt(P(0.05, kwh))}–${fmt(P(0.95, kwh))} kWh/t · yield ${fmt(P(0.05, yl), 1)}–${fmt(P(0.95, yl), 1)} %`;
    let t = `<thead><tr><th>Element</th><th class="r">Max</th><th class="r">Median</th><th class="r">95th pct</th><th class="r">P(over)</th><th>Status</th></tr></thead><tbody>`;
    for (const e of ["P", "S", "Cu", "Sn", "Ni", "Cr", "Mo"]) {
      const v = rows.map((r) => r.chem[e] || 0);
      const po = v.filter((x) => x > g.max[e]).length / rows.length;
      const cls = po > 0.05 ? "bad" : "good";
      t += `<tr><td>${e}</td><td class="r">${fmt(g.max[e], 3)}</td><td class="r">${fmt(P(0.5, v), 3)}</td><td class="r">${fmt(P(0.95, v), 3)}</td><td class="r">${fmt(po * 100)} %</td><td><span class="st ${cls}">${po > 0.05 ? ICON.over : ICON.check}${po > 0.05 ? "Risky" : "OK"}</span></td></tr>`;
    }
    for (const e of ["C", "Si", "Mn"]) {
      const po = rows.filter((r) => r.off.includes(e + " high") || r.off.includes(e + " low")).length / rows.length;
      const cls = po > 0.05 ? "bad" : "good";
      t += `<tr><td>${e}</td><td class="r">aim ${fmt(g.aim[e], 2)}</td><td class="r">${fmt(P(0.5, rows.map((r) => r.chem[e] || 0)), 3)}</td><td class="r">${fmt(P(0.95, rows.map((r) => r.chem[e] || 0)), 3)}</td><td class="r">${fmt(po * 100)} %</td><td><span class="st ${cls}">${po > 0.05 ? ICON.over : ICON.check}${po > 0.05 ? "Misses aim" : "Trimmed"}</span></td></tr>`;
    }
    $("mc-table").innerHTML = t + "</tbody>";
  }

  // ------------------------------------------------------------------ lining campaign
  function renderCampFacts() {
    const s = APP.sim, f = s.f, st = s.state();
    const r = APP.fc && APP.fc.res;
    const lin = APP.lining0 || APP.lining;
    const span = f.t0_m - f.t_min_m;
    const used = clamp((f.t0_m - st.t_sl) / span, 0, 1);
    const lname = f.lining === "silica" ? "Silica (acid) dry ramming" : "Alumina-spinel (neutral) dry ramming";
    const facts = [
      ["Lining", lname.split(" (")[0], `${fmt(1000 * f.t0_m)} mm new · reline at ${fmt(1000 * f.t_min_m)} mm`],
      ["Slag line now", `${fmt(1000 * st.t_sl)}<small>mm</small>`, `${fmt(100 * used)} % of the wear allowance used`],
      ["Heats on this lining", `${fmt(lin ? lin.heats : 0)}<small>+ this one</small>`, APP.pending === "reline" ? "reline queued for the next heat" : APP.pending === "cold" ? "cold start queued for the next heat" : `hot zone ${fmt(st.T_lin_C)} °C at start`],
      ["Heats left", r ? `~${fmt(r.lining.heats_left)}` : "–", r ? `at ${fmt(r.lining.wear_sl_mm, 2)} mm per heat (forecast)` : ""],
      ["Refractory", r ? `${fmt(r.lining.refractory_kg_t, 2)}<small>kg/t</small>` : "–", r ? `$${fmt(r.cost_usd_t.refractory, 2)} per t with relining` : ""],
      ["Crucible now", `${fmt(1000 * st.D)}<small>mm dia.</small>`, `${fmt(100 * (Math.pow(st.D / CIF.geometry(f).D0, 2) - 1), 1)} % more volume than new`],
    ];
    const h = facts.map(([k, v, sub]) => `<div class="fact"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${esc(sub)}</div></div>`).join("");
    const el = $("camp-facts");
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
    $("camp-sub").textContent = `${f.name}`;
  }
  function runCampaign() {
    if (APP.camp.running) return;
    const base = jobBase();
    let lin = Object.assign({}, APP.done ? APP.lining : APP.lining0);
    if (APP.pending === "reline") lin = CIF.liningNew(APP.cfg.fur);
    if (APP.pending === "cold") lin = Object.assign({}, lin, { T_lin_C: APP.cfg.fur.T_water_C });
    const f = APP.cfg.fur;
    const perHeat = APP.fc && APP.fc.res ? Math.max(1e-6, APP.fc.res.lining.wear_sl_mm / 1000) : (f.t0_m - f.t_min_m) / 70;
    const est = Math.ceil((lin.t_sl - f.t_min_m) / perHeat);
    const job = Object.assign(base, { kind: "camp", lining: lin, max: clamp(Math.round(est * 1.6) + 5, 5, 320) });
    APP.camp.running = true;
    $("btn-camp").disabled = true;
    $("camp-bar").style.width = "0%";
    runWorker(job, (x) => { $("camp-bar").style.width = (100 * x).toFixed(0) + "%"; }, (rows) => {
      APP.camp.running = false;
      $("btn-camp").disabled = false;
      $("camp-bar").style.width = "100%";
      APP.camp.rows = rows;
      APP.camp.meta = { tmin: 1000 * f.t_min_m, t0: 1000 * f.t0_m, start: lin };
      renderCampaign();
    });
  }
  function campChart(rows, key, title, unit, d, ref) {
    const W = 320, H = 170, m = { l: 40, r: 10, t: 14, b: 22 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const n0 = rows[0].n, n1 = rows[rows.length - 1].n;
    const xs = (n) => m.l + ((n - n0) / Math.max(1, n1 - n0)) * iw;
    const vals = rows.map((r) => r[key]);
    let lo = Math.min(...vals, ref !== undefined ? ref : Infinity), hi = Math.max(...vals);
    if (hi - lo < 12) { const c = (hi + lo) / 2; lo = c - 6; hi = c + 6; }
    const pad = (hi - lo) * 0.12 || 1;
    lo = Math.max(0, lo - pad); hi = hi + pad;
    const ys = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;
    let g = "";
    const yt = niceTicks(lo, hi, 3), ystep = yt.length > 1 ? yt[1] - yt[0] : 1;
    for (const tv of yt) { g += `<line x1="${m.l}" x2="${W - m.r}" y1="${ys(tv).toFixed(1)}" y2="${ys(tv).toFixed(1)}" style="stroke:var(--grid)"/><text x="${m.l - 6}" y="${ys(tv).toFixed(1)}" text-anchor="end" dominant-baseline="middle">${tickFmt(tv, ystep)}</text>`; }
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}" style="stroke:var(--axis)"/>`;
    const xt = niceTicks(n0, n1, 4);
    for (const v of xt) if (xs(v) < W - m.r - 30) g += `<text x="${xs(v).toFixed(1)}" y="${H - 5}" text-anchor="middle">${fmt(v)}</text>`;
    g += `<text x="${W - m.r}" y="${H - 5}" text-anchor="end">heat</text>`;
    if (ref !== undefined) { g += `<line x1="${m.l}" x2="${W - m.r}" y1="${ys(ref).toFixed(1)}" y2="${ys(ref).toFixed(1)}" style="stroke:var(--critical)" stroke-dasharray="4 3"/><text x="${W - m.r}" y="${(ys(ref) - 5).toFixed(1)}" text-anchor="end" style="fill:var(--critical)">reline ${fmt(ref)} ${unit}</text>`; }
    let dP = "";
    rows.forEach((r, i) => { dP += (i ? "L" : "M") + xs(r.n).toFixed(1) + " " + ys(r[key]).toFixed(1); });
    g += `<path d="${dP}" fill="none" style="stroke:var(--s1)" stroke-width="2" stroke-linejoin="round"/>`;
    const last = rows[rows.length - 1];
    g += `<circle cx="${xs(last.n).toFixed(1)}" cy="${ys(last[key]).toFixed(1)}" r="4" style="fill:var(--s1);stroke:var(--panel)" stroke-width="2"/>`;
    return `<figure class="chart"><figcaption><span class="ct">${title}<span>${unit}</span></span><span class="legend"><span class="li">first <b>${fmt(rows[0][key], d)}</b> · last <b>${fmt(last[key], d)}</b></span></span></figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title} per heat over the lining campaign">${g}</svg></figure>`;
  }
  function renderCampaign() {
    const rows = APP.camp.rows;
    if (!rows || !rows.length) return;
    const meta = APP.camp.meta;
    const host = $("camp-charts");
    const kwh = rows.map((r) => r.kWh), tons = rows.reduce((a, r) => a + r.tap, 0);
    const mean = kwh.reduce((a, b) => a + b, 0) / kwh.length;
    const relined = rows[rows.length - 1].t_sl <= meta.tmin + 1e-6;
    const hours = rows.reduce((a, r) => a + r.t2t, 0) / 60;
    host.innerHTML = campChart(rows, "t_sl", "Slag-line thickness", "mm", 0, meta.tmin) + campChart(rows, "kWh", "Electricity per heat", "kWh/t", 0)
      + `<p class="camp-stat">${relined ? "Reline after" : "Stopped after"} <b>${rows.length} heats</b> (${fmt(tons)} t in ${fmt(hours, 0)} h of melting) · average <b>${fmt(mean)} kWh/t</b> · first heat ${fmt(kwh[0])} kWh/t${meta.start.T_lin_C < 300 ? " (cold lining)" : ""} · wear ${fmt(rows[0].wear, 2)} → ${fmt(rows[rows.length - 1].wear, 2)} mm/heat</p>`;
  }

  // ------------------------------------------------------------------ calibration, log, tips
  function renderCalib() {
    let rows = [];
    try { rows = JSON.parse($("validation-data").textContent); } catch (e) { rows = []; }
    let h = `<thead><tr><th>Check</th><th class="r">Model</th><th>Published</th><th>Status</th><th>Source</th></tr></thead><tbody>`;
    const nice = (t) => String(t).replace(/degC/g, "°C").replace(/Nm3/g, "Nm³").replace(/t\/m3/g, "t/m³").replace(/CO2/g, "CO₂");
    for (const r of rows) {
      const st = r.status === "within" ? `<span class="st good">${ICON.check}Within</span>` : r.status === "info" ? `<span class="st info">${ICON.info}Reference</span>` : `<span class="st bad">${ICON.over}${esc(r.status)}</span>`;
      const dec = Math.abs(r.model) < 10 ? 2 : Math.abs(r.model) < 100 ? 1 : 0;
      h += `<tr><td>${esc(nice(r.name))}${r.note ? `<span class="calib-note">${esc(nice(r.note))}</span>` : ""}</td><td class="r">${fmt(r.model, dec)} ${esc(nice(r.unit))}</td><td>${esc(nice(r.published))}</td><td>${st}</td><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(nice(r.source))}</a></td></tr>`;
    }
    $("calib-table").innerHTML = h + "</tbody>";
    const within = rows.filter((r) => r.status === "within").length;
    const hint = $("calib").querySelector(".hint");
    if (hint) hint.textContent = `${within} of ${rows.length - rows.filter((r) => r.status === "info").length} checks inside the published ranges. Same model code as the Python reference (9 of 9 parity cases match to 1e-11). No plant data has been fitted yet; reference rows show figures the model does not reproduce, with the reason.`;
  }
  function renderTips() {
    const tips = APP.setup.preset === "iron" ? [
      "Grade ductile base iron with the grey returns: S, Cr and Mn go off-spec and no trim can fix them. Swap the returns for 80 % busheling and 20 % foundry pig and it passes, at the price of about 32 kg/t of carburizer.",
      "Liquid heel 50 %: about 5 % more electricity per tonne than batch melting, but a 45 min heat instead of 70 for half the tap.",
      "Tap 50 °C hotter: about +18 kWh/t, and the slag line wears 1.7 times faster.",
      "Cold start, then run the lining campaign: the first heat takes about 7 % more electricity while the lining soaks up heat.",
      "Moulding line stopped: hold +30 min costs about 14 kWh/t and doubles the lining wear of that heat.",
    ] : [
      "Charge preparation at 0.7 (loose, about 0.9 t/m³): the converter cannot put full power into the pile; the heat costs about 20 kWh/t more and 11 min longer.",
      "Add a 20 min outage mid-melt: the pool cools toward the liquidus and the tap moves 20 min later.",
      "Lid practice: a lid left open all the time costs about 4 kWh/t against a closed one; a fully liquid, open 30 t bath radiates about 350 kW.",
      "Grade low-carbon wire rod, then run the Monte Carlo: copper and sulphur, not energy, decide whether the heat is sellable.",
      "Run the lining campaign: about 72 heats per spinel lining; 50 °C more at tap costs about 16 kWh/t and a quarter more wear.",
    ];
    $("try-list").innerHTML = tips.map((t) => `<li>${esc(t)}</li>`).join("");
  }
  function renderLog() {
    const d = $("log-details");
    if (!d.open) return;
    const s = APP.sim, L = s.log, n = L.t_min.length;
    let h = `<thead><tr><th class="r">min</th><th>Phase</th><th class="r">Power MW</th><th class="r">Allows MW</th><th class="r">Limit MW</th><th class="r">Bath °C</th><th class="r">Charge °C</th><th class="r">Liquidus °C</th><th class="r">Charge t</th><th class="r">Liquid t</th><th class="r">Slag t</th><th class="r">C %</th><th class="r">Si %</th><th class="r">Mn %</th><th class="r">f Hz</th><th class="r">η coil %</th><th class="r">Fill %</th><th class="r">Lining °C</th><th class="r">kWh/t</th></tr></thead><tbody>`;
    for (let i = 5; i < n; i += 6) {
      const cap = L.cap_MW[i];
      h += `<tr><td class="r">${fmt(L.t_min[i], 1)}</td><td>${PHASE_NAME[L.phase[i]] || L.phase[i]}</td><td class="r">${fmt(L.P_MW[i], 2)}</td><td class="r">${fmt(APP.extra.Pav[i] || 0, 1)}</td><td class="r">${cap >= pMax() ? "–" : fmt(cap, 1)}</td><td class="r">${L.T_C[i] === null ? "–" : fmt(L.T_C[i])}</td><td class="r">${L.Ts_C[i] === null ? "–" : fmt(L.Ts_C[i])}</td><td class="r">${L.Tliq_C[i] === null ? "–" : fmt(L.Tliq_C[i])}</td><td class="r">${fmt(L.solid_t[i], 1)}</td><td class="r">${fmt(L.metal_t[i], 1)}</td><td class="r">${fmt(L.slag_t[i], 2)}</td><td class="r">${fmt(L.C_pct[i], 3)}</td><td class="r">${fmt(L.Si_pct[i], 2)}</td><td class="r">${fmt(L.Mn_pct[i], 2)}</td><td class="r">${fmt(L.f_Hz[i])}</td><td class="r">${fmt(100 * L.eta_coil[i])}</td><td class="r">${fmt(L.fill_pct[i])}</td><td class="r">${fmt(L.T_lin_C[i])}</td><td class="r">${fmt(L.kWh_t[i])}</td></tr>`;
    }
    $("log-table").innerHTML = h + "</tbody>";
  }

  // ------------------------------------------------------------------ wiring
  function setPlaying(on) {
    APP.playing = on;
    const b = $("btn-play");
    b.textContent = on ? "Pause" : "Play";
    b.setAttribute("aria-pressed", on ? "true" : "false");
  }
  function switchPreset(key) {
    APP.preset = key;
    APP.setup = presetSetup(key);
    APP.draft = JSON.parse(JSON.stringify(APP.setup));
    APP.sp = presetSetpoints(key);
    APP.tariff = PRESETS[key].tariff;
    APP.grid = { cap: null, events: [], seq: APP.grid.seq };
    APP.startAbs = Math.floor(nowAbs() / 24) * 24 + 8;
    APP.heatNo += 1;
    APP.lining = null; APP.heel = null; APP.pending = null;
    APP.mc.rows = null; APP.mc.key = null; APP.camp.rows = null;
    APP.baseline = null;
    $("mc-hist").innerHTML = ""; $("mc-table").innerHTML = "";
    $("mc-stat").textContent = "Runs the charge in the panel in a background worker (about 8 s for 200 heats).";
    $("mc-bar").style.width = "0%"; $("camp-bar").style.width = "0%";
    $("camp-charts").innerHTML = `<p class="muted camp-empty">Run the campaign to see every heat on this lining: slag-line thickness and electricity per heat, from the current state to the reline.</p>`;
    newHeat();
    renderSetup();
    renderTips();
    setPlaying(!RM);
  }
  function wire() {
    $("btn-play").addEventListener("click", () => { if (APP.done) nextHeat(); else setPlaying(!APP.playing); });
    $("sel-speed").addEventListener("change", (e) => { APP.speed = +e.target.value; });
    $("btn-skip").addEventListener("click", () => { skipToTap(); });
    $("btn-restart").addEventListener("click", () => { APP.lining = Object.assign({}, APP.lining0); newHeat(); setPlaying(!RM); });
    $("btn-next").addEventListener("click", nextHeat);
    $("btn-labels").addEventListener("click", (e) => { APP.labels = !APP.labels; e.currentTarget.setAttribute("aria-pressed", APP.labels ? "true" : "false"); });
    $("btn-field").addEventListener("click", (e) => { APP.field = !APP.field; e.currentTarget.setAttribute("aria-pressed", APP.field ? "true" : "false"); });
    for (const r of document.querySelectorAll('input[name="preset"]')) r.addEventListener("change", (e) => { if (e.target.checked) switchPreset(e.target.value); });
    $("rng-cap").addEventListener("input", (e) => setCap(+e.target.value));
    $("cap-quick").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      setCap(b.dataset.f === "" ? null : Math.round((+b.dataset.f * pMax()) * 2) / 2);
    });
    $("btn-event").addEventListener("click", addEvent);
    $("events").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) removeEvent(+b.dataset.id); });
    $("sel-tariff").addEventListener("change", (e) => setTariff(e.target.value));
    $("btn-delay10").addEventListener("click", () => addDelay(10));
    $("btn-delay30").addEventListener("click", () => addDelay(30));
    $("sp-reset").addEventListener("click", () => { APP.sp = presetSetpoints(APP.setup.preset); renderSetpoints(); applySetpoints(); });
    $("btn-pin").addEventListener("click", () => {
      const r = APP.done ? APP.final : APP.fc && APP.fc.res;
      if (r) { APP.baseline = { r: JSON.parse(JSON.stringify(r)), label: `Heat ${APP.heatNo}` }; APP.dirty.report = true; }
    });
    $("btn-unpin").addEventListener("click", () => { APP.baseline = null; APP.dirty.report = true; });
    $("sel-grade").addEventListener("change", (e) => { APP.draft.grade = e.target.value; renderPreview(); updateApplyNote(); });
    $("sel-start").addEventListener("change", (e) => { APP.draft.startH = e.target.value === "" ? null : +e.target.value; updateApplyNote(); });
    $("rng-pack").addEventListener("input", (e) => { APP.draft.pack = +e.target.value; updateMixOutputs(); renderPreview(); updateApplyNote(); });
    $("rng-heel").addEventListener("input", (e) => { APP.draft.heel = +e.target.value; updateMixOutputs(); renderPreview(); updateApplyNote(); });
    $("setup-reset").addEventListener("click", () => { APP.draft = presetSetup(APP.setup.preset); renderSetup(); });
    $("btn-apply").addEventListener("click", () => {
      if (APP.draft.startH !== null) APP.startAbs = Math.floor(APP.startAbs / 24) * 24 + APP.draft.startH;
      APP.draft.startH = null;
      APP.setup = JSON.parse(JSON.stringify(APP.draft));
      if (!APP.done) APP.lining = Object.assign({}, APP.lining0);
      APP.heatNo += 1;
      newHeat();
      renderSetup();
      setPlaying(true);
      $("stage").scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "start" });
    });
    $("btn-mc").addEventListener("click", runMC);
    $("mc-el").addEventListener("change", renderMC);
    $("mc-n").addEventListener("change", updateApplyNote);
    $("btn-camp").addEventListener("click", runCampaign);
    $("btn-reline").addEventListener("click", () => { APP.pending = "reline"; APP.dirty.camp = true; $("camp-note").textContent = "Reline queued: the next heat starts on a new, cold lining. Start it from the transport bar or the charge panel."; });
    $("btn-cold").addEventListener("click", () => { APP.pending = "cold"; APP.dirty.camp = true; $("camp-note").textContent = "Cold start queued: the next heat starts with the lining at cooling-water temperature, as after a weekend stop."; });
    $("log-details").addEventListener("toggle", () => { APP.dirty.log = true; renderLog(); });
    const ro = new ResizeObserver(() => { resizeCanvas(); APP.dirty.charts = APP.dirty.strip = APP.dirty.price = true; if (APP.mc.rows) renderMC(); });
    ro.observe($("stage"));
    ro.observe($("charts"));
    ro.observe($("strip").parentElement);
  }

  let lastTs = 0;
  function frame(ts) {
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    const s = APP.sim;
    if (APP.playing && s.phase !== "done") {
      APP.acc += dt * APP.speed;
      const n = Math.floor(APP.acc / s.dt);
      if (n > 0) { APP.acc -= n * s.dt; advance(Math.min(n, 4000)); }
    }
    const idle = !APP.playing || APP.done;
    if (!idle || ts - (APP.last.draw || 0) > (RM ? 250 : 90)) { drawScene(idle ? (ts - (APP.last.draw || ts)) / 1000 : dt); APP.last.draw = ts; }
    if (ts - APP.last.ui > 100) { updateUI(); APP.last.ui = ts; }
    if (ts - APP.last.alarms > 250 || APP.dirty.alarms) { renderAlarms(); renderEvents(); APP.last.alarms = ts; APP.dirty.alarms = false; }
    const grew = APP.sim.log.t_min.length !== APP.last.logLen;
    if ((grew && ts - APP.last.charts > 250) || APP.dirty.charts) {
      renderCharts(); APP.last.charts = ts; APP.last.logLen = APP.sim.log.t_min.length; APP.dirty.charts = false;
      renderStrip(); APP.dirty.strip = false;
    } else if (APP.dirty.strip) { renderStrip(); APP.dirty.strip = false; }
    if (APP.dirty.report) { renderReport(); APP.dirty.report = false; }
    if (APP.dirty.camp || ts - (APP.last.camp || 0) > 1000) { renderCampFacts(); APP.dirty.camp = false; APP.last.camp = ts; }
    if (APP.dirty.price || (grew && ts - (APP.last.price || 0) > 1000)) { renderPrice(); APP.dirty.price = false; APP.last.price = ts; }
    if ($("log-details").open && (APP.dirty.log || ts - APP.last.log > 2000)) { renderLog(); APP.last.log = ts; APP.dirty.log = false; }
    requestAnimationFrame(frame);
  }

  function init() {
    R.cv = $("cv");
    R.ctx = R.cv.getContext("2d");
    APP.setup = presetSetup("steel");
    APP.draft = JSON.parse(JSON.stringify(APP.setup));
    APP.sp = presetSetpoints("steel");
    APP.tariff = PRESETS.steel.tariff;
    buildCharts();
    wire();
    newHeat();
    resizeCanvas();
    // open on a working heat: pool forming under the charge, feeder running
    const s = APP.sim;
    let g = 0;
    while (s.t < 26 * 60 && g++ < 5000) advance(1);
    computeVisual(s.state(), 10);
    renderSetup();
    renderCalib();
    renderTips();
    setPlaying(!RM);
    markAllDirty();
    requestAnimationFrame(frame);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { APP.dirty.charts = APP.dirty.strip = true; });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
