# Checking the fitting and combat engines

Run `npm run golden` with Node 24 and the condensed Canopus SDE. Set
`CANOPUS_SDE` to the absolute path to `sde-<build>.json` or let the check read
the Canopus profile. The check reads no character data.

The 34 fits in `fits.eft` include synthetic stress cases and empty hulls.
All V must pass ship and module constraints before recording any baseline.
All IV is an arithmetic test only. A pilot with that skill set may lack
prerequisites or fitting resources. Each of the 18 fights runs at All V.
The propulsion check separately compares the preview to a fresh simulation
after setting speed as the UI does.

## Two sources of numbers

- `expected.json` records Canopus outputs, including the simulated timelines.
  Review changes with `npm run golden` before recording intentional changes
  with `npm run golden -- --update`. A missing file never triggers recording.
- `pyfa-2.71.0.json` stores independent results from Pyfa EOS at skills IV and V
  on build 3798390. The regular update command cannot rewrite this file.
  Both engines use the same input type IDs, module states, loaded charges,
  active drones and uniform damage. Reactive armor starts unadapted.
  The comparison covers DPS, volley, drone DPS, HP, EHP, resistances, repair,
  shield regen, capacitor capacity, recharge time, stability classification,
  speed, align time, signature, targeting range, scan resolution, heat damage
  attributes and used CPU and powergrid. Numeric tolerances are 0.005001 for
  two decimals, 0.500001 for integer HP/metres, and 0.05 for accumulated
  CPU/PG rounding. A match validates these specific inputs only.

Capacitor level and time to depletion are reported separately. Canopus uses
synchronized draws and continuous equilibrium for stable fits without
injectors. Pyfa can stagger identical modules and reports a midpoint between
low points. Canopus reports an estimated low operating level for injected fits,
assuming charges remain available. A different stable/unstable verdict fails
the check. Pyfa does not verify the battle timeline or individual burnouts.

## Rebuild the independent reference

Use an isolated Pyfa v2.71.0 checkout (3cc02d7950dae3059b32614212d889277d332d65)
with its Python dependencies and a database built from its bundled static data
using `python db_update.py`. Use Canopus SDE 3798390 and run from this repository.

```sh
npm run golden -- --export-fits /tmp/canopus-inputs.json
python tools/check/pyfa-reference.py /path/to/Pyfa /tmp/canopus-inputs.json /tmp/pyfa.json
diff -u tests/golden/pyfa-2.71.0.json /tmp/pyfa.json
```

The script calls the EOS engine directly with an in-memory pilot database.
It stubs the wx UI import. Review the diff and its cause before changing
independent data. Do not recalculate a Pyfa reference with Canopus.

## Combat timeline

The opening frame includes activations at zero elapsed time. Every 0.2 s,
both pilots advance under the previous commands before choosing new ones.
Movement integrates the exponential alignment curve for each command.
Cycles finish and deal heat damage before their slots can activate again.
The first reload event for each category marks the end of its last paid cycle.

A missile keeps its launch stats, pursues the target at constant speed and
expires at its flight limit. Application uses speed and signature on the
impact tick. Mobile drones pursue the target after dispatch and sentries
keep their deployment coordinates. The static graph estimates reach with
a constant radial velocity. Turns and acceleration can change the outcome
in a replay. Drone tracking, server tick scheduling and random rolls remain
outside this model.

Both pilots pay for their modules before energy warfare is resolved.
Ordinary Nosferatu compare remaining GJ. The SDE supplies the override for
bonused hulls and signature resolution for capital modules. Run
`node --test src/shared/combatTimeline.test.mjs src/shared/dpsGraph.test.mjs`
for analytical timing and symmetry checks. The SDE check also exercises
Nosferatu on Cruor and Rifter and capital modules on Revelation.

The SDE scenarios also exercise a Dominix against five Hobgoblins, a Vexor
with SW, TP, TD, SD and EV drones, and a Tristan with five EC-300s.
A smartbomb auto-activates for a hostile ship or deployed hostile drone in
range. Each paid pulse damages all deployed drones in range on both sides.
The flight pursues one target. Individual circular orbits are approximate.
Web, paint, damp and disruption apply continuously in reach. Neutralizers
and ECM run on their own cycles. For reproducible fights the simulator
accumulates the combined probability of a jam at each attempt and rounds
the expected count to the nearest integer. A jam starts when that count
increases. A single replay cannot predict the outcome of a random roll.
