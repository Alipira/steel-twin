# Melt-shop heat simulators and digital twins: electric arc furnace and coreless induction furnace

First-principles simulators of one furnace heat, built on public data only, each with a browser
digital twin that runs the same model live. They are the ground truth for the later phases
(surrogate model, charge optimiser, power-constrained scheduler).

* `eaf_sim/` + `twin/index.html` — electric arc furnace (Turkey scrap EAF, Iran DRI EAF).
* `cif_sim/` + `twin/induction/index.html` — coreless induction furnace (30 t steel mini-mill,
  8 t grey-iron foundry). Same thermochemistry and energy bookkeeping; see the section at the end.

## Install as a dependency

The simulators are a plain Python package (standard library only), published from this repo by tag:

```bash
uv add "steel-twin @ git+https://github.com/Alipira/steel-twin@v0.1.0"
# or: pip install "steel-twin @ git+https://github.com/Alipira/steel-twin@v0.1.0"
```

This installs `eaf_sim` and `cif_sim`. The scripts, tests and twin pages stay in the repo only.
The S&OP project (`Steel_Manufacturing_S-OP`) consumes it from `steel_sop.datagen.melt_shop`.

## Electric arc furnace

Two presets cover the two markets in the project plan:

| Preset | Furnace | Charge | Binding constraint the twin exposes |
|---|---|---|---|
| Turkey, scrap EAF | 150 t tap, 25 t heel, 120 MW | HMS / shredded / P&S / busheling / pig iron, 2 buckets | hourly electricity price, residual Cu/Sn vs grade |
| Iran, DRI EAF | 180 t tap, 40 t heel, 140 MW | 85 % gas-based DRI fed continuously + 15 % domestic scrap | grid power quota and outages |

Reference results (default presets):

| | Turkey | Iran | Iran, 90 MW grid quota |
|---|---|---|---|
| Electricity, kWh/t | 433 | 558 | 571 |
| Tap-to-tap, min | 47.7 | 53.8 | 77.5 |
| Power-on, min | 34.6 | 43.2 | 66.9 |
| CO₂ in CBAM scope (direct + precursors), t/t | 0.211 | 0.706 | – |

With the Turkey scrap mix, wire rod (Cu ≤ 0.20 %) fails on copper in about half of 200 Monte Carlo
heats: for that grade the charge, not energy, is the binding constraint.

### Layout

```
eaf_sim/            Python reference implementation (EAF)
  thermo.py         NIST-JANAF Shomate enthalpies, formation enthalpies, liquidus
  materials.py      scrap grades, pig iron, DRI/HBI, fluxes, carbons; grade residual limits; sampling
  config.py         Furnace / Practice / Environment (grid cap, outage windows, hourly price) / Economics, presets
  plan.py           charge plan: buckets, DRI, lime and dolomite from a basicity and MgO target
  model.py          HeatSim: two-zone (solid pile, liquid bath + slag) energy and mass balance, 5 s steps
  montecarlo.py     charge-uncertainty Monte Carlo (planner sees nominal materials, heats melt random draws)
  dataset.py        synthetic heats for training the phase 2 surrogate
scripts/
  validate.py       calibration against published anchors -> docs/validation.md, twin/validation.json
  export_parity.py  reference outputs for the JS port -> twin/parity_cases.json
  build_twin.py     assembles the single-file twin page
  phase2_value.py   prices the melt-shop pain points for the phase 2 analysis -> docs/phase2_value.json
tests/test_sim.py   23 tests: JANAF anchors, energy and Hess closure, Fe/C/Cu mass closure, DRI, quota, outage, MC
twin/
  eaf_model.js      JavaScript port of eaf_sim (browser and Node)
  parity_test.cjs   JS vs Python on 8 cases (worst relative difference 1.9e-13)
  src/              twin page sources: style.css, body.html, app.js
  index.html        the built twin (published as an artifact)
  preview.html      the same page with a full HTML skeleton, for opening locally
data/sample_heats.csv   40 synthetic heats (regenerate larger sets with dataset.py)
docs/validation.md      calibration table
cif_sim/            coreless induction furnace model (see the induction section)
```

### Quick start

```bash
python3 -m pytest -q tests                                   # 48 passed (EAF + induction)
python3 scripts/validate.py                                  # calibration table
python3 -m eaf_sim.dataset --n 2000 --seed 7 --out data/synthetic_heats.csv
python3 scripts/export_parity.py && node twin/parity_test.cjs
python3 scripts/build_twin.py                                # rebuild twin/index.html after editing twin/src
python3 scripts/phase2_value.py                              # phase 2 value-at-stake runs (about 1 min)
```

Only the Python standard library is needed to run the simulator; `pytest` for the tests and Node 18+
for the parity check.

```python
from eaf_sim import preset, simulate

fur, pr, env, eco = preset("iran")
env.cap_MW = 90.0                          # grid quota
env.windows = [(8.4, 8.75, 0.0)]           # outage 08:24-08:45 (hours of day, allowed MW)
res, sim = simulate(fur, pr, env, eco)
print(res["kWh_t"], res["tap_to_tap_min"], res["chem_pct"]["Cu"], res["co2_t_t"])
print(sim.log["T_C"][:10])                 # 10 s trend log: power, temperatures, C, FeO, foam, flows...
```

### What the model does

- Absolute enthalpies (formation + sensible) per species, so the heat of every reaction falls out of
  the bookkeeping. Energy closes to about 1e-13 of input; a Hess check at 298 K splits the chemical
  energy into carbon, iron, Si/Mn/P/Cr oxidation, burner gas and FeO reduction.
- Solid pile and liquid bath are separate zones. Arc heat splits between them by shielding; arc
  efficiency rises with foamy slag; bath-to-scrap transfer and direct arc melting erode the pile.
- Oxygen, carbon injection (controlled on slag FeO), burners, electrode consumption, CO
  post-combustion, air ingress and off-gas at 1300 °C are all booked.
- DRI is fed through the roof at 30 kg/min per MW, throttled by bath temperature; its FeO is
  reduced in situ by its own carbon; gangue and metallisation drive slag and energy.
- Mn, Cr, P (Healy) and S partition to the slag; Cu, Sn, Ni and Mo stay in the steel.
- The environment gives a grid cap, outage windows and an hourly price. CO₂ is reported as direct,
  precursors (CBAM scope for iron and steel) and grid electricity (Scope 2) separately.

### Calibration

All 18 checks fall inside the published ranges (see `docs/validation.md`): liquid iron enthalpy, slag
heat, scrap and DRI heat energy, typical EAF electricity, tap-to-tap (including 80 t, 90 t/60 MVA and
300 t/300 MVA furnaces from Wikipedia), electrical and cooling losses, tapping-temperature and burner
sensitivities, DRI penalty, hot-DRI saving, gangue penalty, DRI feed rate. Two reference rows are
shown without a range: Köhle's generic regression (it has no furnace factor) and Wikipedia's 300 kWh/t
"theoretical" melting figure, which is below the NIST-JANAF value of 361 kWh/t. No plant data has
been fitted — that is phase 2.

### The twin

`twin/index.html` is one self-contained page: animated furnace cross-section (roof swing, bucket
charge, bore-in, foamy slag, oxygen and carbon injection, DRI feeding, EBT tapping), live values and
alarms, trends with a forecast to tap that re-runs after every change, grid limits and outages,
operator setpoints, heat report with energy balance, chemistry vs grade, cost and CO₂, a pinned
baseline for what-if comparison, and a Monte Carlo of the charge in a background worker.

Prices, material analyses and the grid emission factors are illustrative values from public sources.

## Coreless induction furnace (`cif_sim/`)

A heat model of a medium-frequency coreless induction furnace. It reuses the EAF model's
thermochemistry and two-zone bookkeeping (charge in the crucible, liquid bath + slag, absolute
enthalpies, exact energy closure) and replaces the arc-furnace physics:

| | Steel mini-mill | Iron foundry |
|---|---|---|
| Furnace | 30 t crucible, 18 MW, 250 Hz, spinel lining | 8 t crucible, 5 MW, 250 Hz, silica lining |
| Charge | shredded, HMS 1, plate & structural, turnings; bulk 1.30 t/m³ | busheling, grey returns, foundry pig; 2.02 t/m³ |
| Product | rebar billet (C 0.22 / Si 0.20 / Mn 0.80 trimmed) | grey iron EN-GJL-250 type (C 3.30 / Si 2.00 / Mn 0.60) |
| Electricity | 544 kWh/t | 503 kWh/t |
| Tap-to-tap (melt) | 91 min (67) | 70 min (45, incl. 5 min hold) |
| Metal yield | 97.3 % | 97.8 % |
| Lining | 1.25 mm/heat at the slag line, ~72 heats, 3.5 kg/t | 0.30 mm/heat, ~200 heats, 0.95 kg/t |
| Coil loss / heat into the metal | 21 % / 72 % of the electricity | 21 % / 73 % |

What the model does:

- **Power chain.** Grid → converter and transformer (97 %) → coil → charge. The load's coupling
  x = R_load/R_coil sets the coil efficiency x/(1+x) and, at the converter's current limit, the power
  it can deliver. Coupling grows with the share of the coil height filled by liquid or by charge
  (weighted by bulk density, higher while the scrap is still magnetic below 770 °C) and with lining
  wear. A loose charge therefore melts slower and costs more (2.0 → 1.3 t/m³: +24 kWh/t).
- **Charging.** First basket by crane, then top-up portions (10 % of the crucible volume) from a
  vibrating feeder whenever they fit; the pile rests on the pool, melts from below and by induction.
- **No refining.** No oxygen, no basic slag. Air at the open bath oxidises a little Si, C, Mn and Fe;
  slag FeO from rust is reduced by the bath down to what its C, Si and Mn can hold. P and S pass to the
  metal. After the sample, FeMn, FeSi and carburizer (with recoveries and heats of solution) trim C, Si
  and Mn to aim; anything above aim cannot be removed.
- **Losses.** Converter, coil (cooling water), conduction through the lining (one thermal node that
  stores heat between heats — a cold start costs about 7 %), radiation from the bath with the lid open
  or closed, fume.
- **Lining.** Erosion rate grows with exp((T − T_ref)/72 K) and with stirring power; eroded refractory
  joins the slag; the slag line sets the campaign. `campaign()` runs heats back to back with the lining
  and a liquid heel carried over, relining at the limit.
- **Frequency trace.** An illustrative resonance model (inductance vs load) reproduces the plant
  signature: low while the cold charge is magnetic, a step at the Curie point, rising as the crucible
  fills and the lining thins.

```
cif_sim/
  materials.py      IF-grade scrap, returns, pig irons, DRI, carburizer, FeSi, FeMn; bulk densities;
                    grades with aims (trimmable) and limits (not); steel-to-cast-iron liquidus (Heine)
  config.py         IFurnace, IPractice, IEconomics, presets "steel" and "iron"
  model.py          HeatSim, make_plan, LiningState, campaign(), cool_lining()
  montecarlo.py     charge-uncertainty Monte Carlo (P, S and residuals vs grade limits)
scripts/
  calibrate_cif.py  sets the lining wear rate and hot-lining temperature (the (cal) parameters)
  validate_cif.py   26 checks against published figures -> docs/validation_cif.md, twin/induction/validation.json
  export_parity_cif.py  Python reference outputs for the JS port -> twin/induction/parity_cases.json
  build_induction.py    assembles twin/induction/index.html
tests/test_cif.py   25 tests: energy, Hess and Fe/C/Cu/Si/S mass closure, calibrated ranges, trims,
                    no-refining behaviour, physics directions, campaign and reline, Monte Carlo
twin/cif_model.js   JavaScript port (needs twin/eaf_model.js); twin/cif_parity_test.cjs: 9/9 cases
                    match the Python reference to 2e-12
```

```bash
python3 -m pytest -q tests                    # 48 passed (EAF + induction)
python3 scripts/validate_cif.py               # calibration table
python3 scripts/export_parity_cif.py && node twin/cif_parity_test.cjs
python3 scripts/build_induction.py            # rebuild the induction twin page
```

```python
from cif_sim import preset, HeatSim, LiningState
from cif_sim.model import campaign

f, p, env, eco = preset("iron")
p.grade = "ductile"                          # grey returns: S, Cr and Mn go off-spec
res = HeatSim(f, p, env, eco).run()
print(res["kWh_t"], res["off_spec"], res["lining"]["wear_sl_mm"])
rows = campaign(f, p, env, eco, 10, lining=LiningState.new(f))   # new, cold lining
print([round(r["kWh_t"]) for r in rows])     # first heats pay for heating the lining
```

Calibration (`docs/validation_cif.md`): 18 checks inside the published ranges — steel and iron
electricity, coil-loss share, refractory use and slag rate, direct CO₂, cold-start penalty, holding
power for 3, 6 and 10 t furnaces, bath radiation with the lid open and closed, superheat, charge
packing, sump-free melting, carburizer energy, a 1 t furnace melting in under an hour — plus 8
reference rows the model does not reproduce, each with the reason (older mains-frequency furnaces,
effects outside the model such as extraction air or longer deslagging). Sources: GPG 50 (UK Best
Practice Programme), Otto Junker / Init Inuatek (Foundry Planet 2024), IspatGuru, Bedarkar 2024
(Electrotherm), DoMelting 2017, Wikipedia.

The induction twin (`twin/induction/index.html`) animates the furnace — coil, yokes, lining with the
slag-line notch, charge heating from the periphery, stirring loops and field lines, feeder, lid,
deslagging, sampling, alloy additions and the lip-axis pour into the ladle — with live values,
alarms (coupling, bridging, overheating, lining limit, off-spec), grid limits, outages, tariffs and
line delays, a forecast to tap, the heat report, a Monte Carlo of the charge and a lining campaign
to the reline.
