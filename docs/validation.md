# Simulator calibration vs published anchors

| Check | Model | Published | Status | Source |
|---|---|---|---|---|
| Liquid iron enthalpy at 1600 degC | 375.07 kWh/t | ~375 kWh/t | within | [NIST Chemistry WebBook (JANAF)](https://webbook.nist.gov/chemistry/) |
| Slag melting + heating to 1600 degC | 517.48 kWh/t | ~530 kWh/t | within | [IspatGuru, Use of DRI in EAF](https://www.ispatguru.com/use-of-direct-reduced-iron-in-electric-arc-furnace/) |
| Heat and melt iron at its melting point (theoretical minimum) | 360.8 kWh/t | 300 kWh/t quoted for scrap steel | info | [Wikipedia, Electric arc furnace](https://en.wikipedia.org/wiki/Electric_arc_furnace) |
| Typical EAF electrical energy | 433.4 kWh/t | about 440 kWh/t | within | [Wikipedia, Electric arc furnace](https://en.wikipedia.org/wiki/Electric_arc_furnace) |
| Scrap heat, electrical energy | 433.4 kWh/t | 400-435 kWh/t (100 % cold scrap) | within | [IspatGuru, Use of DRI in EAF](https://www.ispatguru.com/use-of-direct-reduced-iron-in-electric-arc-furnace/) |
| Koehle's generic regression for the same heat (reference) | 346.9 kWh/t | simulator: 433 | info | [Koehle model, Metals article PDF](https://d-nb.info/124325095X/34) |
| Tap-to-tap time | 47.67 min | 45-69 min (5 industrial EAFs) | within | [Koehle model, Metals article PDF](https://d-nb.info/124325095X/34) |
| Tap-to-tap, 90 t furnace with a 60 MVA transformer | 65.67 min | 60-70 min | within | [Wikipedia, Electric arc furnace](https://en.wikipedia.org/wiki/Electric_arc_furnace) |
| Tap-to-tap, mid-sized 80 t furnace | 50.25 min | about 50 min | within | [Wikipedia, Electric arc furnace](https://en.wikipedia.org/wiki/Electric_arc_furnace) |
| Energy to melt a 300 t heat at 300 MVA | 129.0 MWh | about 132 MWh | within | [Wikipedia, Electric arc furnace](https://en.wikipedia.org/wiki/Electric_arc_furnace) |
| Power-on time, 300 t heat at 300 MVA | 32.5 min | about 37 min | within | [Wikipedia, Electric arc furnace](https://en.wikipedia.org/wiki/Electric_arc_furnace) |
| Electrical losses, share of total input | 5.65 % | 5.5-9 % | within | [Energy 2012, electrical and cooling losses in EAFs](https://www.sciencedirect.com/science/article/abs/pii/S0360544212002150) |
| Cooling losses, share of total input | 10.72 % | 10-40 % | within | [Energy 2012, electrical and cooling losses in EAFs](https://www.sciencedirect.com/science/article/abs/pii/S0360544212002150) |
| Tapping temperature sensitivity | 0.34 kWh/t/degC | +0.3 kWh/t per degC | within | [Koehle model, Metals article PDF](https://d-nb.info/124325095X/34) |
| Burner gas sensitivity | -8.54 kWh per Nm3 | -8 kWh/t per Nm3/t | within | [Koehle model, Metals article PDF](https://d-nb.info/124325095X/34) |
| ~100 % DRI heat, electrical energy | 572.58 kWh/t | 635 kWh/t at 98 % DRI; range 310-640 | within | [IspatGuru, Use of DRI in EAF](https://www.ispatguru.com/use-of-direct-reduced-iron-in-electric-arc-furnace/) |
| DRI penalty, 0 -> 100 % DRI vs clean scrap | 112.24 kWh/t | +129 (HBI, 1.29 per %) to +145 (14.5 per 10 %) | within | [Metals 2020, 10(3), 311 (HBI-charged EAF)](https://mdpi.com/2075-4701/10/3/311/htm) |
| Hot DRI charging, per 100 degC (100 % DRI basis) | -21.95 kWh/t per 100 degC | -20 to -30 kWh/t | within | [Midrex, Impact of hydrogen DRI on EAF steelmaking](https://www.midrex.com/tech-article/impact-of-hydrogen-dri-on-eaf-steelmaking/) |
| Gangue +1 % (100 % DRI basis) | 12.72 kWh/t per % | ~+10-20 kWh/t (rule of thumb) | within | [IspatGuru, Use of DRI in EAF](https://www.ispatguru.com/use-of-direct-reduced-iron-in-electric-arc-furnace/) |
| DRI feed rate used | 30.0 kg/min/MW | 27-35 kg/min per MW | within | [Kirschen et al. 2011, Energy](https://www.sciencedirect.com/science/article/abs/pii/S036054421100524X) |
