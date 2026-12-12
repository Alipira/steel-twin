// node twin/cif_parity_test.cjs -> compares the JS induction model with the Python reference
const CIF = require("./cif_model.js");
const data = require("./induction/parity_cases.json");

function build(c) {
  const [f, p, e, eco] = CIF.preset(c.preset);
  Object.assign(f, c.furnace || {});
  Object.assign(p, c.practice || {});
  for (const [k, v] of Object.entries(c.env || {})) e[k] = v;
  let lining = null;
  if (c.lining && c.lining.new) lining = CIF.liningNew(f);
  else if (c.lining) lining = CIF.liningWorn(f, c.lining.omega);
  return [f, p, e, eco, lining];
}
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b), 1e-9);
let worst = 0, fails = 0;
for (const { case: c, expected: E } of data) {
  const [f, p, e, eco, lining] = build(c);
  let caseWorst = 0, where = "", ok = true;
  const check = (name, a, b) => {
    if (b === null || b === undefined) { if (a !== null && a !== undefined) { caseWorst = Infinity; where = name + " null"; } return; }
    const d = Math.abs(b) < 1e-9 ? Math.abs(a - b) : rel(a, b);
    if (!(d <= caseWorst)) { caseWorst = d; where = name; }
  };
  const compare = (r, sim, x, tag) => {
    for (const k of Object.keys(x)) if (typeof x[k] === "number") check(tag + k, r[k], x[k]);
    for (const [k, v] of Object.entries(x.chem)) check(tag + "chem." + k, r.chem_pct[k], v);
    for (const [k, v] of Object.entries(x.energy_in)) check(tag + "in." + k, r.energy_kWh_t.in[k], v);
    for (const [k, v] of Object.entries(x.energy_out)) check(tag + "out." + k, r.energy_kWh_t.out[k], v);
    for (const [k, v] of Object.entries(x.lining)) check(tag + "lining." + k, r.lining[k], v);
    if (JSON.stringify(r.flags) !== JSON.stringify(x.flags) || JSON.stringify(r.off_spec) !== JSON.stringify(x.off_spec)) { ok = false; where += " flags/off_spec differ"; }
    if (sim && x.series) {
      for (const [k, arr] of Object.entries(x.series)) {
        if (sim.log[k].length !== arr.length) { caseWorst = Infinity; where = "series length " + k; return; }
        arr.forEach((v, i) => check(`${tag}series.${k}[${i}]`, sim.log[k][i], v));
      }
      if (JSON.stringify(sim.log.phase) !== JSON.stringify(x.phase)) { ok = false; where += " phases differ"; }
    }
  };
  if (c.campaign) {
    const rows = CIF.campaign(f, p, e, eco, c.campaign.n, { lining, gap_min: c.campaign.gap_min });
    rows.forEach((r, i) => compare(r, null, E.rows[i], `heat${i + 1}.`));
  } else {
    const sim = new CIF.HeatSim(f, p, e, eco, { lining });
    const r = sim.run();
    compare(r, sim, E, "");
  }
  ok = ok && caseWorst < 1e-6;
  if (!ok) fails++;
  worst = Math.max(worst, caseWorst);
  console.log(`${ok ? "PASS" : "FAIL"} ${c.name.padEnd(24)} max rel diff ${caseWorst.toExponential(2)} (${where})`);
}
console.log(`\n${data.length - fails}/${data.length} cases pass; worst relative difference ${worst.toExponential(2)}`);
process.exit(fails ? 1 : 0);
