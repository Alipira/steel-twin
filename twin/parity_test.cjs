// node twin/parity_test.cjs  -> compares the JS model against the Python reference outputs
const EAF = require("./eaf_model.js");
const data = require("./parity_cases.json");

function build(c) {
  const [fur, pr, env, eco] = EAF.preset(c.market);
  Object.assign(fur, c.furnace || {});
  Object.assign(pr, c.practice || {});
  for (const [k, v] of Object.entries(c.env || {})) env[k] = v;
  const lib = EAF.defaultLibrary();
  if (c.dri) lib.dri = EAF.withDriParams(lib.dri, c.dri);
  return [fur, pr, env, eco, lib];
}
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b), 1e-9);
let worst = 0, fails = 0;
for (const { case: c, expected: e } of data) {
  const [fur, pr, env, eco, lib] = build(c);
  const sim = new EAF.HeatSim(fur, pr, env, eco, { lib });
  const r = sim.run();
  let caseWorst = 0, where = "";
  const check = (name, a, b) => {
    if (b === null || b === undefined) return;
    const d = Math.abs(b) < 1e-9 ? Math.abs(a - b) : rel(a, b);
    if (d > caseWorst) { caseWorst = d; where = name; }
  };
  for (const k of Object.keys(e)) if (typeof e[k] === "number") check(k, r[k], e[k]);
  for (const [k, v] of Object.entries(e.chem)) check("chem." + k, r.chem_pct[k], v);
  for (const [k, v] of Object.entries(e.energy_in)) check("energy." + k, r.energy_kWh_t.in[k], v);
  for (const [k, arr] of Object.entries(e.series)) {
    if (sim.log[k].length !== arr.length) { caseWorst = Infinity; where = "series length " + k; break; }
    arr.forEach((v, i) => check(`series.${k}[${i}]`, sim.log[k][i], v));
  }
  const phaseOk = JSON.stringify(sim.log.phase) === JSON.stringify(e.phase);
  const flagsOk = JSON.stringify(r.flags) === JSON.stringify(e.flags);
  const ok = caseWorst < 1e-6 && phaseOk && flagsOk;
  if (!ok) fails++;
  worst = Math.max(worst, caseWorst);
  console.log(`${ok ? "PASS" : "FAIL"} ${c.name.padEnd(28)} max rel diff ${caseWorst.toExponential(2)} (${where}) phases ${phaseOk ? "match" : "DIFFER"} flags ${flagsOk ? "match" : "DIFFER"}`);
}
console.log(`\n${data.length - fails}/${data.length} cases pass; worst relative difference ${worst.toExponential(2)}`);
process.exit(fails ? 1 : 0);
