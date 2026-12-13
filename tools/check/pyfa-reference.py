"""Generate independent fitting data with Pyfa v2.71.0 (see tests/golden/README.md)."""
import builtins
import json
from pathlib import Path
import sys
from unittest.mock import MagicMock

root = Path(sys.argv[1]).resolve()
if (root / "version.yml").read_text().strip() != "version: v2.71.0":
    raise ValueError("Expected Pyfa v2.71.0")
if not (root / "eve.db").is_file():
    raise ValueError("Build Pyfa's database with db_update.py first")
sys.path.insert(0, str(root))
sys._called_from_test = True  # in-memory pilot database
sys.modules["wx"] = MagicMock()  # no GUI in the reference runner
builtins._ = lambda text: text

import eos.db
from eos.const import FittingModuleState
from eos.saveddata.character import Character
from eos.saveddata.damagePattern import DamagePattern
from eos.saveddata.drone import Drone
from eos.saveddata.fit import Fit
from eos.saveddata.implant import Implant
from eos.saveddata.module import Module
from eos.saveddata.ship import Ship


def calculate(spec, character):
    item = eos.db.getItem
    fit = Fit(Ship(item(spec["shipTypeId"])), spec["name"])
    fit.character = character
    fit.damagePattern = DamagePattern.getDefaultBuiltin()
    for m in spec["modules"]:
        mod = Module(item(m["typeId"]))
        fit.modules.append(mod)
        mod.owner = fit
        mod.reactiveHardenerPatternOverride = "disable"  # initial resistances
        if m.get("chargeTypeId"):
            mod.charge = item(m["chargeTypeId"])
        mod.state = FittingModuleState[m["state"].upper()]
    for dr in spec["drones"]:
        drone = Drone(item(dr["typeId"]))
        fit.drones.append(drone)
        drone.owner = fit
        drone.amount = dr["count"]
        drone.amountActive = dr["active"]
    for implant in spec["implants"]:
        fit.implants.append(Implant(item(implant)))
    fit.calculateModifiedAttributes()
    attr = fit.ship.getModifiedItemAttr

    def resistance(layer, damage):
        name = ("" if layer == "hull" else layer) + damage + "DamageResonance"
        return 100 * (1 - attr(name[0].lower() + name[1:]))

    return dict(
        dps=fit.getTotalDps().total, droneDps=fit.getDroneDps().total,
        volley=fit.getTotalVolley().total, hp=fit.hp, ehp=sum(fit.ehp.values()),
        resist={layer: [resistance(layer, t) for t in ("Em", "Thermal", "Kinetic", "Explosive")]
                for layer in fit.hp},
        shieldBoost=fit.tank["shieldRepair"], armorRepair=fit.tank["armorRepair"],
        passiveRegen=fit.calculateShieldRecharge(),
        nav=dict(speed=fit.maxSpeed, align=fit.alignTime, sig=attr("signatureRadius")),
        cap=dict(capacity=attr("capacitorCapacity"), rechargeSec=attr("rechargeRate") / 1000,
                 stable=fit.capStable, level=fit.capState / 100 if fit.capStable else None,
                 lasts=None if fit.capStable else fit.capState),
        lock=dict(range=attr("maxTargetRange"), scan=attr("scanResolution")),
        heat=[m.getModifiedItemAttr("heatDamage") for m in fit.modules
              if m.getModifiedItemAttr("heatDamage")],
        cpu=fit.cpuUsed, power=fit.pgUsed,
    )


fits = json.loads(Path(sys.argv[2]).read_text())
data = {}
for level in (4, 5):
    pilot = Character(f"Reference {level}", level)
    data[level] = {s["name"]: calculate(s, pilot) for s in fits}
Path(sys.argv[3]).write_text(json.dumps(data, indent=1, allow_nan=False) + "\n")
