/* EAF Heat Twin: animation, trends, forecast and controls around window.EAF (eaf_model.js). */
(function () {
  "use strict";
  const EAF = window.EAF;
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
  const MARKETS = {
    turkey: {
      tag: (f) => `EAF-1 · ${fmt(f.tap_t)} t tap · ${fmt(f.P_max_MW)} MW · scrap-based`,
      materials: ["hms", "shred", "ps", "bush", "rebar", "turn", "pig", "hbi", "dri"],
      mix: { hms: 55, shred: 25, ps: 10, bush: 5, pig: 5 }, buckets: 2,
      priceNote: "Illustrative hourly day-ahead price shape",
    },
    iran: {
      tag: (f) => `EAF-2 · ${fmt(f.tap_t)} t tap · ${fmt(f.P_max_MW)} MW · DRI-based`,
      materials: ["dri", "hbi", "local", "hms", "shred", "pig"],
      mix: { dri: 85, local: 15 }, buckets: 1,
      priceNote: "Flat industrial tariff (illustrative)",
    },
  };
  const SHORT = { hms: "HMS 1&2 (80:20)", shred: "Shredded E40", ps: "Plate & structural", bush: "Busheling", rebar: "Rebar & merchant",
    turn: "Turnings E5M", pig: "Pig iron", hbi: "HBI", dri: "DRI, gas-based", local: "Domestic mixed" };
  const PHASE_NAME = { charge: "Charge", bore: "Bore-in", melt: "Melt", feed: "DRI feed", refine: "Refine", tap: "Tap", turnaround: "Turnaround", done: "Done" };
  const PHASE_VAR = { charge: "--ph-charge", bore: "--ph-bore", melt: "--ph-melt", feed: "--ph-feed", refine: "--ph-refine", tap: "--ph-tap", turnaround: "--ph-charge", done: "--ph-charge" };
  const PHASE_INK = { charge: "--ph-ink-lo", bore: "--ph-ink-lo", melt: "--ph-ink-lo", feed: "--ph-ink-lo", refine: "--ph-ink-hi", tap: "--ph-ink-hi", turnaround: "--ph-ink-lo", done: "--ph-ink-lo" };

  function presetSetup(market) {
    const m = MARKETS[market];
    return { market, mix: Object.assign({}, m.mix), buckets: m.buckets, grade: "rebar",
      dri_T: 25, dri_met: 93, dri_C: 2.0, dri_g: 5.0, startH: null };
  }
  function presetSetpoints(market) {
    const p = EAF.preset(market)[1];
    return { O2: p.O2_Nm3_min, Cinj: p.C_inj_kg_min, NG: p.NG_Nm3_min, T_tap: p.T_tap_C, C_aim: p.C_aim_pct };
  }
  function buildConfig(S, SP) {
    const [fur, pr, env, eco] = EAF.preset(S.market);
    const lib = EAF.defaultLibrary();
    const mix = {};
    let tot = 0;
    for (const [k, v] of Object.entries(S.mix)) if (v > 0 && lib[k]) { mix[k] = v; tot += v; }
    if (tot <= 0) Object.assign(mix, MARKETS[S.market].mix);
    pr.mix = mix; // makePlan normalises the weights
    pr.bucket_split = S.buckets === 1 ? [1.0] : S.buckets === 3 ? [0.45, 0.30, 0.25] : [0.6, 0.4];
    if (S.dri_met !== 93 || S.dri_C !== 2 || S.dri_g !== 5) {
      const f = S.dri_g / 5.0;
      lib.dri = EAF.withDriParams(lib.dri, { met: S.dri_met / 100, C: S.dri_C / 100,
        SiO2: 0.028 * f, Al2O3: 0.012 * f, CaO: 0.007 * f, MgO: 0.003 * f });
    }
    pr.dri_T_C = S.dri_T;
    pr.grade = S.grade;
    pr.O2_Nm3_min = SP.O2; pr.C_inj_kg_min = SP.Cinj; pr.NG_Nm3_min = SP.NG;
    pr.T_tap_C = SP.T_tap; pr.C_aim_pct = SP.C_aim;
    return { fur, pr, env, eco, lib };
  }

  // ------------------------------------------------------------------ app state
  const APP = {
    market: "turkey", setup: null, draft: null, sp: null,
    grid: { cap: null, events: [], seq: 0 },
    startAbs: 8.0, heatNo: 1051,
    cfg: null, sim: null, fc: null, final: null, extra: null, geom: null, fx: null,
    playing: !RM, speed: 60, acc: 0, done: false,
    baseline: null, labels: true, hoverT: null, hoverChart: null,
    dirty: { charts: true, strip: true, report: true, alarms: true, price: true, log: true },
    last: { ui: 0, charts: 0, alarms: 0, log: 0, logLen: -1 },
    mc: { running: false, key: null, rows: null, worker: null },
  };
  function markAllDirty() { for (const k of Object.keys(APP.dirty)) APP.dirty[k] = true; }
  const heelT = () => APP.cfg.fur.heel_t;
  const tapNom = () => APP.cfg.fur.tap_t;
  const pMax = () => APP.cfg.fur.P_max_MW;
  const nowAbs = () => APP.startAbs + (APP.sim ? APP.sim.t / 3600 : 0);

  // ------------------------------------------------------------------ simulation
  const SHARED = new Set(["f", "p", "env", "eco", "lib", "plan"]);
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
    if (s.phase === "done") { APP.fc = { log: s.log, dri: APP.extra.dri, res: s.result(), events: s.events, tEnd: s.t / 60 }; }
    else {
      const c = cloneSim(s);
      const dri = APP.extra.dri.slice();
      let n = c.log.t_min.length, guard = 0;
      while (c.phase !== "done" && guard++ < 40000) {
        c.step();
        if (c.log.t_min.length > n) { dri.push(c.dri_left / 1000); n = c.log.t_min.length; }
      }
      APP.fc = { log: c.log, dri, res: c.result(), events: c.events, tEnd: c.t / 60, at: s.t };
    }
    APP.dirty.charts = APP.dirty.strip = APP.dirty.report = APP.dirty.alarms = APP.dirty.price = true;
  }
  let fcTimer = 0;
  function scheduleForecast() {
    if (fcTimer) return;
    fcTimer = setTimeout(() => { fcTimer = 0; reforecast(); }, 90);
  }

  function envWindows() {
    return APP.grid.events.map((e) => [mod24(e.a), mod24(e.b), e.cap]);
  }
  function newHeat() {
    const cfg = buildConfig(APP.setup, APP.sp);
    cfg.env.clock_start_h = mod24(APP.startAbs);
    cfg.env.cap_MW = APP.grid.cap === null ? 1.0e9 : APP.grid.cap;
    APP.grid.events = APP.grid.events.filter((e) => e.b > APP.startAbs);
    cfg.env.windows = envWindows();
    APP.cfg = cfg;
    APP.sim = new EAF.HeatSim(cfg.fur, cfg.pr, cfg.env, cfg.eco, { lib: cfg.lib });
    APP.extra = { dri: [] };
    APP.acc = 0;
    APP.done = false;
    APP.final = null;
    APP.geom = makeGeom(cfg.fur);
    resetFx();
    reforecast();
    markAllDirty();
    $("donecard").hidden = true;
    $("furnace-tag").textContent = MARKETS[APP.setup.market].tag(cfg.fur);
    $("heat-no").textContent = String(APP.heatNo);
    syncGridControls();
    renderSetpoints();
    renderEvents();
    updateApplyNote();
    setPlaying(APP.playing);
  }
  function advance(n) {
    const s = APP.sim;
    for (let i = 0; i < n && s.phase !== "done"; i++) {
      const nLog = s.log.t_min.length, nEv = s.events.length, slag0 = s.cum.slag_out;
      s.step();
      if (s.log.t_min.length > nLog) APP.extra.dri.push(s.dri_left / 1000);
      for (let j = nEv; j < s.events.length; j++) onEvent(s.events[j]);
      if (s.cum.slag_out > slag0 + 1.0 && s.phase !== "tap") APP.fx.overflowUntil = s.t + 25;
    }
    if (s.phase === "done" && !APP.done) onDone();
  }
  function onEvent(ev) {
    const fx = APP.fx, s = APP.sim;
    if (ev.kind === "bucket") {
      fx.pileRef = Math.max(0.5, s.state().solid_t);
      ensurePieces(ev.n);
      fx.flare = 1;
      APP.dirty.strip = true;
    } else if (ev.kind === "tap") {
      fx.tapFrom = { metal: heelT() + ev.t_mass, slag: s.tap ? s.tap.slag_kg_in_furnace / 1000 : 0, T: ev.T_C };
      APP.dirty.strip = APP.dirty.report = true;
    } else if (ev.kind === "flag") {
      APP.dirty.alarms = true;
    }
  }
  function onDone() {
    APP.done = true;
    APP.final = APP.sim.result();
    reforecast();
    const r = APP.final;
    $("done-text").textContent = `Heat ${APP.heatNo} tapped ${fmt(r.tap_t, 1)} t at ${fmt(r.T_tap_C)} °C · ${fmt(r.kWh_t)} kWh/t · ${fmt(r.tap_to_tap_min, 1)} min tap-to-tap`;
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

  // ------------------------------------------------------------------ geometry
  const VIEW = { x0: -7.5, x1: 7.5, y0: -2.9, y1: 8.35 };
  const ARM = 5.0; // electrode stick-out below the arm, m
  const R = { cv: null, ctx: null, W: 0, H: 0, dpr: 1, s: 1, ox: 0, oy: 0, time: 0 };
  const X = (x) => R.ox + x * R.s;
  const Y = (y) => R.oy - y * R.s;
  function makeGeom(f) {
    const gs = Math.cbrt(f.tap_t / 150);
    const Rin = 3.65 * gs, hh = 1.25 * gs, htop = hh + 2.9 * gs;
    return { gs, Rin, hh, htop, Ro: Rin + 0.45, roofRise: 0.85 * gs,
      eX: [-1.3 * gs, 0, 1.3 * gs], eW: 0.61, ductX: 2.6 * gs, driX: -2.45 * gs,
      ebtX: Rin + 0.62, doorH: 1.0, injL: hh + 1.5, injR: hh + 0.6,
      Vh: (2 / 3) * Math.PI * Rin * Rin * hh, A: Math.PI * Rin * Rin, pivot: [0, -0.55] };
  }
  function levelOf(G, V) {
    if (V <= 0) return 0;
    if (V >= G.Vh) return G.hh + (V - G.Vh) / G.A;
    const target = V / (G.A * G.hh);
    let lo = 0, hi = 1;
    for (let i = 0; i < 32; i++) {
      const u = 0.5 * (lo + hi);
      if (2 / 3 - u + (u * u * u) / 3 > target) lo = u; else hi = u;
    }
    return G.hh * (1 - 0.5 * (lo + hi));
  }
  function pileTop(V, G, x) {
    if (V.pile <= 0.05) return -9;
    const u = x / G.Rin;
    if (u <= -1 || u >= 1) return -9;
    let h = V.Hc * (1 - 0.25 * u * u);
    const w = V.craterW;
    if (x > -w && x < w) { const q = 1 - (x / w) * (x / w); h -= V.craterDepth * q * q; }
    if (V.Hc > 0.3) h += 0.11 * Math.sin(7.3 * x + 1.7) * Math.sin(3.1 * x + 0.4);
    return V.pileBase + Math.max(0, h);
  }
  function surfaceAt(V, G, x) { return Math.max(pileTop(V, G, x), V.ySlag, V.yBath); }

  // ------------------------------------------------------------------ visual state
  const PARTS = [];
  const PIECE_COLS = [[86, 90, 93], [102, 104, 106], [72, 76, 80], [116, 78, 52], [97, 64, 45], [128, 90, 62], [60, 62, 64], [92, 84, 76]];
  function resetFx() {
    const G = APP.geom;
    APP.fx = { tip: [G.htop + 1.4, G.htop + 1.4, G.htop + 1.4], pileRef: 0, tapFrom: null, overflowUntil: -1,
      arcPts: [null, null, null], arcAge: 1, pieces: [], piecesFor: -1, flare: 0, bubbles: [], slagSeen: 0,
      acc: { spark: 0, pellet: 0, carbon: 0, scrap: 0, drop: 0 } };
    PARTS.length = 0;
    ensurePieces(1);
  }
  function ensurePieces(bucketNo) {
    const fx = APP.fx;
    if (fx.piecesFor === bucketNo) return;
    fx.piecesFor = bucketNo;
    const rng = EAF.makeRng(APP.heatNo * 131 + bucketNo * 7919);
    const r = rng.next;
    const out = [];
    for (let i = 0; i < 190; i++) {
      const kind = r();
      const type = kind < 0.32 ? "beam" : kind < 0.58 ? "plate" : kind < 0.8 ? "rod" : "chunk";
      const len = type === "beam" ? 1.1 + r() * 1.2 : type === "plate" ? 0.8 + r() * 1.0 : type === "rod" ? 1.0 + r() * 1.2 : 0.26 + r() * 0.26;
      const th = type === "beam" ? 0.18 + r() * 0.1 : type === "plate" ? 0.07 + r() * 0.05 : type === "rod" ? 0.05 + r() * 0.03 : 0;
      const pts = [];
      if (type === "chunk") { const n = 6; for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; const rr = len * (0.7 + 0.5 * r()); pts.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.75]); } }
      out.push({ u: r() * 2 - 1, v: Math.pow(r(), 0.85), type, len, th, pts, a: (r() - 0.5) * Math.PI * 0.9,
        c: PIECE_COLS[Math.floor(r() * PIECE_COLS.length)], hv: 0.85 + r() * 0.3 });
    }
    out.sort((a, b) => a.v - b.v);
    fx.pieces = out;
  }
  function bucketMetal(s, k) {
    const b = s.buckets[k];
    if (!b) return 0;
    let m = 0;
    for (const [key, kg] of Object.entries(b)) if (s.lib[key].is_metallic) m += kg;
    return m / 1000;
  }
  function computeVisual(st, dt) {
    const s = APP.sim, G = APP.geom, fx = APP.fx, p = s.p;
    const ph = s.phase;
    const V = { st, ph };
    const L = st.last || {};
    V.P = L.P || 0; V.on = !!L.on; V.O2 = L.O2 || 0; V.Cinj = L.Cinj || 0; V.NG = L.NG || 0;
    V.feed = L.feed_kg_min || 0; V.COrate = L.CO_rate || 0; V.outage = !!L.outage;
    V.chargeP = ph === "charge" ? clamp(1 - s.timer / (p.t_charge_min * 60), 0, 1) : 0;
    V.boreP = ph === "bore" ? clamp(1 - s.timer / (p.t_bore_min * 60), 0, 1) : 1;
    V.tapP = ph === "tap" ? clamp(1 - s.timer / (p.t_tap_min * 60), 0, 1) : (ph === "turnaround" || ph === "done") ? 1 : 0;
    V.turnP = ph === "turnaround" ? clamp(1 - s.timer / (p.t_turnaround_min * 60), 0, 1) : ph === "done" ? 1 : 0;
    const hasBuckets = s.buckets.length > 0;

    let metal = st.metal_t, slag = st.slag_t;
    if (ph === "tap" && fx.tapFrom) {
      const e = ease(V.tapP / 0.9);
      metal = heelT() + (fx.tapFrom.metal - heelT()) * (1 - e);
      slag = fx.tapFrom.slag * (1 - e);
    }
    V.metal = metal; V.slag = slag;
    let solid = st.solid_t;
    if (ph === "charge" && hasBuckets) {
      ensurePieces(s.k + 1);
      solid += bucketMetal(s, s.k) * ease((V.chargeP - 0.55) / 0.38);
    }
    V.pile = solid;
    V.foam = st.foam;
    const Vst = metal / 6.95, Vsl = (slag / 2.6) * (1 + 3.5 * st.foam);
    V.yBath = metal > 0.3 ? levelOf(G, Vst) : 0;
    V.ySlag = slag > 0.05 ? levelOf(G, Vst + Vsl) : V.yBath;
    V.Hc = solid / 0.75 / (0.875 * G.A);
    V.pileBase = V.yBath;
    const ref = Math.max(fx.pileRef || 0, solid, 1e-6);
    const mp = ph === "charge" ? 0 : clamp(1 - solid / ref, 0, 1);
    const boreF = ph === "bore" ? V.boreP : ph === "charge" ? 0 : 1;
    V.craterDepth = V.Hc * Math.min(0.93, 0.08 + 0.38 * boreF + 1.35 * mp);
    V.craterW = G.Rin * (0.36 + 0.36 * mp);

    // roof & gantry
    let rx = 0, ry = 0;
    if (hasBuckets && ph === "charge") {
      const q = V.chargeP;
      ry = 0.9 * ease(q / 0.12);
      rx = 15 * ease((q - 0.1) / 0.2);
    } else if (hasBuckets && ph === "bore") {
      const q = V.boreP;
      rx = 15 * (1 - ease(q / 0.06));
      ry = 0.9 * (1 - ease((q - 0.05) / 0.05));
    }
    V.rx = rx; V.ry = ry;
    V.roofClosed = rx < 0.05 && ry < 0.05;
    V.arcsOn = V.on && V.P > 0 && V.roofClosed;
    V.immersed = V.pile < 1.0 && V.foam > 0.3;

    // electrode tips (vessel frame, before roof offset)
    for (let i = 0; i < 3; i++) {
      const x = G.eX[i];
      let target;
      if (ph === "charge" || ph === "tap" || ph === "turnaround" || ph === "done") target = G.htop + 1.4;
      else {
        const surf = surfaceAt(V, G, x);
        const onPile = pileTop(V, G, x) >= V.ySlag - 0.02 && V.pile > 0.5;
        if (onPile) target = surf + 0.35;
        else target = V.foam > 0.3 ? V.ySlag - 0.12 : surf + 0.25;
        if (!V.arcsOn) target += 0.5;
        target = Math.min(target, G.htop + 1.4);
      }
      fx.tip[i] += (target - fx.tip[i]) * (1 - Math.exp(-dt * (RM ? 30 : 3.2)));
    }

    // tilt at tap, ladle and slag pot
    V.tilt = ph === "tap" ? (8 * Math.PI / 180) * Math.min(ease(V.tapP / 0.14), 1 - ease((V.tapP - 0.86) / 0.14)) : 0;
    V.ladleX = G.ebtX;
    V.ladle = 0;
    if (ph === "tap") V.ladle = ease((V.tapP - 0.08) / 0.8);
    else if (ph === "turnaround" || ph === "done") { V.ladle = 1; V.ladleX = G.ebtX + 10 * ease((V.turnP - 0.25) / 0.6); }
    V.tapStream = ph === "tap" && V.tapP > 0.1 && V.tapP < 0.9;
    V.overflow = s.t < fx.overflowUntil && ph !== "tap" && ph !== "turnaround";
    V.potFill = clamp(s.cum.slag_out / 1000 / (0.16 * tapNom()), 0, 0.92);
    if (ph === "tap" || ph === "turnaround" || ph === "done") V.potFill = clamp(V.potFill, 0, 0.92);
    fx.flare = Math.max(0, fx.flare - dt * 0.9);
    if (ph === "charge" && V.chargeP > 0.58 && V.chargeP < 0.95 && metal > 1) fx.flare = Math.max(fx.flare, 0.8);
    return V;
  }

  // ------------------------------------------------------------------ colours
  const INC = [[380, 58, 18, 10], [520, 112, 24, 12], [660, 160, 36, 15], [800, 205, 62, 20], [950, 236, 104, 30],
    [1100, 250, 145, 48], [1250, 255, 180, 76], [1400, 255, 210, 122], [1550, 255, 232, 168], [1750, 255, 246, 215]];
  const LIQ = [[1380, 214, 90, 24], [1480, 244, 136, 38], [1560, 255, 172, 58], [1620, 255, 200, 96], [1680, 255, 222, 140], [1760, 255, 238, 190]];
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
    R.s = Math.min(w / (VIEW.x1 - VIEW.x0), h / (VIEW.y1 - VIEW.y0));
    R.ox = w / 2;
    R.oy = h / 2 + ((VIEW.y1 + VIEW.y0) / 2) * R.s;
    $("btn-labels").hidden = w < 560;
  }
  function drawScene(dt) {
    const ctx = R.ctx;
    if (!ctx || !APP.sim || !R.W) return;
    R.time += dt;
    const s = APP.sim, st = s.state(), G = APP.geom;
    const V = computeVisual(st, dt);
    ctx.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    const bg = ctx.createLinearGradient(0, 0, 0, R.H);
    bg.addColorStop(0, "#0c1012"); bg.addColorStop(1, "#141a1d");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, R.W, R.H);
    const heat = clamp(V.P / pMax(), 0, 1);
    ambientGlow(ctx, V, G, heat);
    drawFloor(ctx, V, G);
    drawSlagPot(ctx, V, G);
    drawLadle(ctx, V, G, st);
    ctx.save(); applyTilt(ctx, V, G); drawMast(ctx, V, G); ctx.restore();
    // ---- vessel
    ctx.save();
    applyTilt(ctx, V, G);
    drawShell(ctx, V, G);
    ctx.save();
    interiorPath(ctx, G, V.roofClosed ? G.htop + 0.62 : G.htop);
    ctx.fillStyle = "#0a0d0f"; ctx.fill();
    ctx.clip();
    cavityGlow(ctx, V, G, heat);
    drawLiquids(ctx, V, G, st);
    drawPile(ctx, V, G, st);
    if (!V.immersed) drawArcs(ctx, V, G, false);
    drawJets(ctx, V, G, dt);
    ctx.restore();
    drawWallDetails(ctx, V, G);
    ctx.restore();
    // ---- above the vessel
    drawDriChute(ctx, V, G);
    drawDuct(ctx, V, G);
    ctx.save(); applyTilt(ctx, V, G); drawRoofGroup(ctx, V, G); ctx.restore();
    drawStreams(ctx, V, G, st, dt);
    particles(ctx, V, G, dt);
    drawBucket(ctx, V, G);
    const hb = ctx.createLinearGradient(0, 0, 0, 96);
    hb.addColorStop(0, "rgba(10,13,15,0.86)"); hb.addColorStop(1, "rgba(10,13,15,0)");
    ctx.fillStyle = hb; ctx.fillRect(0, 0, R.W, 96);
    if (APP.labels && R.W >= 560) drawLabels(ctx, V, G, st);
  }
  function applyTilt(ctx, V, G) {
    if (!V.tilt) return;
    const px = X(G.pivot[0]), py = Y(G.pivot[1]);
    ctx.translate(px, py); ctx.rotate(V.tilt); ctx.translate(-px, -py);
  }
  function rotPt(V, G, x, y) {
    if (!V.tilt) return [x, y];
    const c = Math.cos(-V.tilt), s = Math.sin(-V.tilt);
    const dx = x - G.pivot[0], dy = y - G.pivot[1];
    return [G.pivot[0] + dx * c - dy * s, G.pivot[1] + dx * s + dy * c];
  }
  function ambientGlow(ctx, V, G, heat) {
    const st = V.st;
    const glowT = st.metal_t > 1 ? st.Tl_C : 25;
    const a = 0.05 + 0.1 * heat + (V.roofClosed ? 0 : 0.08) + 0.12 * APP.fx.flare;
    if (glowT < 900) return;
    const g = ctx.createRadialGradient(X(0), Y(G.htop), 5, X(0), Y(G.htop), R.s * 8.5);
    g.addColorStop(0, rgba(ramp(LIQ, glowT), a)); g.addColorStop(1, rgba([255, 140, 60], 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, R.W, R.H);
  }
  function drawFloor(ctx, V, G) {
    const fl = -0.95;
    ctx.fillStyle = "#182024";
    ctx.fillRect(X(-4.35), Y(fl), (4.35 + 2.45) * R.s, (fl - VIEW.y0 + 0.2) * R.s);
    ctx.fillStyle = "#222b30";
    ctx.fillRect(X(-4.35), Y(fl), (4.35 + 2.45) * R.s, 0.14 * R.s);
    ctx.strokeStyle = "#2b363b"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(2.45), Y(VIEW.y0 + 0.3)); ctx.lineTo(X(VIEW.x1 + 1), Y(VIEW.y0 + 0.3)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(VIEW.x0 - 1), Y(VIEW.y0 + 0.3)); ctx.lineTo(X(-4.35), Y(VIEW.y0 + 0.3)); ctx.stroke();
    // rockers
    ctx.strokeStyle = "#3a464c"; ctx.lineWidth = Math.max(2, 0.18 * R.s);
    for (const cx of [-1.9, 1.9]) {
      ctx.beginPath();
      ctx.arc(X(cx), Y(0.4), 1.25 * R.s, Math.PI * 0.62, Math.PI * 0.38, true);
      ctx.stroke();
    }
  }
  function drawSlagPot(ctx, V, G) {
    const cx = -5.95, rim = -1.25, bot = VIEW.y0 - 0.2, wt = 1.3, wb = 1.0;
    ctx.beginPath();
    ctx.moveTo(X(cx - wt), Y(rim)); ctx.lineTo(X(cx + wt), Y(rim)); ctx.lineTo(X(cx + wb), Y(bot)); ctx.lineTo(X(cx - wb), Y(bot)); ctx.closePath();
    ctx.fillStyle = "#262e32"; ctx.fill();
    ctx.strokeStyle = "#48565c"; ctx.lineWidth = 1; ctx.stroke();
    const f = V.potFill;
    if (f > 0.01) {
      const lvl = lerp(bot, rim - 0.12, f);
      const wl = lerp(wb, wt, (lvl - bot) / (rim - bot)) - 0.14;
      const g = ctx.createLinearGradient(0, Y(lvl), 0, Y(bot));
      g.addColorStop(0, V.overflow ? "rgba(236,122,48,0.95)" : "rgba(150,62,28,0.9)");
      g.addColorStop(0.25, "rgba(70,34,20,0.95)");
      g.addColorStop(1, "rgba(38,24,18,1)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(X(cx - wl), Y(lvl)); ctx.lineTo(X(cx + wl), Y(lvl)); ctx.lineTo(X(cx + wb - 0.14), Y(bot)); ctx.lineTo(X(cx - wb + 0.14), Y(bot)); ctx.closePath(); ctx.fill();
    }
  }
  function drawLadle(ctx, V, G, st) {
    const cx = V.ladleX, rim = -1.3, bot = VIEW.y0 - 0.2, wt = 1.65, wb = 1.45;
    if (cx - wt > VIEW.x1 + 0.5) return;
    ctx.beginPath();
    ctx.moveTo(X(cx - wt), Y(rim)); ctx.lineTo(X(cx + wt), Y(rim)); ctx.lineTo(X(cx + wb), Y(bot)); ctx.lineTo(X(cx - wb), Y(bot)); ctx.closePath();
    ctx.fillStyle = "#283034"; ctx.fill();
    ctx.strokeStyle = "#4b595f"; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(X(cx - wt + 0.14), Y(rim)); ctx.lineTo(X(cx + wt - 0.14), Y(rim)); ctx.lineTo(X(cx + wb - 0.14), Y(bot)); ctx.lineTo(X(cx - wb + 0.14), Y(bot)); ctx.closePath();
    ctx.fillStyle = "#4a3b33"; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(X(cx - wt + 0.3), Y(rim)); ctx.lineTo(X(cx + wt - 0.3), Y(rim)); ctx.lineTo(X(cx + wb - 0.3), Y(bot)); ctx.lineTo(X(cx - wb + 0.3), Y(bot)); ctx.closePath();
    ctx.fillStyle = "#15191b"; ctx.fill();
    if (V.ladle > 0.005) {
      const T = APP.fx.tapFrom ? APP.fx.tapFrom.T : st.Tl_C;
      const top = lerp(bot, rim - 0.28, V.ladle);
      const k = (top - bot) / (rim - bot);
      const w = lerp(wb, wt, k) - 0.3;
      const cool = V.ph === "turnaround" || V.ph === "done" ? 0.25 * V.turnP : 0;
      const g = ctx.createLinearGradient(0, Y(top), 0, Y(bot));
      g.addColorStop(0, rgba(ramp(LIQ, T - 20 - 120 * cool)));
      g.addColorStop(1, rgba(ramp(LIQ, T - 140)));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(X(cx - w), Y(top)); ctx.lineTo(X(cx + w), Y(top)); ctx.lineTo(X(cx + wb - 0.3), Y(bot)); ctx.lineTo(X(cx - wb + 0.3), Y(bot)); ctx.closePath(); ctx.fill();
      if (V.ph !== "tap") { ctx.fillStyle = "rgba(52,36,28,0.92)"; ctx.fillRect(X(cx - w), Y(top) - 1, 2 * w * R.s, Math.max(2, 0.1 * R.s)); }
    }
  }
  function drawMast(ctx, V, G) {
    const x = -6.35 + V.rx;
    if (x > VIEW.x1 + 1) return;
    ctx.fillStyle = "#222a2e";
    ctx.fillRect(X(x - 0.28), Y(VIEW.y1 + 0.5), 0.56 * R.s, (VIEW.y1 + 0.5 + 0.95) * R.s);
    ctx.strokeStyle = "#39454b"; ctx.lineWidth = 1;
    ctx.strokeRect(X(x - 0.28) + 0.5, Y(VIEW.y1 + 0.5), 0.56 * R.s, (VIEW.y1 + 0.5 + 0.95) * R.s);
    // electrode arms behind the columns
    const fx = APP.fx;
    for (let i = 0; i < 3; i++) {
      const ay = fx.tip[i] + V.ry + ARM + 0.42 * i;
      if (ay > VIEW.y1 + 0.5) continue;
      const ex = G.eX[i] + V.rx;
      ctx.fillStyle = "#333d42";
      ctx.fillRect(X(x), Y(ay + 0.13), (ex - x) * R.s, 0.26 * R.s);
      ctx.fillStyle = "#7a5f43";
      ctx.fillRect(X(x), Y(ay + 0.13), (ex - x) * R.s, Math.max(1, 0.05 * R.s));
    }
  }
  function outerShellPath(ctx, G) {
    const Ro = G.Ro, hh = G.hh, htop = G.htop;
    ctx.beginPath();
    ctx.moveTo(X(-Ro), Y(htop));
    ctx.lineTo(X(-Ro), Y(hh));
    ctx.ellipse(X(0), Y(hh), Ro * R.s, (hh + 0.8) * R.s, 0, Math.PI, 0, true);
    ctx.lineTo(X(Ro), Y(htop));
    ctx.closePath();
  }
  function interiorPath(ctx, G, topY) {
    const Rin = G.Rin, hh = G.hh, top = topY === undefined ? G.htop + 0.62 : topY;
    ctx.beginPath();
    ctx.moveTo(X(-Rin), Y(top));
    ctx.lineTo(X(-Rin), Y(hh + G.doorH));
    ctx.lineTo(X(-G.Ro - 0.04), Y(hh + G.doorH));
    ctx.lineTo(X(-G.Ro - 0.04), Y(hh));
    ctx.lineTo(X(-Rin), Y(hh));
    ctx.ellipse(X(0), Y(hh), Rin * R.s, hh * R.s, 0, Math.PI, 0, true);
    ctx.lineTo(X(Rin), Y(top));
    ctx.closePath();
  }
  function drawShell(ctx, V, G) {
    // EBT bay (behind shell outline)
    const bx0 = G.Rin + 0.1, bx1 = G.Ro + 0.85;
    ctx.beginPath();
    ctx.moveTo(X(bx0), Y(G.hh + 0.2)); ctx.lineTo(X(bx1 - 0.25), Y(G.hh + 0.05)); ctx.lineTo(X(bx1), Y(G.hh - 0.3));
    ctx.lineTo(X(bx1), Y(-0.25)); ctx.lineTo(X(G.ebtX + 0.35), Y(-0.45)); ctx.lineTo(X(bx0), Y(-0.1)); ctx.closePath();
    ctx.fillStyle = "#4b3a32"; ctx.fill();
    ctx.strokeStyle = "#56656b"; ctx.lineWidth = 1; ctx.stroke();
    // tap channel
    const tapping = V.tapStream;
    ctx.fillStyle = tapping ? rgba(ramp(LIQ, (APP.fx.tapFrom || { T: 1600 }).T)) : "#1a1411";
    ctx.fillRect(X(G.ebtX - 0.1), Y(0.55), 0.2 * R.s, 1.0 * R.s);
    ctx.fillRect(X(G.Rin - 0.2), Y(0.6), (G.ebtX - G.Rin + 0.25) * R.s, 0.2 * R.s);
    // outer steel shell
    outerShellPath(ctx, G);
    ctx.fillStyle = "#283034"; ctx.fill();
    ctx.strokeStyle = "#5a6a70"; ctx.lineWidth = 1; ctx.stroke();
    // hearth refractory lining
    ctx.beginPath();
    const Rl = G.Ro - 0.12;
    ctx.moveTo(X(-Rl), Y(G.hh + 0.35));
    ctx.lineTo(X(-Rl), Y(G.hh));
    ctx.ellipse(X(0), Y(G.hh), Rl * R.s, (G.hh + 0.68) * R.s, 0, Math.PI, 0, true);
    ctx.lineTo(X(Rl), Y(G.hh + 0.35));
    ctx.closePath();
    ctx.fillStyle = "#4a3830"; ctx.fill();
    ctx.strokeStyle = "rgba(30,20,16,0.55)"; ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      ctx.beginPath();
      ctx.ellipse(X(0), Y(G.hh), (G.Rin + (Rl - G.Rin) * f) * R.s, (G.hh + 0.68 * f) * R.s, 0, Math.PI, 0, true);
      ctx.stroke();
    }
    // water-cooled panels
    const y0 = G.hh + 0.35, y1 = G.htop;
    for (const side of [-1, 1]) {
      const xa = side < 0 ? -G.Rin - 0.32 : G.Rin, w = 0.32;
      ctx.fillStyle = "#34434a";
      ctx.fillRect(X(xa), Y(y1), w * R.s, (y1 - y0) * R.s);
      ctx.strokeStyle = "#566a73"; ctx.lineWidth = Math.max(1, 0.035 * R.s);
      const step = 0.16;
      ctx.beginPath();
      for (let y = y0 + 0.08; y < y1; y += step) {
        if (side < 0 && y > G.hh - 0.05 && y < G.hh + G.doorH + 0.05) continue;
        ctx.moveTo(X(xa + 0.04), Y(y)); ctx.lineTo(X(xa + w - 0.04), Y(y));
      }
      ctx.stroke();
      ctx.fillStyle = "rgba(38,26,20,0.9)";
      const hot = side < 0 ? -G.Rin - 0.02 : G.Rin - 0.01;
      ctx.fillRect(X(hot), Y(y1), Math.max(1, 0.035 * R.s), (y1 - y0) * R.s);
    }
    // slag door opening frame
    ctx.fillStyle = "#0a0d0f";
    ctx.fillRect(X(-G.Ro - 0.04), Y(G.hh + G.doorH), (G.Ro + 0.04 - G.Rin + 0.02) * R.s, G.doorH * R.s);
    ctx.fillStyle = "#3a474d";
    ctx.fillRect(X(-G.Ro - 0.12), Y(G.hh + G.doorH + 0.9), 0.5 * R.s, 0.82 * R.s);
  }
  function cavityGlow(ctx, V, G, heat) {
    const st = V.st;
    if (V.arcsOn) {
      const a = (0.2 + 0.25 * heat) * (1 - 0.65 * V.foam);
      const y = V.pile > 0.5 ? pileTop(V, G, 0) : V.ySlag;
      const g = ctx.createRadialGradient(X(0), Y(y), 4, X(0), Y(y), R.s * 3.8);
      g.addColorStop(0, `rgba(255,236,200,${a})`); g.addColorStop(1, "rgba(255,160,80,0)");
      ctx.fillStyle = g; ctx.fillRect(X(-G.Ro), Y(G.htop + 1), 2 * G.Ro * R.s, (G.htop + 1) * R.s);
    }
    if (st.metal_t > 1) {
      const g = ctx.createLinearGradient(0, Y(V.ySlag + 1.6), 0, Y(V.ySlag));
      g.addColorStop(0, "rgba(255,150,70,0)"); g.addColorStop(1, rgba(ramp(LIQ, st.Tl_C - 120), 0.16));
      ctx.fillStyle = g; ctx.fillRect(X(-G.Ro - 1), Y(V.ySlag + 1.6), (2 * G.Ro + 2) * R.s, 1.6 * R.s);
    }
  }
  function drawLiquids(ctx, V, G, st) {
    if (V.metal < 0.3) return;
    ctx.save();
    ctx.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
    const py = G.pivot[1];
    const yw = (y) => py + (y - py) * Math.cos(V.tilt);
    const yb = yw(V.yBath), ys = yw(V.ySlag);
    const t = R.time;
    const stir = clamp(V.O2 / 150, 0, 1) * (RM ? 0 : 1);
    const T = V.ph === "tap" && APP.fx.tapFrom ? APP.fx.tapFrom.T : st.Tl_C;
    const wave = (x, amp, k, w, ph) => amp * Math.sin(k * x + w * t + ph);
    const xl = -G.Ro - 1.2, xr = G.Ro + 1.6;
    // steel
    const g = ctx.createLinearGradient(0, Y(yb), 0, Y(-0.9));
    g.addColorStop(0, rgba(ramp(LIQ, T + 25)));
    g.addColorStop(0.35, rgba(ramp(LIQ, T - 20)));
    g.addColorStop(1, rgba(ramp(LIQ, T - 110)));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(X(xl), Y(-1.2));
    for (let x = xl; x <= xr; x += 0.2) ctx.lineTo(X(x), Y(yb + wave(x, 0.02 + 0.03 * stir, 2.1, 1.6, 0) + wave(x, 0.025 * stir, 5.3, -4.2, 1)));
    ctx.lineTo(X(xr), Y(-1.2));
    ctx.closePath(); ctx.fill();
    // arcs under foamy slag
    if (V.immersed) {
      ctx.restore(); ctx.save();
      drawArcs(ctx, V, G, true);
      ctx.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
    }
    // slag
    if (ys - yb > 0.01) {
      const sg = ctx.createLinearGradient(0, Y(ys), 0, Y(yb));
      const top = V.foam > 0.3 ? [104, 72, 50] : [70, 46, 32];
      sg.addColorStop(0, rgba(top, 0.97));
      sg.addColorStop(0.55, rgba([78, 48, 30], 0.97));
      sg.addColorStop(1, rgba(ramp(LIQ, T - 240), 0.98));
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(X(xl), Y(yb));
      for (let x = xl; x <= xr; x += 0.2) ctx.lineTo(X(x), Y(ys + wave(x, 0.03 + 0.04 * V.foam, 1.7, 1.1, 2) + wave(x, 0.02 * stir, 4.1, -3.1, 0.5)));
      ctx.lineTo(X(xr), Y(yb));
      ctx.closePath(); ctx.fill();
      bubbles(ctx, V, G, yb, ys);
      if (V.immersed && V.arcsOn) {
        const a = 0.42 * Math.sqrt(V.P / pMax());
        for (const ex of G.eX) {
          const rg = ctx.createRadialGradient(X(ex), Y(ys - 0.1), 2, X(ex), Y(ys - 0.1), R.s * 1.3);
          rg.addColorStop(0, `rgba(255,214,150,${a})`); rg.addColorStop(1, "rgba(255,150,70,0)");
          ctx.fillStyle = rg; ctx.fillRect(X(ex - 1.4), Y(ys + 0.6), 2.8 * R.s, (ys + 0.6 - yb + 0.2) * R.s);
        }
      }
    }
    ctx.restore();
  }
  function bubbles(ctx, V, G, yb, ys) {
    const fx = APP.fx;
    const want = Math.round(70 * clamp(V.foam, 0, 1) * clamp((ys - yb) / 0.4, 0, 1));
    const B = fx.bubbles;
    while (B.length < want) B.push({ x: (Math.random() * 2 - 1) * (G.Rin + 0.4), f: Math.random(), r: 0.03 + Math.random() * 0.08, v: 0.05 + Math.random() * 0.12 });
    if (B.length > want) B.length = want;
    ctx.lineWidth = 1;
    for (const b of B) {
      if (!RM) b.f += b.v * 0.016;
      if (b.f > 1) { b.f = 0; b.x = (Math.random() * 2 - 1) * (G.Rin + 0.4); }
      const y = yb + (ys - yb) * b.f;
      ctx.beginPath(); ctx.arc(X(b.x), Y(y), Math.max(1, b.r * R.s), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(34,20,13,0.45)"; ctx.fill();
      ctx.strokeStyle = "rgba(255,184,120,0.2)"; ctx.stroke();
    }
  }
  function drawPile(ctx, V, G, st) {
    if (V.pile <= 0.05) return;
    const fx = APP.fx;
    ctx.save();
    ctx.beginPath();
    const n = 64;
    ctx.moveTo(X(-G.Rin), Y(V.pileBase - 0.35));
    for (let i = 0; i <= n; i++) { const x = -G.Rin + (2 * G.Rin * i) / n; ctx.lineTo(X(x), Y(Math.max(pileTop(V, G, x), V.pileBase - 0.35))); }
    ctx.lineTo(X(G.Rin), Y(V.pileBase - 0.35));
    ctx.closePath();
    ctx.fillStyle = "#1b1e20"; ctx.fill();
    ctx.clip();
    const Ts = st.solid_t > 0.01 ? st.Ts_C : 25;
    const heat = V.arcsOn ? V.P / pMax() : 0;
    const burner = V.NG > 0 ? 1 : 0;
    const cw = V.craterW + 0.7;
    for (const pc of fx.pieces) {
      const x = pc.u * G.Rin * 0.98;
      const hu = V.Hc * (1 - 0.25 * pc.u * pc.u);
      const y = V.pileBase - 0.15 + pc.v * hu * 1.04;
      if (y > pileTop(V, G, x) + 0.5) continue;
      let T = Ts;
      T += 520 * heat * Math.exp(-(x * x) / (cw * cw)) * Math.exp(-Math.max(0, (V.pileBase + V.Hc - V.craterDepth) - y) / 1.8);
      T += 320 * burner * Math.exp(-(G.Rin - Math.abs(x)) / 0.9) * Math.exp(-Math.abs(y - (G.hh + 0.6)) / 1.3);
      T = Math.min(1480, T * pc.hv);
      const k = ease((T - 470) / 560);
      const col = k > 0 ? mix3(pc.c, ramp(INC, T), k) : pc.c;
      ctx.save();
      ctx.translate(X(x), Y(y));
      ctx.rotate(pc.a);
      ctx.fillStyle = rgba(col);
      if (pc.type === "chunk") {
        ctx.beginPath();
        pc.pts.forEach((p, i) => (i ? ctx.lineTo(p[0] * R.s, p[1] * R.s) : ctx.moveTo(p[0] * R.s, p[1] * R.s)));
        ctx.closePath(); ctx.fill();
      } else {
        const L = pc.len * R.s, h = Math.max(1, pc.th * R.s);
        ctx.fillRect(-L / 2, -h / 2, L, h);
        if (pc.type === "beam") { ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.fillRect(-L / 2, -h * 0.12, L, h * 0.24); }
      }
      ctx.restore();
    }
    if (heat > 0 || burner) {
      ctx.globalCompositeOperation = "lighter";
      if (heat > 0) {
        const cy = V.pileBase + Math.max(0, V.Hc - V.craterDepth);
        const g = ctx.createRadialGradient(X(0), Y(cy), 2, X(0), Y(cy), (V.craterW + 1.0) * R.s);
        g.addColorStop(0, `rgba(255,170,90,${0.42 * heat})`); g.addColorStop(1, "rgba(255,120,50,0)");
        ctx.fillStyle = g; ctx.fillRect(X(-G.Rin), Y(G.htop + 1), 2 * G.Rin * R.s, (G.htop + 2) * R.s);
      }
      if (burner) {
        for (const side of [-1, 1]) {
          const g = ctx.createRadialGradient(X(side * (G.Rin - 0.6)), Y(G.hh + 0.7), 2, X(side * (G.Rin - 0.6)), Y(G.hh + 0.7), 1.5 * R.s);
          g.addColorStop(0, "rgba(255,150,70,0.3)"); g.addColorStop(1, "rgba(255,120,50,0)");
          ctx.fillStyle = g; ctx.fillRect(X(side * G.Rin - 2), Y(G.hh + 2.5), 4 * R.s, 4 * R.s);
        }
      }
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.restore();
  }
  function arcPath(i, x, yt, ys) {
    const fx = APP.fx;
    const pts = [];
    const len = Math.max(0.05, yt - ys);
    const n = Math.max(3, Math.min(7, Math.round(len / 0.12)));
    const amp = Math.min(0.1, 0.22 * len) * (0.6 + 0.6 * (1 - (fx.lastFoam || 0)));
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const j = k === 0 || k === n ? 0 : (Math.random() * 2 - 1) * amp;
      pts.push([x + j + (k === n ? (Math.random() - 0.5) * 0.18 : 0), lerp(yt, ys, f)]);
    }
    fx.arcPts[i] = pts;
    return pts;
  }
  function drawArcs(ctx, V, G, immersed) {
    if (!V.arcsOn) return;
    const fx = APP.fx;
    const inten = Math.sqrt(clamp(V.P / pMax(), 0, 1));
    fx.lastFoam = V.foam;
    const refresh = !RM && (fx.arcAge += 1) >= 2;
    if (refresh) fx.arcAge = 0;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
      const x = G.eX[i], yt = fx.tip[i];
      const ys = immersed ? V.yBath : surfaceAt(V, G, x);
      if (yt - ys < 0.06) continue;
      const flick = RM ? 1 : 0.82 + 0.18 * Math.random();
      const a = inten * flick;
      const rg = ctx.createRadialGradient(X(x), Y(ys), 1, X(x), Y(ys), (0.8 + 0.6 * inten) * R.s);
      rg.addColorStop(0, `rgba(220,236,255,${0.6 * a})`);
      rg.addColorStop(0.35, `rgba(255,196,120,${0.28 * a})`);
      rg.addColorStop(1, "rgba(255,150,70,0)");
      ctx.fillStyle = rg;
      ctx.fillRect(X(x - 1.6), Y(ys + 1.6), 3.2 * R.s, 3.2 * R.s);
      let pts = fx.arcPts[i];
      if (!pts || refresh || Math.abs(pts[0][1] - yt) > 0.05 || Math.abs(pts[pts.length - 1][1] - ys) > 0.05) pts = arcPath(i, x, yt, ys);
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.beginPath();
      pts.forEach((p, k) => (k ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))));
      ctx.strokeStyle = `rgba(150,196,255,${0.35 * a})`; ctx.lineWidth = Math.max(3, 0.24 * R.s); ctx.stroke();
      ctx.strokeStyle = `rgba(240,248,255,${0.95 * a})`; ctx.lineWidth = Math.max(1.2, 0.06 * R.s); ctx.stroke();
      if (!RM && !immersed && Math.random() < 0.5 * inten * (1 - V.foam)) {
        spawn({ k: "spark", x: x + (Math.random() - 0.5) * 0.4, y: ys + 0.05, vx: (Math.random() - 0.5) * 5, vy: 2 + Math.random() * 4, g: 9.8, life: 0, max: 0.35 + Math.random() * 0.4, r: 0.035 });
      }
    }
    ctx.restore();
  }
  function rayHit(V, G, x0, y0, dx, dy, maxLen) {
    const n = Math.hypot(dx, dy); dx /= n; dy /= n;
    for (let d = 0.2; d < maxLen; d += 0.06) {
      const x = x0 + dx * d, y = y0 + dy * d;
      if (Math.abs(x) >= G.Rin - 0.02 && d > 0.4) return [x, y, d];
      if (y <= surfaceAt(V, G, x)) return [x, y, d];
    }
    return [x0 + dx * maxLen, y0 + dy * maxLen, maxLen];
  }
  function drawJets(ctx, V, G, dt) {
    const t = R.time;
    const units = [
      { x: -G.Rin + 0.04, y: G.injL, dx: 0.82, dy: -0.57, o2: V.O2 > 0, c: false },
      { x: G.Rin - 0.04, y: G.injR, dx: -0.84, dy: -0.54, o2: false, c: V.Cinj > 0 },
    ];
    ctx.save();
    for (const u of units) {
      if (V.NG > 0) {
        const L = 1.55 * (0.9 + (RM ? 0.1 : 0.1 * Math.sin(t * 23 + u.x)));
        const nx = -u.dy, ny = u.dx;
        const tipx = u.x + u.dx * L, tipy = u.y + u.dy * L;
        const g = ctx.createLinearGradient(X(u.x), Y(u.y), X(tipx), Y(tipy));
        g.addColorStop(0, "rgba(120,170,255,0.75)"); g.addColorStop(0.3, "rgba(255,190,100,0.75)"); g.addColorStop(1, "rgba(255,110,40,0)");
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(X(u.x + nx * 0.08), Y(u.y + ny * 0.08));
        ctx.quadraticCurveTo(X(u.x + u.dx * L * 0.55 + nx * 0.42), Y(u.y + u.dy * L * 0.55 + ny * 0.42), X(tipx), Y(tipy));
        ctx.quadraticCurveTo(X(u.x + u.dx * L * 0.55 - nx * 0.42), Y(u.y + u.dy * L * 0.55 - ny * 0.42), X(u.x - nx * 0.08), Y(u.y - ny * 0.08));
        ctx.closePath(); ctx.fill();
        ctx.globalCompositeOperation = "source-over";
      }
      if (u.o2) {
        const [hx, hy] = rayHit(V, G, u.x, u.y, u.dx, u.dy, 5.5);
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(150,220,255,0.22)"; ctx.lineWidth = Math.max(3, 0.26 * R.s);
        ctx.beginPath(); ctx.moveTo(X(u.x), Y(u.y)); ctx.lineTo(X(hx), Y(hy)); ctx.stroke();
        ctx.strokeStyle = "rgba(235,250,255,0.9)"; ctx.lineWidth = Math.max(1, 0.05 * R.s);
        ctx.beginPath(); ctx.moveTo(X(u.x), Y(u.y)); ctx.lineTo(X(hx), Y(hy)); ctx.stroke();
        const rg = ctx.createRadialGradient(X(hx), Y(hy), 1, X(hx), Y(hy), 0.8 * R.s);
        rg.addColorStop(0, "rgba(255,245,220,0.8)"); rg.addColorStop(1, "rgba(255,170,90,0)");
        ctx.fillStyle = rg; ctx.fillRect(X(hx - 0.9), Y(hy + 0.9), 1.8 * R.s, 1.8 * R.s);
        ctx.globalCompositeOperation = "source-over";
        if (!RM && Math.random() < 0.6) spawn({ k: "spark", x: hx, y: hy + 0.05, vx: (Math.random() - 0.2) * 4, vy: 1.5 + Math.random() * 3.5, g: 9.8, life: 0, max: 0.3 + Math.random() * 0.4, r: 0.03 });
      }
      if (u.c) {
        const [hx, hy, d] = rayHit(V, G, u.x, u.y, u.dx, u.dy, 5.5);
        const rate = clamp(V.Cinj / 60, 0.2, 1.6);
        const n = RM ? 6 : Math.round(10 * rate);
        ctx.fillStyle = "rgba(20,20,20,0.9)";
        for (let k = 0; k < n; k++) {
          const f = RM ? (k + 0.5) / n : (t * 1.8 + k / n) % 1;
          const px = u.x + u.dx * d * f + (Math.sin(k * 12.9 + t * 9) * 0.05), py = u.y + u.dy * d * f + (Math.cos(k * 7.3 + t * 11) * 0.05);
          ctx.beginPath(); ctx.arc(X(px), Y(py), Math.max(1.2, 0.05 * R.s), 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = "rgba(170,175,180,0.28)"; ctx.lineWidth = Math.max(1, 0.08 * R.s);
        ctx.beginPath(); ctx.moveTo(X(u.x), Y(u.y)); ctx.lineTo(X(hx), Y(hy)); ctx.stroke();
      }
    }
    ctx.restore();
  }
  function drawWallDetails(ctx, V, G) {
    // injector boxes
    const boxes = [[-G.Ro - 0.35, -G.Rin + 0.04, G.injL, V.O2 > 0 || V.NG > 0], [G.Rin - 0.04, G.Ro + 0.35, G.injR, V.Cinj > 0 || V.NG > 0]];
    for (const [x0, x1, y, on] of boxes) {
      ctx.fillStyle = on ? "#8a6a48" : "#5d4a37";
      ctx.fillRect(X(x0), Y(y + 0.18), (x1 - x0) * R.s, 0.36 * R.s);
      ctx.strokeStyle = "#2a2019"; ctx.lineWidth = 1; ctx.strokeRect(X(x0) + 0.5, Y(y + 0.18) + 0.5, (x1 - x0) * R.s - 1, 0.36 * R.s - 1);
    }
    // door lip glow when slag flows
    if (V.overflow) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(X(-G.Ro), Y(G.hh + 0.1), 1, X(-G.Ro), Y(G.hh + 0.1), 0.9 * R.s);
      g.addColorStop(0, "rgba(255,150,70,0.45)"); g.addColorStop(1, "rgba(255,120,50,0)");
      ctx.fillStyle = g; ctx.fillRect(X(-G.Ro - 1), Y(G.hh + 1), 2 * R.s, 2 * R.s);
      ctx.restore();
    }
  }
  function drawDriChute(ctx, V, G) {
    const x = G.driX, y0 = G.htop + 0.62;
    ctx.fillStyle = "#2f3a3f";
    ctx.fillRect(X(x - 0.24), Y(VIEW.y1 + 0.5), 0.48 * R.s, (VIEW.y1 + 0.5 - y0) * R.s);
    ctx.strokeStyle = "#4b5a60"; ctx.lineWidth = 1;
    ctx.strokeRect(X(x - 0.24) + 0.5, Y(VIEW.y1 + 0.5), 0.48 * R.s - 1, (VIEW.y1 + 0.5 - y0) * R.s);
    if (V.feed > 0) {
      const fx = APP.fx;
      fx.acc.pellet += (RM ? 0 : 1) * clamp(V.feed / 5000, 0.2, 1.5) * 0.9;
      const hot = APP.cfg.pr.dri_T_C > 300;
      while (fx.acc.pellet >= 1) {
        fx.acc.pellet -= 1;
        spawn({ k: "pellet", x: x + (Math.random() - 0.5) * 0.3, y: G.htop + 0.3, vx: (Math.random() - 0.5) * 0.3, vy: -1.5 - Math.random(), g: 9.8, life: 0, max: 2, r: 0.07, hot });
      }
      if (RM) {
        ctx.fillStyle = hot ? "rgba(255,150,70,0.9)" : "rgba(110,110,106,0.9)";
        for (let k = 0; k < 8; k++) { ctx.beginPath(); ctx.arc(X(x + ((k * 37) % 7 - 3) * 0.04), Y(G.htop + 0.4 - k * ((G.htop + 0.4 - V.ySlag) / 8)), Math.max(1.5, 0.07 * R.s), 0, Math.PI * 2); ctx.fill(); }
      }
    }
  }
  function drawDuct(ctx, V, G) {
    const x = G.ductX, yb = G.htop + 1.85, yh0 = G.htop + 2.2, yh1 = G.htop + 2.85;
    ctx.beginPath();
    ctx.moveTo(X(x - 0.62), Y(yb)); ctx.lineTo(X(x - 0.62), Y(yh1)); ctx.lineTo(X(VIEW.x1 + 1), Y(yh1));
    ctx.lineTo(X(VIEW.x1 + 1), Y(yh0)); ctx.lineTo(X(x + 0.62), Y(yh0)); ctx.lineTo(X(x + 0.62), Y(yb)); ctx.closePath();
    ctx.fillStyle = "#2f3b40"; ctx.fill();
    ctx.strokeStyle = "#4e5f66"; ctx.lineWidth = 1; ctx.stroke();
    const ref = 2 * Math.max(40, APP.cfg.pr.O2_Nm3_min) * 44.615 / 60;
    const pc = clamp(V.COrate / ref, 0, 1.2);
    if (pc > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const flick = RM ? 1 : 0.8 + 0.2 * Math.sin(R.time * 17) * Math.sin(R.time * 7.3);
      const g = ctx.createLinearGradient(0, Y(yb - 0.3), 0, Y(yh0));
      g.addColorStop(0, `rgba(255,170,80,${0.55 * pc * flick})`); g.addColorStop(0.5, `rgba(255,120,50,${0.25 * pc * flick})`); g.addColorStop(1, "rgba(255,90,40,0)");
      ctx.fillStyle = g;
      ctx.fillRect(X(x - 0.5), Y(yh0), 1.0 * R.s, (yh0 - yb + 0.3) * R.s);
      const g2 = ctx.createLinearGradient(X(x), 0, X(VIEW.x1), 0);
      g2.addColorStop(0, `rgba(255,120,50,${0.18 * pc * flick})`); g2.addColorStop(1, "rgba(255,90,40,0)");
      ctx.fillStyle = g2; ctx.fillRect(X(x - 0.5), Y(yh1 - 0.08), (VIEW.x1 - x + 1) * R.s, (yh1 - yh0 - 0.16) * R.s);
      ctx.restore();
    }
  }
  function drawRoofGroup(ctx, V, G) {
    const fx = APP.fx, rx = V.rx, ry = V.ry;
    const L = -G.Ro - 0.2, Rr = G.Ro + 0.2, y0 = G.htop + ry, rise = G.roofRise;
    // electrodes (behind roof hole edges but in front of arms)
    for (let i = 0; i < 3; i++) {
      const ex = G.eX[i] + rx, ty = fx.tip[i] + ry;
      if (ex - 0.4 > VIEW.x1 + 0.5) continue;
      const w = G.eW;
      const g = ctx.createLinearGradient(X(ex - w / 2), 0, X(ex + w / 2), 0);
      g.addColorStop(0, "#26292b"); g.addColorStop(0.35, "#5c6266"); g.addColorStop(0.6, "#3d4245"); g.addColorStop(1, "#1e2123");
      ctx.fillStyle = g;
      ctx.fillRect(X(ex - w / 2), Y(VIEW.y1 + 0.5), w * R.s, (VIEW.y1 + 0.5 - ty) * R.s);
      ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 1;
      for (let j = ty + 2.4; j < VIEW.y1; j += 2.4) { ctx.beginPath(); ctx.moveTo(X(ex - w / 2), Y(j)); ctx.lineTo(X(ex + w / 2), Y(j)); ctx.stroke(); }
      const ay = fx.tip[i] + ry + ARM + 0.42 * i;
      if (ay < VIEW.y1 + 0.5) { ctx.fillStyle = "#4b3f33"; ctx.fillRect(X(ex - w / 2 - 0.1), Y(ay + 0.24), (w + 0.2) * R.s, 0.48 * R.s); }
      if (V.arcsOn) {
        const tg = ctx.createLinearGradient(0, Y(ty), 0, Y(ty + 0.7));
        tg.addColorStop(0, "rgba(255,220,160,0.95)"); tg.addColorStop(1, "rgba(255,140,60,0)");
        ctx.fillStyle = tg; ctx.fillRect(X(ex - w / 2), Y(ty + 0.7), w * R.s, 0.7 * R.s);
      }
    }
    if (L + rx > VIEW.x1 + 0.5) return;
    // roof arch
    ctx.beginPath();
    ctx.moveTo(X(L + rx), Y(y0));
    ctx.quadraticCurveTo(X(rx), Y(y0 + rise * 1.5), X(Rr + rx), Y(y0));
    ctx.lineTo(X(Rr + rx), Y(y0 + 0.38));
    ctx.quadraticCurveTo(X(rx), Y(y0 + 0.38 + rise * 2), X(L + rx), Y(y0 + 0.38));
    ctx.closePath();
    ctx.fillStyle = "#35434a"; ctx.fill();
    ctx.strokeStyle = "#5a6d75"; ctx.lineWidth = 1; ctx.stroke();
    // delta (refractory centre)
    const dy = (x) => y0 + 0.38 + rise * (1 - (x / Rr) * (x / Rr)) - 0.04;
    ctx.beginPath();
    ctx.moveTo(X(-1.95 + rx), Y(dy(-1.95)));
    for (let x = -1.95; x <= 1.95; x += 0.15) ctx.lineTo(X(x + rx), Y(dy(x)));
    ctx.lineTo(X(1.95 + rx), Y(y0 + rise * 0.75 * (1 - (1.95 / Rr) ** 2) + 0.02));
    for (let x = 1.95; x >= -1.95; x -= 0.15) ctx.lineTo(X(x + rx), Y(y0 + 0.75 * rise * (1 - (x / Rr) * (x / Rr)) + 0.02));
    ctx.closePath();
    ctx.fillStyle = "#6a5a4f"; ctx.fill();
    // holes: electrodes, 4th, 5th
    const holes = G.eX.map((x) => [x, G.eW + 0.18]).concat([[G.ductX, 1.0], [G.driX, 0.52]]);
    for (const [hx, hw] of holes) {
      ctx.fillStyle = "#0b0e10";
      const top = dy(hx) + 0.06, bot = y0 + 0.75 * rise * (1 - (hx / Rr) * (hx / Rr)) - 0.04;
      ctx.fillRect(X(hx + rx - hw / 2), Y(top), hw * R.s, (top - bot) * R.s);
    }
    // re-draw electrodes crossing the roof
    for (let i = 0; i < 3; i++) {
      const ex = G.eX[i] + rx, ty = fx.tip[i] + ry, w = G.eW;
      const top = dy(G.eX[i]) + 0.1, bot = Math.max(ty, y0 - 0.2);
      if (top <= bot) continue;
      const g = ctx.createLinearGradient(X(ex - w / 2), 0, X(ex + w / 2), 0);
      g.addColorStop(0, "#26292b"); g.addColorStop(0.35, "#5c6266"); g.addColorStop(0.6, "#3d4245"); g.addColorStop(1, "#1e2123");
      ctx.fillStyle = g; ctx.fillRect(X(ex - w / 2), Y(top), w * R.s, (top - bot) * R.s);
      if (V.arcsOn) {
        ctx.save(); ctx.globalCompositeOperation = "lighter";
        const rg = ctx.createRadialGradient(X(ex), Y(top), 1, X(ex), Y(top), 0.7 * R.s);
        rg.addColorStop(0, "rgba(255,170,90,0.35)"); rg.addColorStop(1, "rgba(255,130,60,0)");
        ctx.fillStyle = rg; ctx.fillRect(X(ex - 0.8), Y(top + 0.8), 1.6 * R.s, 1.6 * R.s);
        ctx.restore();
      }
    }
    // 4th-hole elbow (moves with roof)
    const ex = G.ductX + rx;
    ctx.fillStyle = "#3a484e";
    ctx.fillRect(X(ex - 0.55), Y(G.htop + 1.6 + ry), 1.1 * R.s, (1.6 - 0.62) * R.s);
    ctx.strokeStyle = "#5a6d75"; ctx.strokeRect(X(ex - 0.55) + 0.5, Y(G.htop + 1.6 + ry) + 0.5, 1.1 * R.s - 1, (1.6 - 0.62) * R.s - 1);
  }
  function drawStreams(ctx, V, G, st, dt) {
    const t = R.time;
    if (V.tapStream) {
      const T = APP.fx.tapFrom ? APP.fx.tapFrom.T : st.Tl_C;
      const [sx, sy] = rotPt(V, G, G.ebtX, -0.45);
      const top = -1.3, lvl = lerp(VIEW.y0 - 0.2, top - 0.28, V.ladle);
      const w = 0.24;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const glow = ctx.createLinearGradient(X(sx - 0.6), 0, X(sx + 0.6), 0);
      glow.addColorStop(0, "rgba(255,160,70,0)"); glow.addColorStop(0.5, "rgba(255,180,90,0.35)"); glow.addColorStop(1, "rgba(255,160,70,0)");
      ctx.fillStyle = glow; ctx.fillRect(X(sx - 0.6), Y(sy), 1.2 * R.s, (sy - lvl) * R.s);
      ctx.restore();
      ctx.fillStyle = rgba(ramp(LIQ, T + 20));
      ctx.beginPath();
      const n = 12;
      for (let k = 0; k <= n; k++) { const y = lerp(sy, lvl, k / n); const wob = RM ? 0 : 0.03 * Math.sin(t * 20 + k); ctx.lineTo(X(sx - w / 2 + wob - 0.02 * k / n), Y(y)); }
      for (let k = n; k >= 0; k--) { const y = lerp(sy, lvl, k / n); const wob = RM ? 0 : 0.03 * Math.sin(t * 20 + k + 1.3); ctx.lineTo(X(sx + w / 2 + wob + 0.02 * k / n), Y(y)); }
      ctx.closePath(); ctx.fill();
      if (!RM && Math.random() < 0.7) spawn({ k: "spark", x: sx + (Math.random() - 0.5) * 0.4, y: lvl + 0.05, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 3, g: 9.8, life: 0, max: 0.4, r: 0.035 });
    }
    if (V.overflow) {
      const x0 = -G.Ro - 0.04, y0 = G.hh + 0.04, x1 = -5.95 + 0.4, y1 = lerp(VIEW.y0 - 0.2, -1.37, V.potFill);
      ctx.save();
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(120,52,24,0.95)"; ctx.lineWidth = Math.max(3, 0.26 * R.s);
      ctx.beginPath(); ctx.moveTo(X(x0), Y(y0)); ctx.quadraticCurveTo(X(x0 - 0.9), Y(y0 + 0.1), X(x1), Y(y1)); ctx.stroke();
      ctx.strokeStyle = `rgba(245,140,60,${RM ? 0.8 : 0.65 + 0.25 * Math.sin(t * 13)})`; ctx.lineWidth = Math.max(1.5, 0.11 * R.s);
      ctx.beginPath(); ctx.moveTo(X(x0), Y(y0)); ctx.quadraticCurveTo(X(x0 - 0.9), Y(y0 + 0.1), X(x1), Y(y1)); ctx.stroke();
      ctx.restore();
    }
    if (APP.fx.flare > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const a = APP.fx.flare * (RM ? 0.5 : 0.35 + 0.25 * Math.random());
      const g = ctx.createRadialGradient(X(0), Y(G.htop + 0.6), 4, X(0), Y(G.htop + 0.6), 3.4 * R.s);
      g.addColorStop(0, `rgba(255,200,110,${a})`); g.addColorStop(1, "rgba(255,110,40,0)");
      ctx.fillStyle = g; ctx.fillRect(X(-4), Y(G.htop + 4), 8 * R.s, 5 * R.s);
      ctx.restore();
    }
  }
  function spawn(p) { if (PARTS.length < 500) PARTS.push(p); }
  function particles(ctx, V, G, dt) {
    const fx = APP.fx;
    // falling scrap from the bucket
    if (V.ph === "charge" && V.chargeP > 0.56 && V.chargeP < 0.9 && !RM) {
      fx.acc.scrap += dt * 40;
      while (fx.acc.scrap >= 1) {
        fx.acc.scrap -= 1;
        const pc = fx.pieces[Math.floor(Math.random() * fx.pieces.length)];
        spawn({ k: "scrap", x: (Math.random() - 0.5) * 3.8, y: G.htop + 2.1, vx: (Math.random() - 0.5) * 0.8, vy: -2 - Math.random() * 2, g: 9.8, life: 0, max: 3, r: 0, pc, a: Math.random() * 6, va: (Math.random() - 0.5) * 3 });
      }
    }
    ctx.save();
    for (let i = PARTS.length - 1; i >= 0; i--) {
      const p = PARTS[i];
      p.life += dt;
      p.vy -= (p.g || 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      let dead = p.life > p.max;
      if (p.k === "pellet" && p.y <= V.ySlag) dead = true;
      if (p.k === "scrap" && p.y <= Math.max(pileTop(V, G, p.x), V.ySlag) + 0.1) dead = true;
      if (dead) { PARTS.splice(i, 1); continue; }
      if (p.k === "spark") {
        const f = 1 - p.life / p.max;
        ctx.fillStyle = `rgba(255,${190 + 50 * f | 0},${110 + 90 * f | 0},${0.9 * f})`;
        ctx.fillRect(X(p.x) - 1, Y(p.y) - 1, Math.max(1.5, p.r * R.s), Math.max(1.5, p.r * R.s));
      } else if (p.k === "pellet") {
        ctx.fillStyle = p.hot ? "rgba(255,150,70,0.95)" : "rgba(112,112,108,0.95)";
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), Math.max(1.4, p.r * R.s), 0, Math.PI * 2); ctx.fill();
      } else if (p.k === "scrap") {
        p.a += p.va * dt;
        ctx.save(); ctx.translate(X(p.x), Y(p.y)); ctx.rotate(p.a);
        ctx.fillStyle = rgba(p.pc.c);
        const L = Math.min(1.2, p.pc.len) * R.s, h = Math.max(1.5, (p.pc.th || 0.2) * R.s);
        ctx.fillRect(-L / 2, -h / 2, L, h);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  function drawBucket(ctx, V, G) {
    if (V.ph !== "charge" || !APP.sim.buckets.length) return;
    const q = V.chargeP;
    const yIn = G.htop + 2.2, yOut = VIEW.y1 + 4.2;
    let by;
    if (q < 0.25) return;
    if (q < 0.5) by = lerp(yOut, yIn, ease((q - 0.25) / 0.25));
    else if (q < 0.84) by = yIn;
    else by = lerp(yIn, yOut, ease((q - 0.84) / 0.16));
    const open = ease((q - 0.55) / 0.08);
    const full = 1 - ease((q - 0.55) / 0.33);
    const hB = 2.9, wt = 2.75, wb = 2.35;
    // cables
    ctx.strokeStyle = "#56656b"; ctx.lineWidth = Math.max(1, 0.05 * R.s);
    ctx.beginPath(); ctx.moveTo(X(-wt + 0.3), Y(by + hB)); ctx.lineTo(X(0), Y(by + hB + 2.2)); ctx.lineTo(X(wt - 0.3), Y(by + hB)); ctx.moveTo(X(0), Y(by + hB + 2.2)); ctx.lineTo(X(0), Y(VIEW.y1 + 1)); ctx.stroke();
    // scrap heap on top
    if (full > 0.02) {
      ctx.fillStyle = "#4e4a45";
      ctx.beginPath(); ctx.moveTo(X(-wt + 0.15), Y(by + hB));
      for (let x = -wt + 0.15; x <= wt - 0.15; x += 0.3) ctx.lineTo(X(x), Y(by + hB + full * (0.45 + 0.25 * Math.sin(x * 3.1 + 1)) * (1 - (x / wt) ** 2)));
      ctx.lineTo(X(wt - 0.15), Y(by + hB)); ctx.closePath(); ctx.fill();
    }
    // body
    ctx.fillStyle = "#3b464b"; ctx.strokeStyle = "#65777e"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(-wt), Y(by + hB)); ctx.lineTo(X(wt), Y(by + hB)); ctx.lineTo(X(wb), Y(by + 0.6)); ctx.lineTo(X(-wb), Y(by + 0.6)); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#2c3539";
    ctx.fillRect(X(-wt + 0.15), Y(by + hB - 0.25), (2 * wt - 0.3) * R.s, 0.18 * R.s);
    // clamshell jaws
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(X(side * wb), Y(by + 0.6));
      ctx.rotate(side * open * 1.1);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(-side * wb * R.s, 0); ctx.quadraticCurveTo(-side * wb * 0.6 * R.s, 0.75 * R.s, 0, 0.55 * R.s); ctx.closePath();
      ctx.fillStyle = "#34404a"; ctx.fill(); ctx.strokeStyle = "#65777e"; ctx.stroke();
      ctx.restore();
    }
  }
  function drawLabels(ctx, V, G, st) {
    const small = R.W < 760;
    const fs = small ? 10 : 11;
    const font = `500 ${fs}px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace`;
    const dim = "rgba(170,186,192,0.9)", lit = "#eef4f6", bg = "rgba(12,16,18,0.74)";
    ctx.save();
    ctx.font = font;
    ctx.textBaseline = "middle";
    const put = (text, x, y, align, color, ax, ay) => {
      const w = ctx.measureText(text).width, h = fs + 7;
      const px = X(x), py = Y(y);
      const x0 = clamp(align === "right" ? px - w - 8 : align === "center" ? px - w / 2 - 4 : px, 4, R.W - w - 12);
      if (ax !== undefined) {
        ctx.strokeStyle = "rgba(170,186,192,0.45)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(align === "right" ? x0 + w + 8 : x0, py); ctx.lineTo(X(ax), Y(ay)); ctx.stroke();
        ctx.fillStyle = "rgba(210,222,226,0.8)"; ctx.beginPath(); ctx.arc(X(ax), Y(ay), 2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = bg; ctx.fillRect(x0, py - h / 2, w + 8, h);
      ctx.fillStyle = color; ctx.fillText(text, x0 + 4, py + 0.5);
    };
    const ph = V.ph;
    if (V.roofClosed && !V.tilt && R.W >= 800) put("ELECTRODES", 3.4, 7.95, "left", dim, 0.3 + G.eX[2], 7.65);
    put("OFF-GAS · 4TH HOLE", G.ductX + 0.8, G.htop + 1.85, "left", V.COrate > 20 ? lit : dim);
    put(APP.sim.plan.dri_kg > 0 ? (V.feed > 0 ? "DRI FEED · " + fmt(V.feed / 1000, 1) + " t/min" : "DRI FEED · 5TH HOLE") : "5TH HOLE", G.driX - 0.4, G.htop + 1.45, "right", V.feed > 0 ? lit : dim);
    put(V.O2 > 0 ? "O₂ LANCE · " + fmt(V.O2) + " Nm³/min" : "O₂ LANCE / BURNER", -G.Ro - 0.7, G.injL + 0.5, "right", V.O2 > 0 ? lit : dim, -G.Ro - 0.25, G.injL + 0.2);
    put(V.Cinj > 0 ? "CARBON · " + fmt(V.Cinj) + " kg/min" : "CARBON INJECTOR", G.Ro + 0.7, G.injR + 0.55, "left", V.Cinj > 0 ? lit : dim, G.Ro + 0.3, G.injR + 0.2);
    put(V.overflow ? "SLAG DOOR · FLOWING" : "SLAG DOOR", -G.Ro - 0.7, G.hh + 0.55, "right", V.overflow ? lit : dim, -G.Ro - 0.15, G.hh + 0.5);
    put("SLAG POT", -5.95, -2.45, "center", dim);
    put("EBT TAP HOLE", G.Ro + 1.05, -0.2, "left", V.tapStream ? lit : dim, G.ebtX + 0.12, -0.3);
    if (V.ladleX < VIEW.x1 - 1) put(V.ladle > 0.02 ? "LADLE · " + fmt(V.ladle * (APP.fx.tapFrom ? APP.fx.tapFrom.metal - heelT() : tapNom())) + " t" : "LADLE", V.ladleX, -2.45, "center", V.tapStream ? lit : dim);
    // live tags inside the furnace
    if (V.metal > 1 && V.yBath > 0.2 && ph !== "tap") put("BATH " + fmt(st.Tl_C) + " °C", 0, Math.max(0.25, V.yBath * 0.45), "center", lit);
    if (V.pile > 1 && V.Hc > 0.5) {
      const x = G.Rin * 0.62, y = pileTop(V, G, x);
      put("SCRAP " + fmt(V.pile) + " t · " + (st.solid_t > 0.01 ? fmt(st.Ts_C) : "25") + " °C", x + 0.4, Math.min(y + 0.55, G.htop + 0.2), "left", lit, x, y);
    }
    if (V.foam > 0.35 && V.slag > 0.5 && V.pile < 25) put("FOAMY SLAG · " + fmt(V.foam * 100) + " %", -G.Rin + 0.45, Math.min(V.ySlag + 0.4, G.htop - 0.3), "left", lit, -G.Rin + 0.8, V.ySlag - 0.05);
    ctx.restore();
  }

  // ------------------------------------------------------------------ HUD, tiles, alarms
  function phaseTitle(s) {
    const n = s.buckets.length, ph = s.phase;
    if (ph === "charge") return `Charging · bucket ${s.k + 1} of ${n}`;
    if (ph === "bore") return "Bore-in";
    if (ph === "melt") return s.feeding ? "Melting · DRI feed" : n > 1 ? `Melting · bucket ${s.k} of ${n}` : "Melting";
    if (ph === "refine") return "Refining · heating to tap";
    if (ph === "tap") return "Tapping";
    if (ph === "turnaround") return "Turnaround";
    return "Heat complete";
  }
  function phaseLine(s, st) {
    const L = st.last || {};
    const ph = s.phase;
    if (L.outage && ph !== "charge") return "Grid outage: arcs off, bath losing heat";
    if (ph === "charge") return `Roof swung out · ${fmt(bucketMetal(s, s.k), 1)} t of scrap going in`;
    if (ph === "bore") return `Electrodes boring into the pile at ${fmt(L.P || 0)} MW`;
    if (ph === "melt" && s.feeding) return `DRI ${fmt(L.feed_kg_min || 0)} kg/min · bath ${fmt(st.Tl_C)} °C · foam ${fmt(st.foam * 100)} %`;
    if (ph === "melt") return `${fmt(st.solid_t, 1)} t unmelted · ${L.NG > 0 ? "burners on · " : ""}O₂ ${fmt(L.O2 || 0)} Nm³/min`;
    if (ph === "refine") return `Bath ${fmt(st.Tl_C)} → ${fmt(s.p.T_tap_C)} °C · C ${fmt(st.C_pct, 3)} % (aim ${fmt(s.p.C_aim_pct, 2)})`;
    if (ph === "tap" && s.tap) return `${fmt(s.tap.kg / 1000, 1)} t into the ladle at ${fmt(s.tap.T_C)} °C`;
    if (ph === "turnaround") return "Fettling the banks · ladle to the secondary station";
    return "Ready for the next heat";
  }
  function updateUI() {
    const s = APP.sim, st = s.state(), L = st.last || {}, p = s.p;
    $("clk-t").textContent = mmss(s.t);
    $("clk-wall").textContent = hhmm(nowAbs());
    $("hud-phase").textContent = phaseTitle(s);
    $("hud-sub").textContent = phaseLine(s, st);
    $("hud-mw").textContent = fmt(L.P || 0);
    const ban = $("banner");
    if (L.outage && s.phase !== "done") { ban.innerHTML = ICON.crit + "<span>Grid outage · arcs off</span>"; ban.hidden = false; }
    else ban.hidden = true;
    // tiles
    const liquid = st.metal_t > 0.5;
    const activePh = ["bore", "melt", "refine"].includes(s.phase);
    $("v-bath").textContent = liquid ? fmt(st.Tl_C) : "–";
    const lo = 1450, hi = 1700;
    const gp = (T) => (100 * clamp((T - lo) / (hi - lo), 0, 1)).toFixed(1) + "%";
    $("g-bath").style.width = liquid ? gp(st.Tl_C) : "0%";
    $("g-bath-liq").style.left = gp(st.liquidus_C);
    $("g-bath-aim").style.left = gp(p.T_tap_C);
    $("s-bath").textContent = `liquidus ${fmt(st.liquidus_C)} · tap aim ${fmt(p.T_tap_C)}`;
    const tb = $("t-bath");
    tb.classList.toggle("crit", s.flags.includes("bath_freezing") && activePh);
    tb.classList.toggle("warn", liquid && activePh && st.Tl_C < st.liquidus_C + 25 && !s.flags.includes("bath_freezing"));
    const P = L.P || 0, cap = s.env.cap_at(s.t);
    $("v-power").textContent = fmt(P);
    $("g-power").style.width = (100 * clamp(P / pMax(), 0, 1)).toFixed(1) + "%";
    const capMk = $("g-power-cap");
    if (cap < pMax()) { capMk.hidden = false; capMk.style.left = (100 * clamp(cap / pMax(), 0, 1)).toFixed(1) + "%"; } else capMk.hidden = true;
    const limited = L.on && cap < pMax() && P >= cap - 1e-6 && P < pMax() - 1e-6;
    $("s-power").textContent = L.outage ? "outage: grid allows 0 MW" : cap < pMax() ? `grid limit ${fmt(cap)} MW${limited ? " · limiting" : ""}` : `rated ${fmt(pMax())} MW · no grid limit`;
    const tp = $("t-power");
    tp.classList.toggle("crit", !!L.outage);
    tp.classList.toggle("warn", !L.outage && !!limited);
    $("v-steel").textContent = fmt(st.metal_t, 1);
    $("s-steel").textContent = `heel ${fmt(heelT())} t · tap aim ${fmt(tapNom())} t`;
    const unm = st.solid_t + st.dri_left_t;
    $("v-solid").textContent = fmt(unm, 1);
    const parts = [];
    if (st.solid_t > 0.05) parts.push(`scrap ${fmt(st.solid_t, 1)} t · ${fmt(st.Ts_C)} °C`);
    if (st.dri_total_t > 0) parts.push(`DRI ${fmt(st.dri_left_t, 1)} / ${fmt(st.dri_total_t)} t`);
    $("s-solid").textContent = parts.join(" · ") || "all melted";
    $("v-c").textContent = liquid ? fmt(st.C_pct, 3) : "–";
    $("s-c").textContent = `tap aim ${fmt(p.C_aim_pct, 2)} %`;
    $("v-feo").textContent = st.slag_t > 0.2 ? fmt(st.FeO_pct, 1) : "–";
    $("s-feo").textContent = `slag ${fmt(st.slag_t, 1)} t · foam ${fmt(st.foam * 100)} % · arc eff. ${fmt((st.eta_arc || 0) * 100)} %`;
    $("t-slag").classList.toggle("warn", st.slag_t > 0.2 && st.FeO_pct > 45);
    const kwh = s.cum.MWh * 1000 / tapNom();
    $("v-kwh").textContent = fmt(kwh);
    $("s-kwh").textContent = `${fmt(s.cum.MWh, 1)} MWh · forecast ${APP.fc ? fmt(APP.fc.res.kWh_t) : "–"} kWh/t`;
    $("v-o2").textContent = fmt(L.O2 || 0);
    $("s-o2").textContent = `carbon ${fmt(L.Cinj || 0)} kg/min · gas ${fmt(L.NG || 0)} Nm³/min`;
    $("v-price").textContent = fmt(s.env.price_at(s.t));
    $("s-price").textContent = `electricity so far $${fmt(s.cost.electricity)}`;
    const co2 = (s.cum.CO_mol + s.cum.CO2_mol) * 0.04401 / 1000;
    $("v-co2").textContent = fmt(co2, 1);
    $("s-co2").textContent = `grid electricity (Scope 2) ${fmt(s.cum.MWh * s.env.grid_ef, 1)} t`;
  }
  function computeAlarms() {
    const s = APP.sim, st = s.state(), L = st.last || {}, out = [];
    const ph = s.phase, active = ["bore", "melt", "refine"].includes(ph);
    if (L.outage && ph !== "done") out.push(["crit", "Grid outage", "Arc power is 0 MW; oxygen and carbon stop with it and the bath cools."]);
    if (s.flags.includes("bath_freezing")) out.push(["crit", "Bath froze", "The bath fell to its liquidus and part of it solidified."]);
    if (s.flags.includes("timeout")) out.push(["crit", "Heat timed out", "Tapped at the 300 min limit without reaching the aims."]);
    if (s.flags.includes("short_tap")) out.push(["warn", "Short tap", "Less than half the nominal tap weight left the furnace."]);
    const cap = s.env.cap_at(s.t);
    if (!L.outage && L.on && cap < pMax() && (L.P || 0) >= cap - 1e-6) out.push(["warn", "Power limited", `Grid limit holds the arcs at ${fmt(cap)} MW of ${fmt(pMax())} MW rated.`]);
    if (active && st.metal_t > 1 && st.Tl_C < st.liquidus_C + 25 && !s.flags.includes("bath_freezing")) out.push(["warn", "Bath near liquidus", `${fmt(st.Tl_C)} °C against a liquidus of ${fmt(st.liquidus_C)} °C.`]);
    if (active && st.slag_t > 0.5 && st.FeO_pct > 45) out.push(["warn", "High slag FeO", `${fmt(st.FeO_pct, 1)} % FeO: iron is going to the slag.`]);
    const r = APP.done ? APP.final : APP.fc && APP.fc.res;
    if (r && r.off_spec.length) {
      const g = EAF.GRADES[s.p.grade];
      for (const el of r.off_spec) out.push(["warn", `${el} over grade${APP.done ? "" : " (forecast)"}`, `${fmt(r.chem_pct[el], 3)} % against the ${g.name.toLowerCase()} limit of ${fmt(g[el], 3)} %. Only the charge can fix this.`]);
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
    { id: "power", title: "Arc power", unit: "MW", series: [{ key: "P_MW", label: "Arc power", c: "--s1", d: 0 }] },
    { id: "temp", title: "Bath temperature", unit: "°C", series: [{ key: "T_C", label: "Bath", c: "--s1", d: 0 }] },
    { id: "carbon", title: "Bath carbon", unit: "%", series: [{ key: "C_pct", label: "Carbon", c: "--s1", d: 3 }] },
    { id: "charge", title: "Unmelted charge", unit: "t", series: [{ key: "solid_t", label: "Scrap pile", c: "--s1", d: 1 }, { key: "dri", label: "DRI to feed", c: "--s2", d: 1, dri: true }] },
  ];
  const CH = {};
  function buildCharts() {
    const host = $("charts");
    host.innerHTML = CHARTS.map((c) => `<figure class="chart" id="ch-${c.id}"><figcaption><span class="ct">${c.title}<span>${c.unit}</span></span><span class="legend" id="lg-${c.id}"></span></figcaption><div class="plot"><svg id="sv-${c.id}" tabindex="0" role="img" aria-label="${c.title} over the heat, measured and forecast"></svg><div class="tip" id="tp-${c.id}" hidden></div></div></figure>`).join("");
    for (const c of CHARTS) {
      const svg = $("sv-" + c.id);
      CH[c.id] = { spec: c, svg, tip: $("tp-" + c.id), plot: svg.parentElement, geom: null };
      const onMove = (ev) => {
        const g = CH[c.id].geom;
        if (!g) return;
        const r = svg.getBoundingClientRect();
        const x = ev.clientX - r.left;
        const t = clamp(((x - g.m.l) / g.iw) * g.xMax, 0, g.xMax);
        APP.hoverT = t; APP.hoverChart = c.id;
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
    if (key === "liq") {
      const f = (arr) => arr.map((c) => 1535.85 - 88 * c);
      return { th: s.log.t_min, vh: f(s.log.C_pct), tf: fc ? fc.log.t_min : null, vf: fc ? f(fc.log.C_pct) : null };
    }
    const hist = key === "dri" ? APP.extra.dri : s.log[key];
    const fut = fc ? (key === "dri" ? fc.dri : fc.log[key]) : null;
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
  function chartSeriesList(spec) {
    return spec.series.filter((s) => !s.dri || (APP.sim.plan.dri_kg > 0));
  }
  function renderChart(id) {
    const ch = CH[id], spec = ch.spec, s = APP.sim, fc = APP.fc;
    const W = Math.max(220, ch.plot.clientWidth), H = 168;
    const m = { l: 42, r: 12, t: 12, b: 22 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const xMax = xMaxMin();
    const xs = (t) => m.l + (clamp(t, 0, xMax) / xMax) * iw;
    const n = s.log.t_min.length;
    const list = chartSeriesList(spec);
    let lo = 0, hi = 1;
    const allVals = [];
    for (const se of list) {
      const a = seriesArrays(se.key);
      for (let i = 0; i < n; i++) if (a.vh[i] !== null && isFinite(a.vh[i])) allVals.push(a.vh[i]);
      if (a.vf) for (let i = Math.max(0, n - 1); i < a.vf.length; i++) if (a.vf[i] !== null && isFinite(a.vf[i])) allVals.push(a.vf[i]);
    }
    const vmax = allVals.length ? Math.max(...allVals) : 1, vmin = allVals.length ? Math.min(...allVals) : 0;
    if (id === "power") { lo = 0; hi = pMax() * 1.08; }
    else if (id === "temp") {
      const vals = allVals.filter((v) => v > 1200);
      const mn = vals.length ? Math.min(...vals) : 1500, mx = vals.length ? Math.max(...vals) : 1650;
      lo = Math.floor(Math.min(1480, mn - 15) / 50) * 50;
      hi = Math.ceil(Math.max(s.p.T_tap_C + 25, mx + 10) / 50) * 50;
    } else if (id === "carbon") { lo = 0; hi = Math.max(0.16, vmax * 1.15, s.p.C_aim_pct * 1.6); }
    else { lo = 0; hi = Math.max(5, vmax * 1.08); }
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
    // outage bands (history + forecast)
    const outH = s.log.outage, tH = s.log.t_min;
    const bandsH = runs(outH, tH);
    const bandsF = fc ? runs(fc.log.outage.slice(n), fc.log.t_min.slice(n)) : [];
    for (const [a, b] of bandsH.concat(bandsF)) {
      const x0 = xs(a), x1 = Math.max(xs(b), x0 + 2);
      g += `<rect x="${x0.toFixed(1)}" y="${m.t}" width="${(x1 - x0).toFixed(1)}" height="${ih}" style="fill:var(--band)"/>`;
      if (id === "power" && x1 - x0 > 34) g += `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${m.t + 10}" text-anchor="middle">outage</text>`;
    }
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}" style="stroke:var(--axis)" stroke-width="1"/>`;
    // reference lines
    const refLine = (v, label) => {
      const y = ys(v).toFixed(1);
      g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" style="stroke:var(--ink-2)" stroke-width="1" stroke-dasharray="4 3"/>`;
      g += `<text x="${W - m.r}" y="${(+y - 5).toFixed(1)}" text-anchor="end" style="fill:var(--ink-2)">${label}</text>`;
    };
    if (id === "temp") {
      refLine(s.p.T_tap_C, `tap aim ${fmt(s.p.T_tap_C)}`);
      const a = seriesArrays("liq");
      const dH = pathD(a.th, a.vh, 0, n, xs, ys), dF = a.vf ? pathD(a.tf, a.vf, Math.max(0, n - 1), a.vf.length, xs, ys) : "";
      g += `<path d="${dH}${dF}" fill="none" style="stroke:var(--muted)" stroke-width="1" stroke-dasharray="2 3"/>`;
      const lv = a.vh.length ? a.vh[a.vh.length - 1] : 1528;
      g += `<text x="${m.l + 4}" y="${(ys(lv) + 13).toFixed(1)}" style="fill:var(--ink-2)">liquidus</text>`;
    }
    if (id === "carbon") refLine(s.p.C_aim_pct, `aim ${fmt(s.p.C_aim_pct, 2)}`);
    if (id === "power") {
      // grid limit as a stepped reference where it binds below rated power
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
        g += `<text x="${(+lastLbl[0] + 4).toFixed(1)}" y="${(+lastLbl[1] - 5).toFixed(1)}" style="fill:var(--ink-2)">grid limit ${fmt(lastLbl[2])}</text>`;
      }
      g += `<text x="${W - m.r}" y="${(ys(pMax()) - 5).toFixed(1)}" text-anchor="end">rated ${fmt(pMax())}</text>`;
      g += `<line x1="${m.l}" x2="${W - m.r}" y1="${ys(pMax()).toFixed(1)}" y2="${ys(pMax()).toFixed(1)}" style="stroke:var(--axis)" stroke-width="1"/>`;
    }
    // series
    for (const se of list) {
      const a = seriesArrays(se.key);
      const dH = pathD(a.th, a.vh, 0, n, xs, ys);
      const dF = a.vf ? pathD(a.tf, a.vf, Math.max(0, n - 1), a.vf.length, xs, ys) : "";
      if (dF) g += `<path d="${dF}" fill="none" style="stroke:var(${se.c})" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round" opacity="0.6"/>`;
      if (dH) g += `<path d="${dH}" fill="none" style="stroke:var(${se.c})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (n && isFinite(a.vh[n - 1]) && a.vh[n - 1] !== null && !APP.done) g += `<circle cx="${xs(a.th[n - 1]).toFixed(1)}" cy="${ys(a.vh[n - 1]).toFixed(1)}" r="4" style="fill:var(${se.c});stroke:var(--panel)" stroke-width="2"/>`;
    }
    // now marker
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
    if (t <= nowT + 1e-9 || !a.tf) { const i = nearestIdx(a.th, t); return i < 0 ? { v: null, f: false, i } : { v: a.vh[i], f: false, t: a.th[i] }; }
    const i = nearestIdx(a.tf, t);
    return i < 0 ? { v: null, f: true } : { v: a.vf[i], f: true, t: a.tf[i], ph: APP.fc.log.phase[i] };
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
      const list = chartSeriesList(c);
      if (t === null) {
        if (gx) gx.innerHTML = "";
        ch.tip.hidden = true;
        legend(c, null);
        continue;
      }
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
          th += `<div class="r"><i class="key" style="background:var(${se.c})"></i><b>${r.v === null || r.v === undefined ? "–" : fmt(r.v, se.d)} ${c.unit}</b><span>${se.label}</span></div>`;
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
    const list = chartSeriesList(c);
    const s = APP.sim;
    const n = s.log.t_min.length;
    let h = "";
    if (list.length === 1) {
      const se = list[0];
      if (t === null) {
        const v = n ? seriesArrays(se.key).vh[n - 1] : null;
        h = `<span class="li"><b>${v === null || v === undefined ? "–" : fmt(v, se.d)}</b>&nbsp;${APP.done ? "at end" : "now"}</span>`;
      } else {
        const r = vals[0];
        h = `<span class="li"><b>${r.v === null || r.v === undefined ? "–" : fmt(r.v, se.d)}</b>&nbsp;at ${fmt(t, 1)} min</span>`;
      }
    } else {
      h = list.map((se, i) => {
        let v;
        if (t === null) v = n ? seriesArrays(se.key).vh[n - 1] : null;
        else v = vals[i].v;
        return `<span class="li"><i class="key" style="background:var(${se.c})"></i>${se.label} <b>${v === null || v === undefined ? "–" : fmt(v, se.d)}</b></span>`;
      }).join("");
    }
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
  }
  function renderCharts() {
    for (const c of CHARTS) renderChart(c.id);
    drawCrosshairs();
  }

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
    if (fc && fc.log.phase.length > n) {
      const f = phaseRuns(fc.log.phase, fc.log.t_min, Math.max(0, n), true);
      segs.push(...f);
    }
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
    // events
    const evs = s.events.filter((e) => e.kind !== "flag").map((e) => Object.assign({ f: false }, e));
    if (fc) for (const e of fc.events) if (e.kind !== "flag" && e.t > s.t + 1e-6) evs.push(Object.assign({ f: true }, e));
    for (const e of evs) {
      const x = xs(e.t / 60).toFixed(1);
      const lbl = e.kind === "bucket" ? `B${e.n}` : "Tap";
      g += `<line x1="${x}" x2="${x}" y1="${top - 6}" y2="${top + h}" style="stroke:var(--ink)" stroke-width="1" opacity="${e.f ? 0.45 : 0.9}"/>`;
      g += `<text x="${x}" y="${top - 9}" text-anchor="middle" style="fill:var(--ink-2);font:500 11px var(--f-ui)">${lbl}</text>`;
    }
    if (!APP.done) {
      const xn = xs(s.t / 60).toFixed(1);
      g += `<line x1="${xn}" x2="${xn}" y1="${top - 4}" y2="${top + h + 4}" style="stroke:var(--accent)" stroke-width="2"/>`;
    }
    // axis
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
      ? `Heat ${APP.heatNo}: ${hhmm(APP.startAbs)} → ${hhmm(APP.startAbs + end / 60)} · tap-to-tap ${fmt(end, 1)} min`
      : `Started ${hhmm(APP.startAbs)} · forecast tap at ${fc && fc.res ? fmt(fc.res.tap_time_min, 1) : "–"} min (${fc && fc.res ? hhmm(APP.startAbs + fc.res.tap_time_min / 60) : "–"}) · solid = done, faded = forecast`;
  }

  // ------------------------------------------------------------------ report
  const KPI = [
    { k: "Electricity", get: (r) => r.kWh_t, d: 0, u: "kWh/t", better: -1 },
    { k: "Tap-to-tap", get: (r) => r.tap_to_tap_min, d: 1, u: "min", better: -1 },
    { k: "Metallic yield", get: (r) => r.yield_pct, d: 1, u: "%", better: 1 },
    { k: "Tap temperature", get: (r) => r.T_tap_C, d: 0, u: "°C", better: 0 },
    { k: "Cost", get: (r) => r.cost_total_usd_t, d: 0, u: "$/t", better: -1 },
    { k: "Margin over cost", get: (r) => r.margin_usd_t, d: 0, u: "$/t", better: 1 },
    { k: "CO₂ in CBAM scope", get: (r) => r.co2_t_t.cbam_boundary, d: 3, u: "t/t", better: -1 },
    { k: "Productivity", get: (r) => r.productivity_t_h, d: 0, u: "t/h", better: 1 },
  ];
  const E_IN = [["electrical", "Electricity"], ["chem_carbon", "Carbon → CO, CO₂"], ["chem_iron", "Iron → FeO"], ["chem_Si_Mn_P_Cr", "Si, Mn, P, Cr oxidation"], ["burners", "Burner gas"], ["FeO_reduction", "FeO reduction"], ["hot_charge", "Hot DRI heat"]];
  const E_OUT = [["steel", "Liquid steel"], ["slag", "Slag"], ["offgas", "Off-gas"], ["cooling", "Water cooling"], ["electrical_losses", "Electrical losses"], ["dust", "Dust"], ["heel_change", "Heel change"]];
  const COSTS = [["electricity", "Electricity"], ["electrodes", "Electrodes"], ["carbon", "Carbon"], ["fluxes", "Lime & dolomite"], ["oxygen", "Oxygen"], ["gas", "Natural gas"], ["carbon_price", "CO₂ price"]];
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
      ? `${fmt(r.tap_t, 1)} t tapped at ${fmt(r.T_tap_C)} °C · ${APP.setup.market === "turkey" ? "scrap EAF, Turkey preset" : "DRI EAF, Iran preset"}`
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
    // energy
    const ein = E_IN.map(([k, l]) => [l, r.energy_kWh_t.in[k] || 0]).filter((x) => Math.abs(x[1]) > 0.05);
    const eout = E_OUT.map(([k, l]) => [l, r.energy_kWh_t.out[k] || 0]).filter((x) => Math.abs(x[1]) > 0.05);
    barList($("e-in"), ein, 0);
    barList($("e-out"), eout, 0);
    const si = ein.reduce((a, b) => a + b[1], 0), so = eout.reduce((a, b) => a + b[1], 0);
    $("e-note").textContent = `In ${fmt(si)} = out ${fmt(so)} kWh/t · balance closes to ${Math.abs(r.closure_rel).toExponential(0)} of input${B ? ` · baseline ${fmt(B.r.kWh_t)} kWh/t electricity` : ""}`;
    // chemistry
    const g = EAF.GRADES[s.p.grade];
    let th = `<thead><tr><th>Element</th><th class="r">Tap %</th><th class="r">${esc(g.name)} max</th><th>Status</th></tr></thead><tbody>`;
    for (const el of EAF.RESIDUALS) {
      const v = r.chem_pct[el] || 0, lim = g[el], over = v > lim;
      th += `<tr><td>${el}</td><td class="r">${fmt(v, 3)}</td><td class="r">${fmt(lim, 3)}</td><td><span class="st ${over ? "bad" : "good"}">${over ? ICON.over : ICON.check}${over ? "Over limit" : "Within"}</span></td></tr>`;
    }
    for (const [el, lbl] of [["C", "aim " + fmt(s.p.C_aim_pct, 2)], ["P", "–"], ["S", "–"], ["Mn", "–"]]) {
      th += `<tr><td>${el}</td><td class="r">${fmt(r.chem_pct[el] || 0, 3)}</td><td class="r">${lbl}</td><td><span class="st info">${ICON.info}Info</span></td></tr>`;
    }
    $("chem-table").innerHTML = th + "</tbody>";
    $("chem-note").textContent = `Cu, Sn, Ni and Mo cannot be oxidised out in the EAF; they follow the charge. Slag: ${fmt(r.slag_kg_t)} kg/t, FeO ${fmt(r.slag_FeO_pct, 1)} %, basicity ${fmt(r.slag_B2, 2)}.`;
    // cost
    const crow = COSTS.map(([k, l]) => [l, r.cost_usd_t[k] || 0]).filter((x) => x[1] > 0.005);
    barList($("cost-bars"), crow, 1);
    const conv = crow.reduce((a, b) => a + b[1], 0);
    $("cost-note").textContent = `Conversion ${fmt(conv, 1)} $/t + metallic charge ${fmt(r.cost_usd_t.metallics, 0)} $/t = ${fmt(r.cost_total_usd_t, 0)} $/t · steel price ${fmt(APP.cfg.eco.steel_price)} $/t`;
    const c = r.co2_t_t;
    $("co2").innerHTML = [["Direct (carbon, gas, electrodes)", c.direct], ["Precursors (DRI, HBI, pig iron)", c.precursors], ["CBAM scope total", c.cbam_boundary, "tot"], [`Grid electricity (${fmt(s.env.grid_ef, 2)} t/MWh)`, c.electricity]]
      .map(([l, v, cls]) => `<div class="line ${cls || ""}"><span>${l}</span><span>${fmt(v, 3)}</span></div>`).join("");
  }

  // ------------------------------------------------------------------ grid panel
  function syncGridControls() {
    const rng = $("rng-cap");
    rng.max = String(pMax());
    rng.value = String(APP.grid.cap === null ? pMax() : APP.grid.cap);
    $("out-cap").textContent = APP.grid.cap === null ? "No limit" : `${fmt(APP.grid.cap)} MW`;
    const q = $("cap-quick");
    const opts = [[null, "No limit"], [0.75, "75 %"], [0.5, "50 %"]];
    q.innerHTML = opts.map(([f, l]) => `<button class="btn" type="button" data-f="${f === null ? "" : f}">${l}</button>`).join("");
    $("price-cap").textContent = MARKETS[APP.setup.market].priceNote;
  }
  function setCap(v) {
    APP.grid.cap = v === null || v >= pMax() - 1e-9 ? null : v;
    APP.sim.env.cap_MW = APP.grid.cap === null ? 1.0e9 : APP.grid.cap;
    $("rng-cap").value = String(APP.grid.cap === null ? pMax() : APP.grid.cap);
    $("out-cap").textContent = APP.grid.cap === null ? "No limit" : `${fmt(APP.grid.cap)} MW`;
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
      const what = e.cap <= 0 ? "outage" : `limit ${fmt(e.cap)} MW`;
      return `<li class="${live ? "live" : ""}"><span>${hhmm(e.a)}–${hhmm(e.b)} · ${what}${live ? " · now" : past ? " · over" : ""}</span><button class="btn" type="button" data-id="${e.id}" aria-label="Remove grid event ${hhmm(e.a)} to ${hhmm(e.b)}">Remove</button></li>`;
    }).join("");
    if (ul.dataset.h !== h) { ul.innerHTML = h; ul.dataset.h = h; }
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
  const SP_DEF = [
    { k: "O2", label: "Oxygen lance", unit: "Nm³/min", min: 0, max: 250, step: 5, d: 0 },
    { k: "Cinj", label: "Carbon injection", unit: "kg/min", min: 0, max: 80, step: 2, d: 0 },
    { k: "NG", label: "Burner gas", unit: "Nm³/min", min: 0, max: 60, step: 2, d: 0 },
    { k: "T_tap", label: "Tap temperature aim", unit: "°C", min: 1600, max: 1690, step: 5, d: 0 },
    { k: "C_aim", label: "Tap carbon aim", unit: "%", min: 0.03, max: 0.15, step: 0.01, d: 2 },
  ];
  function renderSetpoints() {
    const host = $("sp-grid");
    if (!host.dataset.built) {
      host.innerHTML = SP_DEF.map((d) => `<div class="field"><div class="field-top"><label for="sp-${d.k}">${d.label}</label><output id="spo-${d.k}" for="sp-${d.k}"></output></div><input type="range" id="sp-${d.k}" min="${d.min}" max="${d.max}" step="${d.step}"></div>`).join("");
      host.dataset.built = "1";
      for (const d of SP_DEF) {
        $("sp-" + d.k).addEventListener("input", (ev) => {
          const v = +ev.target.value;
          APP.sp[d.k] = v;
          $("spo-" + d.k).textContent = `${fmt(v, d.d)} ${d.unit}`;
          applySetpoints();
        });
      }
    }
    for (const d of SP_DEF) {
      $("sp-" + d.k).value = String(APP.sp[d.k]);
      $("spo-" + d.k).textContent = `${fmt(APP.sp[d.k], d.d)} ${d.unit}`;
    }
  }
  function applySetpoints() {
    const pr = APP.cfg.pr, sp = APP.sp;
    pr.O2_Nm3_min = sp.O2; pr.C_inj_kg_min = sp.Cinj; pr.NG_Nm3_min = sp.NG; pr.T_tap_C = sp.T_tap; pr.C_aim_pct = sp.C_aim;
    APP.sim.T_tap = sp.T_tap + 273.15;
    scheduleForecast();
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
    const D = APP.draft, lib = EAF.defaultLibrary(), mkt = MARKETS[D.market];
    const host = $("mix");
    const price = (k) => (k in APP.cfg.eco.price_override ? APP.cfg.eco.price_override[k] : lib[k].price);
    host.innerHTML = `<div class="mixrow mixhead"><span>Material</span><span class="pr">$/t</span><span>Share of charge</span><span></span></div>`
      + mkt.materials.map((k) => `<div class="mixrow"><label class="nm" for="mx-${k}" title="${esc(lib[k].name)}">${esc(SHORT[k] || lib[k].name)}</label><span class="pr">${fmt(price(k))}</span><input type="range" id="mx-${k}" min="0" max="100" step="1" value="${D.mix[k] || 0}"><output id="mxo-${k}" for="mx-${k}"></output></div>`).join("");
    for (const k of mkt.materials) {
      $("mx-" + k).addEventListener("input", (ev) => { D.mix[k] = +ev.target.value; updateMixOutputs(); renderPreview(); updateApplyNote(); });
    }
    $("sel-buckets").value = String(D.buckets);
    $("sel-grade").value = D.grade;
    const sel = $("sel-start");
    const cur = hhmm(APP.startAbs);
    let o = `<option value="">Keep ${cur}</option>`;
    for (let h = 0; h < 24; h++) o += `<option value="${h}">${String(h).padStart(2, "0")}:00</option>`;
    sel.innerHTML = o;
    sel.value = D.startH === null ? "" : String(D.startH);
    const dri = [["rng-dri-t", "dri_T", (v) => `${fmt(v)} °C${v > 300 ? " (hot charged)" : ""}`], ["rng-dri-met", "dri_met", (v) => `${fmt(v, 1)} %`], ["rng-dri-c", "dri_C", (v) => `${fmt(v, 1)} %`], ["rng-dri-g", "dri_g", (v) => `${fmt(v, 2)} %`]];
    for (const [id, key, f] of dri) {
      const el = $(id);
      el.value = String(D[key]);
      $(id.replace("rng", "out")).textContent = f(D[key]);
      el.oninput = () => { D[key] = +el.value; $(id.replace("rng", "out")).textContent = f(D[key]); renderPreview(); updateApplyNote(); };
    }
    updateMixOutputs();
    renderPreview();
    updateApplyNote();
  }
  function updateMixOutputs() {
    const D = APP.draft, mkt = MARKETS[D.market];
    const tot = mkt.materials.reduce((a, k) => a + (D.mix[k] || 0), 0);
    for (const k of mkt.materials) $("mxo-" + k).textContent = tot > 0 ? fmt((100 * (D.mix[k] || 0)) / tot) + " %" : "–";
    $("dri-box").style.opacity = (D.mix.dri || 0) > 0 ? "1" : "0.55";
  }
  function renderPreview() {
    const D = APP.draft;
    const cfg = buildConfig(D, APP.sp);
    const el = $("preview");
    let plan;
    try { plan = EAF.makePlan(cfg.fur, cfg.pr, cfg.lib); } catch (e) { el.textContent = "Add at least one metallic material."; return; }
    let met = 0, cost = 0;
    for (const [k, kg] of Object.entries(plan.charge)) { met += kg; const pr = k in cfg.eco.price_override ? cfg.eco.price_override[k] : cfg.lib[k].price; cost += (kg / 1000) * pr; }
    const tap = cfg.fur.tap_t;
    const g = EAF.GRADES[D.grade];
    const parts = EAF.RESIDUALS.map((e) => {
      const v = plan.heel_pct[e] / (e === "Cr" ? 0.6 : 1);
      const over = v > g[e];
      return `${e} <b class="${over ? "bad" : ""}">${fmt(v, 3)}</b>${over ? " ▲" : ""}`;
    });
    el.innerHTML = `<span>Charge <b>${fmt(met / 1000, 1)} t</b> of metallics for ${fmt(tap)} t tapped (planned yield ${fmt((100 * tap * 1000) / met, 1)} %) · <b>$${fmt(cost / tap)}</b> per t steel</span>`
      + `<span>Nominal residuals, % (vs ${esc(g.name.toLowerCase())} limits): ${parts.join(" · ")}</span>`
      + `<span class="muted">Nominal = the buyer's average analysis; the Monte Carlo shows the spread.</span>`;
  }

  // ------------------------------------------------------------------ Monte Carlo worker
  function mcKey() { return JSON.stringify([APP.draft, APP.sp, $("mc-n").value]); }
  let WORKER_URL = null;
  function workerUrl() {
    if (WORKER_URL) return WORKER_URL;
    const src = $("eaf-model").textContent + "\n;(" + function () {
      self.onmessage = function (e) {
        const d = e.data, E = self.EAF;
        const fur = E.Furnace(d.fur), pr = E.Practice(d.pr), env = E.Environment(d.env), eco = E.Economics(d.eco);
        const base = d.lib, rng = E.makeRng(d.seed);
        const plan = E.makePlan(fur, pr, base);
        const rows = [];
        for (let i = 0; i < d.n; i++) {
          const lib = {};
          for (const k of Object.keys(base)) lib[k] = E.sampleMaterial(base[k], rng);
          const r = new E.HeatSim(fur, pr, env, eco, { lib, plan, log_dt: 1e9 }).run();
          rows.push({ kWh: r.kWh_t, y: r.yield_pct, t2t: r.tap_to_tap_min, cost: r.cost_total_usd_t, chem: r.chem_pct, off: r.off_spec });
          if ((i + 1) % 10 === 0 || i + 1 === d.n) self.postMessage({ type: "progress", done: i + 1 });
        }
        self.postMessage({ type: "done", rows });
      };
    }.toString() + ")();";
    WORKER_URL = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    return WORKER_URL;
  }
  function mcJob() {
    const cfg = buildConfig(APP.draft, APP.sp);
    const env = { clock_start_h: mod24(APP.startAbs), cap_MW: APP.grid.cap === null ? 1.0e9 : APP.grid.cap, windows: [], price: cfg.env.price.slice(), grid_ef: cfg.env.grid_ef };
    return { fur: cfg.fur, pr: cfg.pr, env, eco: cfg.eco, lib: cfg.lib, n: +$("mc-n").value, seed: 17 };
  }
  function runMC() {
    if (APP.mc.running) return;
    const job = mcJob();
    const key = mcKey();
    APP.mc.running = true;
    $("btn-mc").disabled = true;
    $("mc-bar").style.width = "0%";
    $("mc-stat").textContent = `Running ${job.n} heats…`;
    const finish = (rows) => {
      APP.mc.running = false;
      $("btn-mc").disabled = false;
      APP.mc.rows = rows; APP.mc.key = key; APP.mc.grade = APP.draft.grade;
      $("mc-bar").style.width = "100%";
      renderMC();
      updateApplyNote();
    };
    let w = null;
    try { w = new Worker(workerUrl()); } catch (e) { w = null; }
    if (w) {
      APP.mc.worker = w;
      w.onmessage = (ev) => {
        const d = ev.data;
        if (d.type === "progress") $("mc-bar").style.width = ((100 * d.done) / job.n).toFixed(0) + "%";
        else if (d.type === "done") { w.terminate(); APP.mc.worker = null; finish(d.rows); }
      };
      w.onerror = () => { w.terminate(); APP.mc.worker = null; runMCInline(job, finish); };
      w.postMessage(job);
    } else runMCInline(job, finish);
  }
  function runMCInline(job, finish) {
    const E = EAF;
    const fur = E.Furnace(job.fur), pr = E.Practice(job.pr), env = E.Environment(job.env), eco = E.Economics(job.eco);
    const base = job.lib, rng = E.makeRng(job.seed), plan = E.makePlan(fur, pr, base);
    const rows = [];
    let i = 0;
    const chunk = () => {
      const t0 = performance.now();
      while (i < job.n && performance.now() - t0 < 30) {
        const lib = {};
        for (const k of Object.keys(base)) lib[k] = E.sampleMaterial(base[k], rng);
        const r = new E.HeatSim(fur, pr, env, eco, { lib, plan, log_dt: 1e9 }).run();
        rows.push({ kWh: r.kWh_t, y: r.yield_pct, t2t: r.tap_to_tap_min, cost: r.cost_total_usd_t, chem: r.chem_pct, off: r.off_spec });
        i++;
      }
      $("mc-bar").style.width = ((100 * i) / job.n).toFixed(0) + "%";
      if (i < job.n) setTimeout(chunk, 0); else finish(rows);
    };
    chunk();
  }
  function renderMC() {
    const rows = APP.mc.rows;
    if (!rows) return;
    const el = $("mc-el").value;
    const g = EAF.GRADES[APP.mc.grade || APP.draft.grade];
    const lim = g[el];
    const xs0 = rows.map((r) => r.chem[el] || 0);
    const pOver = xs0.filter((v) => v > lim).length / rows.length;
    const P = (q, arr) => EAF.percentile(arr, q);
    // histogram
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
    const yt = niceTicks(0, cmax, 3);
    for (const c of yt) { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y_(c).toFixed(1)}" y2="${Y_(c).toFixed(1)}" style="stroke:var(${c === 0 ? "--axis" : "--grid"})"/><text x="${m.l - 6}" y="${Y_(c).toFixed(1)}" text-anchor="end" dominant-baseline="middle">${c}</text>`; }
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
    s += `<text x="${(xl + (xl > W * 0.7 ? -4 : 4)).toFixed(1)}" y="${m.t - 4}" text-anchor="${xl > W * 0.7 ? "end" : "start"}" style="fill:var(--ink-2)">${esc(g.name.toLowerCase())} limit ${fmt(lim, 3)} %</text>`;
    const xt = niceTicks(lo, hi, 4);
    const xstep = xt.length > 1 ? xt[1] - xt[0] : 0.01;
    for (const v of xt) if (X_(v) < W - m.r - 44) s += `<text x="${X_(v).toFixed(1)}" y="${H - 6}" text-anchor="middle">${tickFmt(v, xstep)}</text>`;
    s += `<text x="${W - m.r}" y="${H - 6}" text-anchor="end">${el} %</text>`;
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of tap ${el} across ${rows.length} simulated heats with the grade limit">${s}</svg>`;
    const kwh = rows.map((r) => r.kWh), yl = rows.map((r) => r.y), anyOff = rows.filter((r) => r.off.length).length / rows.length;
    $("mc-stat").innerHTML = `P(${el} &gt; limit) <b>${fmt(pOver * 100)} %</b> · median ${fmt(P(0.5, xs0), 3)} % · 95th pct ${fmt(P(0.95, xs0), 3)} % · any residual off-spec <b>${fmt(anyOff * 100)} %</b><br>Electricity p5–p95 ${fmt(P(0.05, kwh))}–${fmt(P(0.95, kwh))} kWh/t · yield ${fmt(P(0.05, yl), 1)}–${fmt(P(0.95, yl), 1)} %`;
    let t = `<thead><tr><th>Element</th><th class="r">Limit</th><th class="r">Median</th><th class="r">95th pct</th><th class="r">P(over)</th><th>Status</th></tr></thead><tbody>`;
    for (const e of EAF.RESIDUALS) {
      const v = rows.map((r) => r.chem[e] || 0);
      const po = v.filter((x) => x > g[e]).length / rows.length;
      const cls = po > 0.05 ? "bad" : "good";
      t += `<tr><td>${e}</td><td class="r">${fmt(g[e], 3)}</td><td class="r">${fmt(P(0.5, v), 3)}</td><td class="r">${fmt(P(0.95, v), 3)}</td><td class="r">${fmt(po * 100)} %</td><td><span class="st ${cls}">${po > 0.05 ? ICON.over : ICON.check}${po > 0.05 ? "Risky" : "OK"}</span></td></tr>`;
    }
    $("mc-table").innerHTML = t + "</tbody>";
  }

  // ------------------------------------------------------------------ calibration & log
  function renderCalib() {
    let rows = [];
    try { rows = JSON.parse($("validation-data").textContent); } catch (e) { rows = []; }
    let h = `<thead><tr><th>Check</th><th class="r">Model</th><th>Published</th><th>Status</th><th>Source</th></tr></thead><tbody>`;
    for (const r of rows) {
      const st = r.status === "within" ? `<span class="st good">${ICON.check}Within</span>` : r.status === "info" ? `<span class="st info">${ICON.info}Reference</span>` : `<span class="st bad">${ICON.over}${esc(r.status)}</span>`;
      const nice = (t) => String(t).replace(/degC/g, "°C").replace(/Koehle/g, "Köhle").replace(/Nm3/g, "Nm³");
      const dec = Math.abs(r.model) < 10 ? 2 : Math.abs(r.model) < 100 ? 1 : 0;
      h += `<tr><td>${esc(nice(r.name))}</td><td class="r">${fmt(r.model, dec)} ${esc(nice(r.unit))}</td><td>${esc(nice(r.published))}</td><td>${st}</td><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(nice(r.source))}</a></td></tr>`;
    }
    $("calib-table").innerHTML = h + "</tbody>";
  }
  function renderLog() {
    const d = $("log-details");
    if (!d.open) return;
    const s = APP.sim, L = s.log, n = L.t_min.length;
    let h = `<thead><tr><th class="r">min</th><th>Phase</th><th class="r">Arc MW</th><th class="r">Limit MW</th><th class="r">Bath °C</th><th class="r">Scrap °C</th><th class="r">Scrap t</th><th class="r">DRI left t</th><th class="r">Steel t</th><th class="r">Slag t</th><th class="r">C %</th><th class="r">FeO %</th><th class="r">Foam</th><th class="r">O₂ Nm³/min</th><th class="r">C inj kg/min</th><th class="r">Gas Nm³/min</th><th class="r">DRI kg/min</th><th class="r">kWh/t</th></tr></thead><tbody>`;
    for (let i = 5; i < n; i += 6) {
      const cap = L.cap_MW[i];
      h += `<tr><td class="r">${fmt(L.t_min[i], 1)}</td><td>${PHASE_NAME[L.phase[i]] || L.phase[i]}</td><td class="r">${fmt(L.P_MW[i])}</td><td class="r">${cap >= pMax() ? "–" : fmt(cap)}</td><td class="r">${fmt(L.T_C[i])}</td><td class="r">${L.Ts_C[i] === null ? "–" : fmt(L.Ts_C[i])}</td><td class="r">${fmt(L.solid_t[i], 1)}</td><td class="r">${fmt(APP.extra.dri[i] || 0, 1)}</td><td class="r">${fmt(L.metal_t[i], 1)}</td><td class="r">${fmt(L.slag_t[i], 1)}</td><td class="r">${fmt(L.C_pct[i], 3)}</td><td class="r">${fmt(L.FeO_pct[i], 1)}</td><td class="r">${fmt(L.foam[i], 2)}</td><td class="r">${fmt(L.O2[i])}</td><td class="r">${fmt(L.Cinj[i])}</td><td class="r">${fmt(L.NG[i])}</td><td class="r">${fmt(L.DRI_kg_min[i])}</td><td class="r">${fmt(L.kWh_t[i])}</td></tr>`;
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
  function switchMarket(m) {
    APP.market = m;
    APP.setup = presetSetup(m);
    APP.draft = JSON.parse(JSON.stringify(APP.setup));
    APP.sp = presetSetpoints(m);
    APP.grid = { cap: null, events: [], seq: APP.grid.seq };
    APP.startAbs = Math.floor(nowAbs() / 24) * 24 + 8;
    APP.heatNo += 1;
    APP.mc.rows = null; APP.mc.key = null;
    $("mc-hist").innerHTML = ""; $("mc-table").innerHTML = "";
    $("mc-stat").textContent = "Runs the charge in the panel in a background worker (about 5 s for 200 heats).";
    $("mc-bar").style.width = "0%";
    newHeat();
    renderSetup();
    setPlaying(!RM);
  }
  function wire() {
    $("btn-play").addEventListener("click", () => { if (APP.done) nextHeat(); else setPlaying(!APP.playing); });
    $("sel-speed").addEventListener("change", (e) => { APP.speed = +e.target.value; });
    $("btn-skip").addEventListener("click", () => { skipToTap(); });
    $("btn-restart").addEventListener("click", () => { newHeat(); setPlaying(!RM); });
    $("btn-next").addEventListener("click", nextHeat);
    $("btn-labels").addEventListener("click", (e) => { APP.labels = !APP.labels; e.currentTarget.setAttribute("aria-pressed", APP.labels ? "true" : "false"); });
    for (const r of document.querySelectorAll('input[name="market"]')) r.addEventListener("change", (e) => { if (e.target.checked) switchMarket(e.target.value); });
    $("rng-cap").addEventListener("input", (e) => setCap(+e.target.value));
    $("cap-quick").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      setCap(b.dataset.f === "" ? null : Math.round((+b.dataset.f * pMax()) / 5) * 5);
    });
    $("btn-event").addEventListener("click", addEvent);
    $("events").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) removeEvent(+b.dataset.id); });
    $("sp-reset").addEventListener("click", () => { APP.sp = presetSetpoints(APP.setup.market); renderSetpoints(); applySetpoints(); renderPreview(); });
    $("btn-pin").addEventListener("click", () => {
      const r = APP.done ? APP.final : APP.fc && APP.fc.res;
      if (r) { APP.baseline = { r: JSON.parse(JSON.stringify(r)), label: `Heat ${APP.heatNo}` }; APP.dirty.report = true; }
    });
    $("btn-unpin").addEventListener("click", () => { APP.baseline = null; APP.dirty.report = true; });
    $("sel-buckets").addEventListener("change", (e) => { APP.draft.buckets = +e.target.value; renderPreview(); updateApplyNote(); });
    $("sel-grade").addEventListener("change", (e) => { APP.draft.grade = e.target.value; renderPreview(); updateApplyNote(); });
    $("sel-start").addEventListener("change", (e) => { APP.draft.startH = e.target.value === "" ? null : +e.target.value; updateApplyNote(); });
    $("setup-reset").addEventListener("click", () => { APP.draft = presetSetup(APP.setup.market); renderSetup(); });
    $("btn-apply").addEventListener("click", () => {
      if (APP.draft.startH !== null) APP.startAbs = Math.floor(APP.startAbs / 24) * 24 + APP.draft.startH;
      APP.draft.startH = null;
      APP.setup = JSON.parse(JSON.stringify(APP.draft));
      APP.heatNo += 1;
      newHeat();
      renderSetup();
      setPlaying(true);
      $("stage").scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "start" });
    });
    $("btn-mc").addEventListener("click", runMC);
    $("mc-el").addEventListener("change", renderMC);
    $("mc-n").addEventListener("change", updateApplyNote);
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
    const nLog0 = s.log.t_min.length;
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
    if (APP.dirty.price || (grew && ts - (APP.last.price || 0) > 1000)) { renderPrice(); APP.dirty.price = false; APP.last.price = ts; }
    if ($("log-details").open && (APP.dirty.log || ts - APP.last.log > 2000)) { renderLog(); APP.last.log = ts; APP.dirty.log = false; }
    void nLog0;
    requestAnimationFrame(frame);
  }

  function init() {
    R.cv = $("cv");
    R.ctx = R.cv.getContext("2d");
    APP.setup = presetSetup("turkey");
    APP.draft = JSON.parse(JSON.stringify(APP.setup));
    APP.sp = presetSetpoints("turkey");
    buildCharts();
    wire();
    resizeCanvas();
    newHeat();
    // open on a working heat: first bucket melting, arcs on, burners and lance running
    const s = APP.sim;
    let g = 0;
    while (s.t < 9.5 * 60 && g++ < 5000) advance(1);
    computeVisual(s.state(), 10); // settle electrode positions for the first frame
    renderSetup();
    renderCalib();
    setPlaying(!RM);
    markAllDirty();
    requestAnimationFrame(frame);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { APP.dirty.charts = APP.dirty.strip = true; });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
