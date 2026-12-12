"""How the induction model's (cal) lining parameters are set.

    python scripts/calibrate_cif.py

1. wear_mm_h: scaled so a lining lasts the target campaign on the preset heat
   (steel: refractory use ~3.5 kg/t, DoMelting 2017 -> ~72 heats of 30 t;
    iron: ~200 heats, an assumed silica-lining campaign).
2. T_lin_hot_C: the lining node temperature at the start of a heat once the furnace has
   run heats back to back (cyclic steady state), so a single heat starts "hot".
Prints the values to put into cif_sim/config.py.
"""
from __future__ import annotations

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from cif_sim import HeatSim, LiningState, preset  # noqa: E402
from cif_sim.model import campaign  # noqa: E402

TARGET_HEATS = {"steel": 72.0, "iron": 200.0}


def main():
    for name in ("steel", "iron"):
        f, p, e, c = preset(name)
        for _ in range(3):
            rows = campaign(f, p, e, c, 10, lining=LiningState.worn(f, f.wear_default, f.T_lin_hot_C),
                            reline=False)
            f.T_lin_hot_C = round(rows[-1]["lining"]["T_lin_C"], 0)
            r = HeatSim(f, p, e, c).run()
            f.wear_mm_h = round(f.wear_mm_h * r["lining"]["campaign_heats"] / TARGET_HEATS[name], 3)
        r = HeatSim(f, p, e, c).run()
        print(f"{name}: T_lin_hot_C = {f.T_lin_hot_C}, wear_mm_h = {f.wear_mm_h}  ->  "
              f"campaign {r['lining']['campaign_heats']:.1f} heats, refractory "
              f"{r['lining']['refractory_kg_t']:.2f} kg/t, {r['kWh_t']:.1f} kWh/t")


if __name__ == "__main__":
    main()
