import assert from 'node:assert/strict'
import { test } from 'node:test'
import { frameAt, recentDps, lockTime, adaptRah, application, dependsOnStayingAway, applyDamage, dampened, disrupted, isSentry, rahResist, recharge, runTimeline, stackedMultiplier, TIMELINE_MAX_SEC, turretMultiplier } from './combatTimeline.ts'

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`)
const layer = (hp, r = 0) => ({ hp, resist: [r, r, r, r], ehp: hp })
const still = { maxVelocity: 0, signature: 100, alignSec: 1 }

// A plain ship: no shield regen to speak of, full capacitor, nothing fitted.
const ship = (o = {}) => ({
  weapons: [],
  shield: layer(0),
  armor: layer(0),
  hull: layer(100),
  shieldRechargeSec: 0,
  neutResist: 1,
  capacity: 100,
  capRechargeSec: 0,
  repairers: [],
  modules: [],
  tactical: [],
  off: still,
  ...o
})
// A gun that always lands in full at its range: no tracking term, target within optimal.
const gun = (o = {}) => ({ moduleIndex: 0, typeId: 1, kind: 'turret', count: 1, volley: 10, dps: 10, dpsReload: 10, damage: [10, 0, 0, 0], cycle: 1, optimal: 1e6, falloff: 0, tracking: 1e6, ...o })
const orders = (o = {}) => ({ behavior: 'stop', range: 1000, heading: 0, speed: 0, wantProp: false, useEwar: true, ...o })
const run = (a, b, oa = {}, ob = {}, d = 1000) => runTimeline(a, b, orders(oa), orders(ob), d)
const FULL = turretMultiplier(1)

// ---------- Physics

test('turret formula against hand numbers', () => {
  // Chance 1: 0.99 × (1.01/2 + 0.49) + 0.01 × 3
  close(turretMultiplier(1), 0.99 * 0.995 + 0.03)
  // Chance 0.5 from one falloff out.
  const g = { distance: 2000, transversal: 0, targetSpeed: 0, targetSig: 100, receding: 0 }
  const f = application(gun({ optimal: 1000, falloff: 1000 }), g).factor
  close(f, 0.49 * ((0.01 + 0.5) / 2 + 0.49) + 0.03)
})

test('sentry tracking uses its own resolution and agrees with a normalized turret', () => {
  const g = { distance: 20000, transversal: 231, targetSpeed: 231, targetSig: 100, receding: 0 }
  // 231 / 20000 rad/s, with tracking 0.0462 and a 400 m reference signature: 50% hit chance.
  const sentry = gun({ kind: 'drone', tracking: 0.0462, speed: 0, optimalSigRadius: 400 })
  close(application(sentry, g).factor, turretMultiplier(0.5))
  close(application(sentry, g).factor, application(gun({ tracking: 4.62 }), g).factor)
})

test('sentries are guns: range and tracking count, flying drones ignore them', () => {
  // Garde II as the engine reports it.
  const garde = gun({ kind: 'drone', optimal: 30937.5, falloff: 30000, tracking: 0.0462, optimalSigRadius: 400, speed: 1.25e-5 })
  assert.equal(isSentry(garde), true)
  const far = { distance: 150000, transversal: 0, targetSpeed: 0, targetSig: 35, receding: 0 }
  // (119062.5/30000)² ≈ 15.75 half-lives.
  assert.ok(application(garde, far).factor < 0.001)
  assert.equal(application(garde, far).limit, 'фоллоф')
  const near = { distance: 3000, transversal: 400, targetSpeed: 400, targetSig: 35, receding: 0 }
  const up = application(garde, near)
  // Tracks a frigate badly at 3 km, but it's a tracking problem, not "the target outran the drones".
  assert.equal(up.limit, 'наводка')
  assert.notEqual(up.limit, 'цель быстрее дронов')
  // In its optimal at a still target: full.
  close(application(garde, { distance: 20000, transversal: 0, targetSpeed: 0, targetSig: 35, receding: 0 }).factor, FULL)

  const ogre = gun({ kind: 'drone', speed: 2000 })
  assert.equal(isSentry(ogre), false)
  close(application(ogre, far).factor, FULL)
  assert.equal(application(ogre, { ...far, targetSpeed: 2500 }).factor, 0)
})

test('webs stack with the penalty, strongest first', () => {
  const web = (s) => ({ typeId: 1, t: { kind: 'web', strength: s, range: 10000, falloff: 0 } })
  close(stackedMultiplier([web(-60)], 'web', 5000), 0.4)
  // Second web at e^-(1/2.67)² ≈ 0.869.
  close(stackedMultiplier([web(-60), web(-60)], 'web', 5000), 0.4 * (1 - 0.6 * Math.exp(-((1 / 2.67) ** 2))))
  assert.equal(stackedMultiplier([web(-60)], 'web', 20000), 1)
})

test('damage spills to the next layer in that layer’s terms', () => {
  const c = { shield: layer(100, 0.5), armor: layer(100, 0), hull: layer(100, 0) }
  const s = { shield: 100, armor: 100, hull: 100 }
  // 300 raw at 50% is 150 on the shield: 100 stops it, a third of the raw damage carries on, 100 on the armor.
  const dealt = applyDamage(s, c, [300, 0, 0, 0])
  assert.equal(s.shield, 0)
  close(s.armor, 0)
  close(s.hull, 100)
  close(dealt, 200)
})

test('the recharge curve: nothing when full, comes back from empty, peak at 25%', () => {
  assert.equal(recharge(100, 100, 100, 1), 100)
  assert.ok(recharge(0, 100, 100, 1) > 0)
  // 10·C/τ·(√s − s) at 25%: 2.5 per second for C = τ.
  close(recharge(25, 100, 100, 0.001) - 25, 2.5 * 0.001, 1e-5)
})

// ---------- The fight

test('volleys come at the start of each cycle: a 100 HP hull takes ten of them', () => {
  const r = run(ship({ weapons: [gun()] }), ship({ hull: layer(100) }))
  // 10.15 a shot: 9.85 shots, the tenth at t = 9.
  assert.equal(r.winner, 'a')
  close(r.end, 9, 0.21)
  assert.equal(r.b.dead, r.end)
  assert.ok(r.events.some((e) => e.kind === 'dead' && e.side === 'b'))
})

test('reload: a load of 2 fires at 0 and 1, then waits out the reload', () => {
  const r = run(ship({ weapons: [gun({ shots: 2, reloadSec: 5 })] }), ship({ hull: layer(35) }))
  // 2 shots by t=1, the next at 1 + 1 + 5 = 7, the fourth at 8.
  close(r.end, 8, 0.21)
  assert.ok(r.events.some((e) => e.kind === 'reload'))
})

test('spool: each cycle adds its step up to the top', () => {
  const r = run(ship({ weapons: [gun({ spoolMax: 2, spoolPerCycle: 1 })] }), ship({ hull: layer(100000) }), {}, {}, 1000)
  // ×1, ×2, ×3, ×3…: 10, 20, 30, 30 per second at full application.
  const dealt = r.series.slice(1, 5).map((p) => p.a.dealt / FULL)
  close(dealt[0], 20, 1e-6)
  close(dealt[1], 30, 1e-6)
  close(dealt[2], 30, 1e-6)
})

test('a weapon out of capacitor stops, and says so', () => {
  const r = run(ship({ weapons: [gun({ need: 40 })], capacity: 100 }), ship({ hull: layer(100000) }))
  // Two shots paid for, the capacitor doesn't come back: 2 volleys in the whole fight.
  close(r.a.dealt, 20 * FULL)
  assert.ok(r.events.some((e) => e.kind === 'capEmpty' && e.side === 'a'))
  assert.equal(r.winner, null)
  assert.equal(r.end, TIMELINE_MAX_SEC)
})

test('a fleeing ship really leaves: the guns fall silent and nobody dies', () => {
  const short = gun({ optimal: 5000, falloff: 0 })
  const r = run(ship({ weapons: [short] }), ship({ hull: layer(1e6), off: { maxVelocity: 2000, signature: 100, alignSec: 1 } }), {}, { behavior: 'flee', speed: 2000 }, 4000)
  assert.equal(r.winner, null)
  assert.ok(r.events.some((e) => e.kind === 'lostRange' && e.side === 'a'))
  // Only about the first second had it in range.
  assert.ok(r.a.dealt < 40, `dealt ${r.a.dealt}`)
  // Nothing can reach anything any more: the fight ends a minute later rather than running out the clock.
  assert.ok(r.end < 70, `end ${r.end}`)
})

test('inertia: top speed is reached along the game’s curve', () => {
  const r = run(ship(), ship({ hull: layer(1e6), off: { maxVelocity: 100, signature: 100, alignSec: 10 } }), {}, { behavior: 'flee', speed: 100 })
  const at = (t) => r.series.find((p) => p.t >= t).b.v
  // 75% of top at the align time, by the definition of align.
  close(at(10), 75, 3)
  assert.ok(at(60) > 99)
})

test('orbit holds its range, keep-at-range settles, approach closes and stops', () => {
  const fast = { maxVelocity: 300, signature: 100, alignSec: 2 }
  const target = ship({ hull: layer(1e6) })
  const orbit = run(target, ship({ hull: layer(1e6), off: fast }), {}, { behavior: 'orbit', range: 5000, speed: 300, heading: 90 }, 8000)
  const late = orbit.series.filter((p) => p.t > 120)
  assert.ok(late.every((p) => Math.abs(p.distance - 5000) < 400), `orbit ${late[0].distance}`)
  assert.ok(late.every((p) => p.transversal > 200))
  const keep = run(target, ship({ hull: layer(1e6), off: fast }), {}, { behavior: 'keep', range: 5000, speed: 300 }, 20000)
  close(keep.series.at(-1).distance, 5000, 200)
  const near = run(target, ship({ hull: layer(1e6), off: fast }), {}, { behavior: 'approach', range: 1000, speed: 300 }, 20000)
  close(near.series.at(-1).distance, 1000, 200)
  // Approach doesn't back off from something already closer.
  const inside = run(target, ship({ hull: layer(1e6), off: fast }), {}, { behavior: 'approach', range: 5000, speed: 300 }, 1000)
  close(inside.series.at(-1).distance, 1000, 1)
})

test('a web holds a ship back only within reach', () => {
  const web = { index: 1, typeId: 1, t: { kind: 'web', strength: -50, range: 10000, falloff: 0 } }
  const webber = ship({ tactical: [web], modules: [{ index: 1, need: 0, cycle: 5 }] })
  const runner = ship({ hull: layer(1e6), off: { maxVelocity: 100, signature: 100, alignSec: 1 } })
  const inside = run(webber, runner, {}, { behavior: 'orbit', range: 5000, speed: 100, heading: 90 }, 5000)
  close(inside.series.at(-1).b.v, 50, 2)
  const off = run(webber, runner, { useEwar: false }, { behavior: 'orbit', range: 5000, speed: 100, heading: 90 }, 5000)
  close(off.series.at(-1).b.v, 100, 2)
})

test('a scrambler switches a microwarpdrive off, not an afterburner', () => {
  const scram = { index: 1, typeId: 1, t: { kind: 'scram', strength: 2, range: 10000 } }
  const tackler = ship({ tactical: [scram], modules: [{ index: 1, need: 0, cycle: 5 }] })
  const runner = (kind) =>
    ship({ hull: layer(1e6), capacity: 1e6, off: { maxVelocity: 100, signature: 100, alignSec: 1 }, on: { index: 2, kind, need: 0, cycle: 10, maxVelocity: 1000, signature: 500, alignSec: 1 } })
  const orbit = { behavior: 'orbit', range: 5000, speed: 1000, heading: 90, wantProp: true }
  const mwd = run(tackler, runner('mwd'), {}, orbit, 5000)
  close(mwd.series.at(-1).b.v, 100, 3)
  assert.ok(mwd.events.some((e) => e.kind === 'propBlocked' && e.side === 'b'))
  const ab = run(tackler, runner('ab'), {}, orbit, 5000)
  // A little under top speed: a ship in a tight turn is slower than flying straight.
  close(ab.series.at(-1).b.v, 1000, 20)
})

test('neuts drain the capacitor and that ends an active tank', () => {
  // 30 HP/s of repairs at 30 cap a cycle hold 20 DPS off forever while the capacitor lasts.
  const tanker = () =>
    ship({
      armor: layer(200),
      hull: layer(100),
      capacity: 1000,
      capRechargeSec: 1000,
      repairers: [{ index: 1, layer: 'armor', amount: 30, cycle: 1, need: 1 }]
    })
  const shooter = ship({ weapons: [gun({ cycle: 1, damage: [20, 0, 0, 0] })] })
  const without = run(shooter, tanker())
  assert.equal(without.winner, null)
  const neut = { index: 5, typeId: 1, t: { kind: 'neut', amount: 500, range: 10000, falloff: 0, cycle: 5 } }
  const withNeut = run(ship({ weapons: shooter.weapons, tactical: [neut], modules: [{ index: 5, need: 0, cycle: 5 }] }), tanker())
  assert.equal(withNeut.winner, 'a')
  assert.ok(withNeut.events.some((e) => e.kind === 'capEmpty' && e.side === 'b'))
  // Out of neut range it does nothing.
  const far = { ...neut, t: { ...neut.t, range: 100 } }
  const outOfReach = run(ship({ weapons: shooter.weapons, tactical: [far], modules: [{ index: 5, need: 0, cycle: 5 }] }), tanker())
  assert.equal(outOfReach.winner, null)
  // A resistant target takes half.
  const half = { ...tanker(), neutResist: 0.5 }
  const a = runTimeline(ship({ tactical: [neut], modules: [{ index: 5, need: 0, cycle: 5 }] }), half, orders(), orders(), 1000)
  close(a.series[0].b.c, 0.75, 0.001)
})

test('a nosferatu takes only from a fuller capacitor', () => {
  const nos = { index: 5, typeId: 1, t: { kind: 'nos', amount: 50, range: 10000, falloff: 0, cycle: 5 } }
  const mine = (cap) => ship({ capacity: cap, tactical: [nos], modules: [{ index: 5, need: 0, cycle: 5 }] })
  const full = run(mine(100), ship({ capacity: 100 }))
  assert.equal(full.series[0].b.c, 1)
})

test('an ancillary booster runs dry: it holds, then reloads while the shield falls', () => {
  const asb = ship({ shield: layer(100), armor: layer(0), hull: layer(1), shieldRechargeSec: 0, repairers: [{ index: 1, layer: 'shield', amount: 30, cycle: 1, need: 0, shots: 3, reloadSec: 60 }] })
  const shooter = ship({ weapons: [gun({ damage: [30, 0, 0, 0] })] })
  const r = run(shooter, asb)
  assert.ok(r.events.some((e) => e.kind === 'repReload'))
  // 3 boosts undo 3 volleys, then 30.45 a second against 100 + ~4.5 lost: about 3 + 3 s to strip.
  assert.equal(r.winner, 'a')
  assert.ok(r.end > 5 && r.end < 12, `end ${r.end}`)
})

test('a repairer rests at full health, so its capacitor is not spent', () => {
  const r = run(ship(), ship({ armor: layer(100), repairers: [{ index: 1, layer: 'armor', amount: 10, cycle: 1, need: 5 }] }))
  assert.equal(r.series.at(-1).b.c, 1)
})

test('armor repairs land at the end of the cycle, shield boosts at the start', () => {
  const armor = run(ship({ weapons: [gun({ cycle: 100 })] }), ship({ armor: layer(100), hull: layer(100), repairers: [{ index: 1, layer: 'armor', amount: 5, cycle: 2, need: 0 }] }))
  const pts = armor.series
  // Hit once at 0 for about 10; nothing back before the cycle ends at 2.
  close(pts[1].b.a, 1 - 10 * FULL / 100, 1e-9)
  close(pts[3].b.a, 1 - (10 * FULL - 5) / 100, 1e-9)
})

test('both dying in one instant is both', () => {
  const r = run(ship({ weapons: [gun()], hull: layer(5) }), ship({ weapons: [gun()], hull: layer(5) }))
  assert.equal(r.winner, 'both')
  assert.equal(r.end, 0)
})

test('mobile drones spend the flight before their first bite, sentries do not', () => {
  const drone = gun({ kind: 'drone', speed: 1000, optimal: 0, falloff: 0 })
  const r = run(ship({ weapons: [drone] }), ship({ hull: layer(1e6) }), {}, {}, 5000)
  assert.equal(r.series[1].a.dealt, 0)
  assert.ok(r.series[6].a.dealt > 0)
  const sentry = gun({ kind: 'drone', speed: 1e-5 })
  const s = run(ship({ weapons: [sentry] }), ship({ hull: layer(1e6) }), {}, {}, 5000)
  assert.ok(s.series[0].a.dealt > 0)
})

test('the same setup always gives the same fight', () => {
  const make = () => run(ship({ weapons: [gun()] }), ship({ hull: layer(50), weapons: [gun()] }))
  assert.deepEqual(make(), make())
})

test('a shot with almost no chance is not fired: far in falloff the guns hold, and keep their ammo', () => {
  const g = gun({ optimal: 1000, falloff: 1000, shots: 2, reloadSec: 5 })
  // At 20 km: (19000/1000)² half-lives, a chance of practically nothing but not quite zero.
  const r = run(ship({ weapons: [g] }), ship({ hull: layer(1e6) }), {}, {}, 20000)
  assert.equal(r.a.dealt, 0)
  assert.ok(!r.events.some((e) => e.kind === 'reload'))
})

test('a fight where one side can still reach goes on', () => {
  const long = gun({ optimal: 1e7, falloff: 0 })
  const short = gun({ optimal: 100, falloff: 0 })
  const r = run(ship({ weapons: [short], hull: layer(1e7) }), ship({ weapons: [long], hull: layer(1e7) }), {}, {}, 5000)
  assert.equal(r.end, TIMELINE_MAX_SEC)
})

test('a layer falls once in the record, even if a repair brings it back for a moment', () => {
  const tank = ship({ armor: layer(50), hull: layer(200), repairers: [{ index: 1, layer: 'armor', amount: 20, cycle: 3, need: 0 }] })
  const r = run(ship({ weapons: [gun({ damage: [25, 0, 0, 0] })] }), tank)
  assert.equal(r.events.filter((e) => e.kind === 'armorDown').length, 1)
  assert.equal(r.winner, 'a')
})

// ---------- Reactive Armor Hardener
// Damage and resonances are in the order em, thermal, kinetic, explosive. A resonance of 0.85 is 15% resist.

const near = (a, b) => a.forEach((v, i) => close(v, b[i], 1e-9))
const START = [0.85, 0.85, 0.85, 0.85]

test('RAH: no damage in a cycle, no change', () => {
  near(adaptRah(START, [0, 0, 0, 0], 0.06), START)
})

test('RAH: four types: the two least hit give 6% each, the two most hit share it', () => {
  // Thermal 40, kinetic 30 are the most hit; explosive 20 and em 10 give.
  near(adaptRah(START, [10, 40, 30, 20], 0.06), [0.91, 0.79, 0.79, 0.91])
})

test('RAH: a type can only give what it has: its resonance stops at 1', () => {
  near(adaptRah([0.98, 0.7, 0.72, 1], [1, 40, 30, 2], 0.06), [1, 0.69, 0.71, 1])
})

test('RAH: three types: the same rule, the untouched one is simply the least hit', () => {
  near(adaptRah(START, [0, 40, 30, 20], 0.06), [0.91, 0.79, 0.79, 0.91])
})

test('RAH: damage taken decides, not the raw order: ties go em, explosive, kinetic, thermal', () => {
  near(adaptRah(START, [10, 10, 10, 10], 0.06), [0.91, 0.79, 0.79, 0.91])
})

test('RAH: one type: everything drifts to it and settles at 60% there, 0% elsewhere', () => {
  let v = START
  v = adaptRah(v, [0, 0, 100, 0], 0.06)
  near(v, [0.91, 0.91, 0.67, 0.91])
  v = adaptRah(v, [0, 0, 100, 0], 0.06)
  near(v, [0.97, 0.97, 0.49, 0.97])
  v = adaptRah(v, [0, 0, 100, 0], 0.06)
  near(v, [1, 1, 0.4, 1])
  near(adaptRah(v, [0, 0, 100, 0], 0.06), [1, 1, 0.4, 1])
})

test('RAH: two types: the rest goes to them equally, settling at 30% each', () => {
  let v = START
  for (let i = 0; i < 5; i++) v = adaptRah(v, [0, 60, 40, 0], 0.06)
  near(v, [1, 0.7, 0.7, 1])
})

test('RAH: the total of 60% never changes', () => {
  let v = START
  const hits = [[10, 40, 30, 20], [0, 0, 100, 0], [50, 0, 0, 50], [1, 2, 3, 4]]
  for (let i = 0; i < 40; i++) {
    v = adaptRah(v, hits[i % 4], 0.06)
    close(v.reduce((a, b) => a + b, 0), 3.4, 1e-9)
    assert.ok(v.every((x) => x <= 1 + 1e-9 && x > 0))
  }
})

test('RAH: its resist goes through the stacking penalty with its peers', () => {
  const rah = { rest: [1, 1, 1, 0.5], peers: [[], [0.8], [], []], index: 3, cycle: 10, shift: 0.06, start: START }
  // Alone: 0.4 on kinetic is 60%.
  close(rahResist(rah, [1, 1, 0.4, 1])[2], 0.6)
  // With a peer of 0.8, the stronger comes first and the weaker takes the penalty: 0.6 × (1 − 0.2·e^-(1/2.67)²)
  close(rahResist(rah, [1, 0.6, 1, 1])[1], 1 - 0.6 * (1 - 0.2 * Math.exp(-((1 / 2.67) ** 2))))
  // The unpenalised rest multiplies on top.
  close(rahResist(rah, [1, 1, 1, 0.85])[3], 1 - 0.5 * 0.85)
})

const rahShip = (o = {}) =>
  ship({
    armor: layer(1e6),
    hull: layer(100),
    capacity: 1e6,
    modules: [{ index: 3, need: 0, cycle: 10 }],
    rah: { index: 3, cycle: 10, shift: 0.06, start: START, rest: [1, 1, 1, 1], peers: [[], [], [], []] },
    ...o
  })
const kinetic = ship({ weapons: [gun({ damage: [0, 0, 100, 0], cycle: 1 })] })

test('in a fight: a RAH under kinetic fire takes less each cycle, down to 40% of the damage', () => {
  const r = run(kinetic, rahShip())
  const taken = (t) => r.series.find((p) => p.t >= t).a.dealt / FULL
  close(taken(5), 85, 1e-6) // 15%
  close(taken(15), 67, 1e-6) // after one cycle
  close(taken(25), 49, 1e-6)
  close(taken(35), 40, 1e-6) // settled
  close(taken(200), 40, 1e-6)
  assert.deepEqual(r.b.armorResist.map((x) => Math.round(x * 100)), [0, 0, 60, 0])
})

test('in a fight: a RAH does not stir while only the shield is hit', () => {
  const r = run(kinetic, rahShip({ shield: layer(1e6) }))
  close(r.b.armorResist[0], 0.15)
  close(r.b.armorResist[2], 0.15)
})

test('in a fight: a RAH without capacitor gives nothing, and starts over from 15% when it can run again', () => {
  // The neut empties the capacitor at the start; recharge is off, so it never runs at all after the first cycle.
  const poor = rahShip({ capacity: 10, modules: [{ index: 3, need: 10, cycle: 10 }] })
  const r = run(kinetic, poor)
  // First cycle paid: 15%, 85 a volley; next cycle can't be paid: no bonus.
  close(r.series.find((p) => p.t >= 5).a.dealt / FULL, 85, 1e-6)
  close(r.series.find((p) => p.t >= 15).a.dealt / FULL, 100, 1e-6)
  assert.ok(r.events.some((e) => e.kind === 'capEmpty' && e.side === 'b'))
  // With recharge it returns to the base split and adapts from there.
  const back = rahShip({ capacity: 10, capRechargeSec: 200, modules: [{ index: 3, need: 8, cycle: 10 }] })
  const again = run(kinetic, back)
  const low = again.series.filter((p) => p.t > 15).map((p) => p.a.dealt / FULL)
  assert.ok(low.includes(100) && low.some((v) => v < 100), 'off, then on again')
})

test('a ship with no RAH keeps its armor resists as they are', () => {
  const r = run(kinetic, ship({ armor: layer(1e6, 0.5), hull: layer(100) }))
  close(r.series.find((p) => p.t >= 15).a.dealt / FULL, 50, 1e-6)
  assert.equal(r.b.armorResist, undefined)
})

// ---------- Holding an orbit: within a kilometre of what was asked, once there

const craft = (v, align) => ship({ hull: layer(1e9), off: { maxVelocity: v, signature: 100, alignSec: align } })
const orbitFight = (va, aa, vb, ab, range, start = range, dirs = [1, 1]) =>
  runTimeline(
    craft(va, aa),
    craft(vb, ab),
    orders({ behavior: 'orbit', range, speed: va, heading: 90, orbitDir: dirs[0] }),
    orders({ behavior: 'orbit', range, speed: vb, heading: 90, orbitDir: dirs[1] }),
    start
  )
const worstAfter = (r, range, t) => Math.max(...r.series.filter((p) => p.t >= t).map((p) => Math.abs(p.distance - range)))

test('orbit: the fight on the screenshot, 225 and 1036 m/s at 21.1 km', () => {
  const r = orbitFight(225, 8, 1036, 11, 21100)
  assert.ok(worstAfter(r, 21100, 0) <= 1000, `off by ${worstAfter(r, 21100, 0)}`)
})

for (const [va, aa, vb, ab, range] of [
  [225, 8, 1036, 11, 5000],
  [225, 8, 1036, 11, 10000],
  [225, 8, 1036, 11, 40000],
  [150, 20, 150, 20, 30000],
  [400, 5, 3000, 4, 10000],
  [1500, 3, 1500, 3, 5000],
  [2500, 2, 2500, 2, 12000],
  [0, 10, 300, 6, 1000],
  [100, 30, 90, 30, 60000]
]) {
  test(`orbit holds: ${va} and ${vb} m/s at ${range / 1000} km`, () => {
    const r = orbitFight(va, aa, vb, ab, range)
    assert.ok(worstAfter(r, range, 0) <= 1000, `off by ${Math.round(worstAfter(r, range, 0))}`)
    const last = r.series.at(-1)
    // Turning the same way, the two circle a shared centre and pass each other: their speeds add up across the line.
    if (va && vb) assert.ok(last.transversal > 0.5 * Math.max(va, vb), `transversal ${Math.round(last.transversal)}`)
    else assert.ok(last.transversal > 0)
  })
}

test('orbit: from far off it comes in and then holds; opposite turns too', () => {
  const r = orbitFight(225, 8, 1036, 11, 10000, 40000)
  assert.ok(worstAfter(r, 10000, 120) <= 1000, `off by ${Math.round(worstAfter(r, 10000, 120))}`)
  const opposite = orbitFight(225, 8, 1036, 11, 21100, 21100, [1, -1])
  assert.ok(worstAfter(opposite, 21100, 0) <= 1000, `off by ${Math.round(worstAfter(opposite, 21100, 0))}`)
})

test('orbit: a mirror pair turning the same way circles at full transversal; opposite senses fly side by side', () => {
  const same = orbitFight(1200, 3, 1200, 3, 10000)
  const last = same.series.at(-1)
  assert.ok(worstAfter(same, 10000, 30) <= 1000, `off by ${Math.round(worstAfter(same, 10000, 30))}`)
  assert.ok(last.transversal > 2 * 1200 * 0.9, `transversal ${Math.round(last.transversal)}`)
  const parallel = orbitFight(1200, 3, 1200, 3, 10000, 10000, [1, -1]).series.at(-1)
  close(parallel.transversal, 0, 1)
  close(parallel.distance, 10000, 1)
})

test('orbit: a web mid-way does not throw it off', () => {
  const web = { index: 1, typeId: 1, t: { kind: 'web', strength: -60, range: 30000, falloff: 0 } }
  const r = runTimeline(
    ship({ hull: layer(1e9), tactical: [web], modules: [{ index: 1, need: 0, cycle: 5 }], off: { maxVelocity: 225, signature: 100, alignSec: 8 } }),
    craft(1036, 11),
    orders({ behavior: 'orbit', range: 21100, speed: 225, heading: 90 }),
    orders({ behavior: 'orbit', range: 21100, speed: 1036, heading: 90 }),
    21100
  )
  assert.ok(worstAfter(r, 21100, 0) <= 1000, `off by ${Math.round(worstAfter(r, 21100, 0))}`)
})

// ---------- How much of a side's firepower sat idle, and when a win leans on that

test('the idle share: how much of the paper damage was out of reach, and the average dealt', () => {
  const missile = gun({ kind: 'missile', dps: 300, damage: [300, 0, 0, 0], optimal: 5000, missileVelocity: 1000, explosionRadius: 1, explosionVelocity: 1e6 })
  const drone = gun({ kind: 'drone', dps: 100, damage: [100, 0, 0, 0], speed: 2000 })
  const r = run(ship({ weapons: [missile, drone], hull: layer(1e6) }), ship({ hull: layer(1e7) }), {}, {}, 20000)
  close(r.a.idle, 0.75, 0.01)
  const near = run(ship({ weapons: [missile, drone], hull: layer(1e6) }), ship({ hull: layer(1e7) }), {}, {}, 2000)
  close(near.a.idle, 0, 0.001)
  assert.ok(near.a.averageDps > 300)
})

test('a win leans on the opponent staying away only when it wins and they sit idle', () => {
  const tl = (winner, idle) => ({ winner, b: { idle } })
  assert.equal(dependsOnStayingAway(tl('a', 0.84)), true)
  assert.equal(dependsOnStayingAway(tl('a', 0.1)), false)
  assert.equal(dependsOnStayingAway(tl('b', 0.84)), false)
  assert.equal(dependsOnStayingAway(tl(null, 0.84)), true)
})

test('orbit: too tight for the ship to turn, it swings wider than asked but stays near, as in the game', () => {
  // Turning radius is speed × inertia: 2500 m/s with a 2 s align can't hold 2.5 km.
  const r = orbitFight(2500, 2, 2500, 2, 2500)
  const far = Math.max(...r.series.map((p) => p.distance))
  assert.ok(far < 15000, `drifted to ${Math.round(far)}`)
})

test('orbit: a fast ship in a tight orbit does not pull itself into the target', () => {
  // As the engine gives a Cyclone Fleet Issue: 1070 m/s, an align of about 10 s, against one the same or slower.
  for (const [va, aa] of [[1070, 10], [225, 8], [150, 16]]) {
    for (const range of [2500, 5000, 10000]) {
      const r = orbitFight(va, aa, 1070, 10, range)
      assert.ok(worstAfter(r, range, 0) <= 1000, `${va}@${range} off by ${Math.round(worstAfter(r, range, 0))}`)
    }
  }
})

test('approach: a heavy ship runs at full speed and brakes only when it must', () => {
  // A battlecruiser under a 100MN afterburner: 1070 m/s, an align of 56 s (τ ≈ 40 s).
  const heavy = (behavior) =>
    runTimeline(
      ship({ hull: layer(1e9) }),
      craft(1070, 56),
      orders(),
      orders({ behavior, range: 1000, speed: 1070 }),
      40000
    )
  for (const behavior of ['approach', 'keep']) {
    const r = heavy(behavior)
    const at = (t) => r.series.find((p) => p.t >= t)
    // v = V(1 − e^(−t/τ)) while it accelerates: 20 s gives about 39% of top speed.
    close(at(20).b.v, 1070 * (1 - Math.exp(-20 / (56 / Math.log(4)))), 30)
    // And it gets there and stops.
    close(r.series.at(-1).distance, 1000, 1000)
    assert.ok(r.series.at(-1).b.v < 50, `still ${r.series.at(-1).b.v}`)
  }
})

test('approach: closes on a slower ship running away at its top speed difference', () => {
  const r = runTimeline(craft(225, 8), craft(1070, 11), orders({ behavior: 'flee', speed: 225 }), orders({ behavior: 'approach', range: 1000, speed: 1070 }), 21000)
  // 845 m/s of closing: well inside 40 s from 21 km, then matches its speed.
  close(r.series.find((p) => p.t >= 60).distance, 1000, 1000)
  close(r.series.find((p) => p.t >= 120).b.v, 225, 20)
})

test('the replay: every point knows where the ships were, and it agrees with the distance', () => {
  const r = runTimeline(craft(300, 5), craft(1000, 8), orders({ behavior: 'orbit', range: 8000, speed: 300 }), orders({ behavior: 'orbit', range: 8000, speed: 1000 }), 8000)
  assert.ok(r.series.length > 10)
  for (const p of r.series) close(Math.hypot(p.pos.bx - p.pos.ax, p.pos.by - p.pos.ay), p.distance, 1e-6)
  // They do move.
  const first = r.series[0].pos
  const last = r.series.at(-1).pos
  assert.ok(Math.hypot(last.bx - first.bx, last.by - first.by) > 100)
})

test('the replay: a moment between two points is in between them', () => {
  const series = [
    { t: 0, distance: 1000, transversal: 0, pos: { ax: 0, ay: 0, bx: 1000, by: 0 }, a: { s: 1, a: 1, h: 1, c: 1, v: 0, dealt: 0 }, b: { s: 1, a: 1, h: 1, c: 1, v: 0, dealt: 7 } },
    { t: 2, distance: 3000, transversal: 0, pos: { ax: 100, ay: 0, bx: 3100, by: 0 }, a: { s: 0, a: 1, h: 1, c: 0.5, v: 10, dealt: 5 }, b: { s: 1, a: 1, h: 1, c: 1, v: 0, dealt: 9 } }
  ]
  const m = frameAt(series, 1)
  close(m.distance, 2000)
  close(m.pos.ax, 50)
  close(m.a.s, 0.5)
  close(m.a.c, 0.75)
  // Damage is what happened in that second, not a blend.
  assert.equal(m.a.dealt, 5)
  assert.equal(frameAt(series, -5).t, 0)
  assert.equal(frameAt(series, 99).t, 2)
  assert.equal(frameAt([series[0]], 1).t, 0)
})

// ---------- Assault damage control

// Hull resonance ×0.25 while it runs: 75% less damage on the hull, for 5 s, then 100 s before it can go again.
const adc = (o = {}) => ({ index: 9, need: 10, duration: 5, delay: 100, mult: { shield: [1, 1, 1, 1], armor: [1, 1, 1, 1], hull: [0.25, 0.25, 0.25, 0.25] }, ...o })

test('assault damage control: off at first, on once half the ship is gone, only for its duration', () => {
  // 10 a second into a 100 HP hull: dead after ten volleys without it.
  const plain = run(ship({ weapons: [gun()] }), ship())
  assert.equal(plain.b.dead, 9)
  const r = run(ship({ weapons: [gun()] }), ship({ adc: adc() }))
  const on = r.events.filter((e) => e.kind === 'adcOn')
  assert.equal(on.length, 1)
  assert.equal(r.events.find((e) => e.kind === 'adcOn').side, 'b')
  // Half gone after the volley at 4 s; on from the next step, five volleys at a quarter, then full damage again.
  close(on[0].t, 4.2, 1e-6)
  assert.equal(r.b.dead, 13)
})

test('assault damage control: not a resist for the whole fight', () => {
  // A long fight: it can only have run once in 100 s, so the ship falls about as fast as without it.
  const tough = ship({ hull: layer(1000) })
  const plain = run(ship({ weapons: [gun()] }), tough)
  const r = run(ship({ weapons: [gun()] }), { ...tough, adc: adc() })
  // Five volleys at a quarter: 37.5 saved, four more volleys to make it up.
  close(r.b.dead - plain.b.dead, 4, 0.5)
  assert.equal(r.events.filter((e) => e.kind === 'adcOn').length, 1)
})

test('assault damage control: without capacitor it does not start', () => {
  const r = run(ship({ weapons: [gun()] }), ship({ capacity: 5, adc: adc() }))
  assert.equal(r.events.some((e) => e.kind === 'adcOn'), false)
  assert.equal(r.b.dead, 9)
})

// ---------- Empty layers, as in the game

test('a repairer keeps cycling on an emptied layer and puts HP back on it', () => {
  // A 60-HP volley every 10 s against 50 armor: emptied at 0, then the repairer (20 per 2 s, landing at the end)
  // fills it again long before the next volley.
  const tank = ship({ armor: layer(50), hull: layer(1000), repairers: [{ index: 1, layer: 'armor', amount: 20, cycle: 2, need: 0 }] })
  const r = run(ship({ weapons: [gun({ damage: [60, 0, 0, 0], cycle: 10 })] }), tank, {}, {}, 1000)
  const at9 = r.series.find((p) => Math.abs(p.t - 9) < 0.11)
  assert.ok(at9.b.a > 0.99, `armor at 9 s: ${at9.b.a}`)
})

test('an emptied shield recharges by itself, as the capacitor does', () => {
  // One 60-HP volley empties a 50-HP shield; nothing else hits it for 100 s.
  const r = run(ship({ weapons: [gun({ damage: [60, 0, 0, 0], cycle: 1000 })] }), ship({ shield: layer(50), shieldRechargeSec: 20, hull: layer(1000) }))
  const last = r.series[r.series.length - 1]
  assert.ok(last.b.s > 0.9, `shield at the end: ${last.b.s}`)
})

// ---------- Found by the pilot review: volleys, locks, drones, an empty capacitor

const walker = { maxVelocity: 200, signature: 100, alignSec: 0.1 }
const hullAt = (r, t) => r.series.find((p) => p.t >= t - 1e-9).b.h

test('a weapon that waited for its target fires once when the target comes into reach, not twice', () => {
  // 100 damage every 10 s, in reach only inside 5 km; the ship starts at 6 km and closes at 200 m/s.
  const a = ship({ weapons: [gun({ damage: [100, 0, 0, 0], cycle: 10, optimal: 5000 })], off: walker })
  const r = run(a, ship({ hull: layer(1000) }), { behavior: 'approach', range: 1000, speed: 200 }, {}, 6000)
  const entered = r.series.find((p) => p.b.h < 1).t
  close(hullAt(r, entered + 5), 1 - (100 * FULL) / 1000, 1e-6)
})

test('a cycle that is no multiple of the simulation step keeps its pace', () => {
  // 3.7 s: volleys at 0, 3.7, … 37 are eleven; rounding each cycle up to the step would make ten.
  const r = run(ship({ weapons: [gun({ damage: [10, 0, 0, 0], cycle: 3.7 })] }), ship({ hull: layer(10000) }))
  close(hullAt(r, 37.6), 1 - (11 * 10 * FULL) / 10000, 1e-6)
})

test('the time to lock is the game formula', () => {
  close(lockTime(100, 100), 40000 / (100 * Math.asinh(100) ** 2), 1e-9)
  assert.equal(lockTime(100, 0), Infinity)
})

test('nothing fires before the lock is done, and the lock is marked', () => {
  // 14.25 s for scan resolution 100 on signature 100.
  const a = ship({ weapons: [gun()], lock: { range: 100000, scanResolution: 100 } })
  const r = run(a, ship({ hull: layer(10000), off: still }))
  assert.equal(hullAt(r, 14), 1)
  assert.ok(hullAt(r, 16) < 1)
  const locked = r.events.find((e) => e.kind === 'locked')
  assert.ok(locked && locked.t > 14 && locked.t < 15, JSON.stringify(locked))
})

test('beyond targeting range the guns stay silent, whatever their reach', () => {
  const a = ship({ weapons: [gun()], lock: { range: 5000, scanResolution: 1000 } })
  const r = run(a, ship({ hull: layer(100) }), {}, {}, 10000)
  assert.equal(r.b.dead, null)
  assert.equal(r.a.dealt, 0)
  assert.ok(r.events.some((e) => e.kind === 'lockLost'))
})

test('webs need a lock too', () => {
  const web = { index: 7, typeId: 1, t: { kind: 'web', strength: -60, range: 20000, falloff: 0 } }
  const a = ship({ lock: { range: 100000, scanResolution: 1 }, modules: [{ index: 7, need: 0, cycle: 5 }], tactical: [web] })
  const fast = { maxVelocity: 1000, signature: 100, alignSec: 0.1 }
  const r = run(a, ship({ off: fast }), {}, { behavior: 'free', heading: 90, speed: 1000 }, 10000)
  // Far from locked at 5 s (scan resolution 1): the target still flies at full speed.
  assert.ok(r.series.find((p) => p.t >= 5).b.v > 950)
})

test('drones can only be sent inside drone control range', () => {
  const drone = gun({ kind: 'drone', speed: 2000, optimal: 0, falloff: 0 })
  const far = run(ship({ weapons: [drone], droneControlRange: 20000 }), ship({ hull: layer(100) }), {}, {}, 30000)
  assert.equal(far.a.dealt, 0)
  const near = run(ship({ weapons: [drone], droneControlRange: 20000 }), ship({ hull: layer(100) }), {}, {}, 10000)
  assert.ok(near.b.dead !== null)
  // 10 km at 2000 m/s: five seconds of flight before the first bite.
  assert.equal(hullAt(near, 4), 1)
})

test('drones already sent keep chasing a target that leaves control range', () => {
  const drone = gun({ kind: 'drone', speed: 5000, optimal: 0, falloff: 0 })
  const away = { maxVelocity: 3000, signature: 100, alignSec: 0.1 }
  const r = run(ship({ weapons: [drone], droneControlRange: 20000 }), ship({ hull: layer(100), off: away }), {}, { behavior: 'flee', speed: 3000 }, 10000)
  assert.ok(r.b.dead !== null)
})

test('out of capacitor, active hardeners stop and the resists go', () => {
  // Armor takes 10 a second. The hardener halves it while it runs: 100 GJ pays for one 10-s cycle only.
  const tank = ship({
    armor: layer(1000),
    capacity: 100,
    modules: [{ index: 3, need: 100, cycle: 10 }],
    hardeners: { indexes: [3], mult: { shield: [1, 1, 1, 1], armor: [2, 2, 2, 2], hull: [1, 1, 1, 1] } }
  })
  tank.armor.resist = [0.5, 0.5, 0.5, 0.5]
  const r = run(ship({ weapons: [gun()] }), tank)
  const per = (from, to) => r.series.find((p) => p.t >= from - 1e-9).b.a - r.series.find((p) => p.t >= to - 1e-9).b.a
  close(per(2, 8), (6 * 5 * FULL) / 1000, 1e-6)
  close(per(12, 18), (6 * 10 * FULL) / 1000, 1e-6)
  assert.ok(r.events.some((e) => e.kind === 'capEmpty'))
})

test('a capacitor booster runs out of charges, reloads, and is not fired into a full capacitor', () => {
  const booster = { index: 4, need: -50, cycle: 10, shots: 2, reloadSec: 100 }
  const drain = { index: 5, need: 20, cycle: 5 }
  const a = ship({ capacity: 100, modules: [booster, drain] })
  const r = run(a, ship({ weapons: [gun({ damage: [0.1, 0, 0, 0] })], hull: layer(1e5) }))
  const reload = r.events.find((e) => e.kind === 'capBoosterReload')
  assert.ok(reload && reload.side === 'a', JSON.stringify(r.events.slice(0, 5)))
  assert.ok(reload.t > 5, 'not spent on a full capacitor at the start')
})

// 2026-11-21, the pilot: overheating and burnout in the simulator.
const heatSpec = (hp = 40) => ({
  generation: 1,
  racks: { hi: { dissipation: 0.01, attenuation: 0.5 }, med: { dissipation: 0.01, attenuation: 0.5 }, lo: { dissipation: 0.01, attenuation: 0.5 } },
  slots: 1,
  modules: [{ index: 0, rack: 'hi', pos: 0, hp, absorb: 0.02, damage: 5 }],
  hot: { weapons: { 0: gun({ dps: 11.5, volley: 11.5, damage: [11.5, 0, 0, 0] }) }, repairers: {}, modules: {}, tactical: {} }
})

test('an overheated gun hits harder until it burns out, then stops', () => {
  const target = ship({ hull: layer(1e6) })
  const cold = run(ship({ weapons: [gun()], heat: heatSpec() }), target, { heat: 'off' })
  const hot = run(ship({ weapons: [gun()], heat: heatSpec() }), target, { heat: 'burn' })
  const burn = hot.events.find((e) => e.kind === 'burnout')
  assert.ok(burn && burn.side === 'a' && burn.index === 0, 'the gun burns out')
  // Until then it outdamages the cold gun; afterwards it is silent.
  const before = (tl) => tl.series.filter((p) => p.t <= burn.t).reduce((s, p) => s + p.a.dealt, 0)
  assert.ok(before(hot) > before(cold) * 1.1, `${before(hot)} > ${before(cold)}`)
  assert.equal(hot.series.filter((p) => p.t > burn.t + 1).reduce((s, p) => s + p.a.dealt, 0), 0)
  assert.equal(hot.a.heat.modules[0].burnt, burn.t)
  assert.equal(cold.a.heat, undefined)
})

test('safe heat stops overheating before the gun burns and keeps shooting', () => {
  const target = ship({ hull: layer(1e6) })
  const tl = run(ship({ weapons: [gun()], heat: heatSpec() }), target, { heat: 'safe' })
  assert.equal(tl.events.filter((e) => e.kind === 'burnout').length, 0)
  assert.ok(tl.events.some((e) => e.kind === 'heatOff'))
  assert.ok(tl.a.heat.modules[0].damage < 40)
  assert.ok(tl.series.at(-1).a.dealt > 0)
})

// ---------- Weapon disruption (forum report, 2026-11-28: "the tracking disruptor is not working in the combat sim")

// Tracking Disruptor II with an optimal range script, and one with a tracking script (values as the engine gives them).
const tdRange = { typeId: 2109, t: { kind: 'td', range: 36000, falloff: 72000, bonuses: { range: -30, falloff: -30, tracking: 0 } } }
const tdTrack = { typeId: 2109, t: { kind: 'td', range: 36000, falloff: 72000, bonuses: { range: 0, falloff: 0, tracking: -30 } } }
const gd = { typeId: 37544, t: { kind: 'gd', range: 36000, falloff: 72000, bonuses: { velocity: -30, flightTime: -30, explosionVelocity: 0, explosionRadius: 0 } } }

test('a tracking disruptor cuts a turret’s range or tracking, stacked, by falloff and resistance', () => {
  const w = gun({ optimal: 10000, falloff: 5000, tracking: 0.1 })
  const r = disrupted(w, [tdRange], 1000, 1)
  close(r.optimal, 7000)
  close(r.falloff, 3500)
  close(r.tracking, 0.1)
  // Two scripted for tracking: the second one penalised.
  close(disrupted(w, [tdTrack, tdTrack], 1000, 1).tracking, 0.1 * 0.7 * (1 - 0.3 * Math.exp(-((1 / 2.67) ** 2))))
  // One falloff out: half the strength.
  close(disrupted(w, [tdRange], 36000 + 72000, 1).optimal, 10000 * (1 - 0.3 * 0.5))
  // Out of reach, or a hull that resists all of it: nothing.
  close(disrupted(w, [tdRange], 10e6, 1).optimal, 10000)
  close(disrupted(w, [tdRange], 1000, 0).optimal, 10000)
  // It works on turrets only: missiles and drones keep theirs.
  const m = { ...gun({ kind: 'missile', optimal: 50000 }), missileVelocity: 5000 }
  close(disrupted(m, [tdRange], 1000, 1).optimal, 50000)
})

test('a guidance disruptor shortens missile flight and slows its explosion, not turrets', () => {
  const m = { ...gun({ kind: 'missile', optimal: 50000 }), missileVelocity: 5000, explosionVelocity: 100, explosionRadius: 50 }
  const r = disrupted(m, [gd], 1000, 1)
  close(r.missileVelocity, 3500)
  close(r.optimal, 50000 * 0.7 * 0.7)
  const gdAoe = { typeId: 37544, t: { kind: 'gd', range: 36000, falloff: 72000, bonuses: { velocity: 0, flightTime: 0, explosionVelocity: -30, explosionRadius: 30 } } }
  const a = disrupted(m, [gdAoe], 1000, 1)
  close(a.explosionVelocity, 70)
  close(a.explosionRadius, 65)
  close(disrupted(gun({ optimal: 10000 }), [gd], 1000, 1).optimal, 10000)
})

test('in the fight, a disruptor on the other ship takes a gunboat out of its range', () => {
  // A gun with 10 km optimal and 1 km falloff shooting at 12 km: at two falloffs it lands little, cut to 7 km it lands nothing.
  const shooter = ship({ weapons: [gun({ optimal: 10000, falloff: 1000 })] })
  const free = run(shooter, ship({ hull: layer(1e6) }), {}, {}, 11000)
  const jammed = run(shooter, ship({ hull: layer(1e6), tactical: [{ ...tdRange, index: 0 }] }), {}, {}, 11000)
  const dealt = (tl) => tl.a.dealt
  assert.ok(dealt(free) > 0, 'without the disruptor the gun hits')
  assert.equal(dealt(jammed), 0)
  // Switched off (no e-war used), it no longer counts.
  const off = run(shooter, ship({ hull: layer(1e6), tactical: [{ ...tdRange, index: 0 }] }), {}, { useEwar: false }, 11000)
  close(dealt(off), dealt(free))
})

// ---------- Sensor dampeners and missile flight

// Sensor Dampener II with a targeting range script, and one with a scan resolution script.
const dampRange = { typeId: 1969, t: { kind: 'damp', range: 30000, falloff: 60000, bonuses: { lockRange: -30, scanResolution: 0 } } }
const dampScan = { typeId: 1969, t: { kind: 'damp', range: 30000, falloff: 60000, bonuses: { lockRange: 0, scanResolution: -30 } } }

test('a sensor dampener cuts targeting range or scan resolution, stacked, by falloff and resistance', () => {
  const lock = { range: 50000, scanResolution: 400 }
  close(dampened(lock, [dampRange], 1000, 1).range, 35000)
  close(dampened(lock, [dampRange], 1000, 1).scanResolution, 400)
  close(dampened(lock, [dampScan, dampScan], 1000, 1).scanResolution, 400 * 0.7 * (1 - 0.3 * Math.exp(-((1 / 2.67) ** 2))))
  close(dampened(lock, [dampRange], 30000 + 60000, 1).range, 50000 * (1 - 0.3 * 0.5))
  close(dampened(lock, [dampRange], 1000, 0).range, 50000)
  assert.equal(dampened(undefined, [dampRange], 1000, 1), undefined)
})

test('in the fight, a dampened ship can’t lock what it could, and a slower scan locks later', () => {
  // Lock range 20 km at 18 km: fine; damped to 14 km, no lock, no shot.
  const shooter = ship({ weapons: [gun()], lock: { range: 20000, scanResolution: 400 } })
  const target = (o = {}) => ship({ hull: layer(1e6), off: { maxVelocity: 0, signature: 100, alignSec: 1 }, ...o })
  const free = run(shooter, target(), {}, {}, 18000)
  const damped = run(shooter, target({ tactical: [{ ...dampRange, index: 0 }] }), {}, {}, 18000)
  assert.ok(free.a.dealt > 0)
  assert.equal(damped.a.dealt, 0)
  // Scan resolution cut by 30%: the lock takes 1/0.7 as long.
  const lockedAt = (tl) => tl.events.find((e) => e.side === 'a' && e.kind === 'locked').t
  const slow = run(shooter, target({ tactical: [{ ...dampScan, index: 0 }] }), {}, {}, 5000)
  const fast = run(shooter, target(), {}, {}, 5000)
  assert.ok(lockedAt(slow) > lockedAt(fast) * 1.3, `${lockedAt(slow)} vs ${lockedAt(fast)}`)
})

test('missiles fly: their damage lands after the flight, a gun’s at once', () => {
  // The same volley from 10 km: a gun kills a 100 HP hull at once, a 1000 m/s missile ten seconds later.
  const missile = gun({ kind: 'missile', optimal: 50000, missileVelocity: 1000, explosionRadius: 0, explosionVelocity: 0, damage: [100, 0, 0, 0] })
  const target = () => ship({ hull: layer(100), off: { maxVelocity: 0, signature: 100, alignSec: 1 } })
  const byGun = run(ship({ weapons: [gun({ damage: [100, 0, 0, 0] })] }), target(), {}, {}, 10000)
  const byMissile = run(ship({ weapons: [missile] }), target(), {}, {}, 10000)
  assert.ok(byGun.b.dead !== null && byGun.b.dead < 0.5)
  close(byMissile.b.dead, 10, 0.21)
  assert.equal(byMissile.winner, 'a')
})

test('missiles in the air outlive their ship: a launcher killed by a gun still takes the gunner with it', () => {
  // A's 1000 m/s missile leaves at once and needs ten seconds for 10 km; B's gun kills A after its first cycle.
  const missile = gun({ kind: 'missile', optimal: 50000, missileVelocity: 1000, explosionRadius: 0, explosionVelocity: 0, damage: [100, 0, 0, 0], cycle: 100 })
  const r = run(ship({ weapons: [missile], hull: layer(10) }), ship({ weapons: [gun({ damage: [10, 0, 0, 0] })], hull: layer(100) }), {}, {}, 10000)
  assert.equal(r.winner, 'both')
  close(r.a.dead, 0, 0.21)
  close(r.b.dead, 10, 0.21)
  close(r.end, r.b.dead)
  assert.ok(r.events.some((e) => e.kind === 'dead' && e.side === 'b'))
  // Without the missile's damage being enough, the gunner lives and wins.
  const weak = run(ship({ weapons: [{ ...missile, damage: [50, 0, 0, 0] }], hull: layer(10) }), ship({ weapons: [gun({ damage: [10, 0, 0, 0] })], hull: layer(100) }), {}, {}, 10000)
  assert.equal(weak.winner, 'b')
  close(weak.a.dealt, 50, 1e-6)
})

test('e-war needs a lock: a ship still locking can’t damp, web or disrupt yet', () => {
  // The dampening ship locks slowly (scan resolution 10 mm); the other one locks in a few seconds, undamped.
  const target = ship({ hull: layer(1e6), lock: { range: 1e6, scanResolution: 10 }, tactical: [{ ...dampScan, index: 0 }], modules: [{ index: 0, need: 0, cycle: 5 }] })
  const shooter = ship({ weapons: [gun()], lock: { range: 1e6, scanResolution: 400 } })
  const free = run(shooter, ship({ hull: layer(1e6) }), {}, {}, 5000)
  const tl = run(shooter, target, {}, {}, 5000)
  const lockedAt = (x) => x.events.find((e) => e.side === 'a' && e.kind === 'locked').t
  close(lockedAt(tl), lockedAt(free), 0.21)
})

// ---------- What the replay shows: modules at work and drones in space (forum request, 2026-11-29)

test('the replay knows which modules work each second: guns while they fire, the propulsion while it runs', () => {
  const r = run(ship({ weapons: [gun({ moduleIndex: 3 })] }), ship({ hull: layer(1e6) }), {}, {}, 1000)
  assert.ok(r.series[2].a.on.includes(3))
  // Out of reach the gun holds fire, and it isn't shown working.
  const far = run(ship({ weapons: [gun({ moduleIndex: 3, optimal: 1000, falloff: 0 })] }), ship({ hull: layer(1e6) }), {}, {}, 50_000)
  assert.ok(!far.series[2].a.on.includes(3))
})

test('modules that draw on the capacitor show as working only while paid for', () => {
  // A hardener-like module needing 50 GJ every second from 100 GJ, no recharge: two cycles, then off.
  const r = run(ship({ modules: [{ index: 5, need: 50, cycle: 1 }] }), ship({ hull: layer(1e6) }), {}, {}, 1000)
  assert.ok(r.series[0].a.on.includes(5))
  assert.ok(!r.series.at(-1).a.on.includes(5))
})

test('drones: in the bay until sent, then on their way, then at the target; sentries deploy immediately', () => {
  const drone = gun({ kind: 'drone', typeId: 2488, count: 5, speed: 1000, optimal: 0, falloff: 0 })
  const r = run(ship({ weapons: [drone] }), ship({ hull: layer(1e6) }), {}, {}, 5000)
  const at = (t) => r.series.find((p) => p.t >= t).a.dr[0]
  assert.equal(at(0)[0], 2488)
  assert.equal(at(0)[1], 5)
  // 5 km at 1 km/s: about half way at 2.5 s, there after 5 s.
  const mid = at(2.6)[2]
  assert.ok(mid > 0.3 && mid < 0.7, `half way: ${mid}`)
  assert.equal(at(6)[2], 1)
  const sentry = gun({ kind: 'drone', typeId: 23561, count: 2, speed: 1e-5 })
  const s = run(ship({ weapons: [sentry] }), ship({ hull: layer(1e6) }), {}, {}, 5000)
  assert.equal(s.series[1].a.dr[0][3], 1)
})

test('a destroyed ship shows nothing at work', () => {
  const r = run(ship({ weapons: [gun({ moduleIndex: 1, damage: [1000, 0, 0, 0] })] }), ship({ hull: layer(100), weapons: [gun({ moduleIndex: 2 })] }), {}, {}, 1000)
  assert.deepEqual(r.series.at(-1).b.on, [])
})

test('recentDps: the damage landing lately, not since the start', () => {
  const side = (dealt) => ({ s: 1, a: 1, h: 1, c: 1, v: 0, dealt })
  // 100 a second for 10 s out of reach (nothing), then 300 a second once in reach.
  const series = Array.from({ length: 41 }, (_, t) => ({ t, distance: 0, transversal: 0, pos: { ax: 0, ay: 0, bx: 0, by: 0 }, a: side(t === 0 ? 0 : t <= 10 ? 0 : 300), b: side(t === 0 ? 0 : 50) }))
  assert.equal(recentDps(series, 0, 'a'), 0)
  close(recentDps(series, 10, 'a'), 0)
  close(recentDps(series, 40, 'a'), 300)
  close(recentDps(series, 20, 'a'), 150) // 10 s of nothing and 10 s of 300 in the last 20
  close(recentDps(series, 5, 'b'), 50) // early: as long as the fight so far
  close(recentDps(series, 40, 'a', 5), 300)
})

// Timing invariants for the deterministic 0.2 s integrator.
test('the first sample has no travel, heat or free recharge, and alignment follows the exact curve', () => {
  const a = { ...craft(100, 10), capRechargeSec: 10, weapons: [gun({ need: 50 })], heat: heatSpec() }
  a.heat.hot.weapons[0].need = 50
  const r = run(a, craft(0, 1), { behavior: 'flee', speed: 100, heat: 'burn' })
  const first = r.series[0]
  close(first.distance, 1000)
  close(first.a.v, 0)
  close(first.a.c, 0.5)
  close(first.a.heat, 0)
  close(r.series[10].a.v, 75)
  close(r.series[10].distance, 1000 + 100 * (10 - 0.75 * 10 / Math.log(4)))
})

test('mirror orbits conserve the midpoint', () => {
  const r = orbitFight(400, 5, 400, 5, 5000, 7500, [1, 1])
  assert.ok(r.series.at(-1).transversal > 500)
  for (const { pos, a, b } of r.series) {
    close(pos.ax + pos.bx, 7500)
    close(pos.ay + pos.by, 0)
    close(a.v, b.v)
  }
})

test('burnout ends the paid cycle before a new shot can be charged or fired', () => {
  const heat = heatSpec(0.01)
  heat.hot.weapons[0].need = 10
  const r = run(ship({ weapons: [gun()], heat }), craft(0, 1), { heat: 'burn' })
  close(r.a.heat.modules[0].burnt, 1)
  close(r.a.dealt, 11.5 * FULL)
  close(r.a.left.c, 0.9)
})

test('reload follows the last cycle, the rack cools, and the replay marks the slot idle', () => {
  const r = run(ship({ weapons: [gun({ shots: 2, reloadSec: 5 })], heat: heatSpec() }), ship({ hull: layer(40) }), { heat: 'burn' })
  close(r.events.find(e => e.kind === 'reload').t, 2)
  assert.deepEqual(r.series[3].a.on, [])
  assert.ok(r.series[5].a.heat < r.series[2].a.heat)
  assert.deepEqual(r.series[7].a.on, [0])
})

const chase = (w, heading = 0, hp = 5) => run(ship({ weapons: [gun({ cycle: 1000, ...w })] }),
  { ...craft(500, 0.1), hull: layer(hp) }, {}, { behavior: 'free', heading, speed: 500 }, 5000)
const traveling = { kind: 'missile', optimal: 20000, missileVelocity: 1000 }

test('a missile chases or meets a moving target and can run out of flight time', () => {
  close(chase(traveling).b.dead, 10)
  close(chase(traveling, 180).b.dead, 3.4)
  close(chase({ ...traveling, optimal: 6000 }).a.dealt, 0)
})

test('missile application uses impact speed after acceleration', () => {
  const r = chase({ ...traveling, explosionRadius: 100, explosionVelocity: 125, drf: 1 }, 0, 100)
  close(r.a.dealt, 2.5)
})

test('drone groups chase in world space, sentries stay at deployment', () => {
  const r = chase({ kind: 'drone', speed: 1000 })
  close(r.b.dead, 10)
  close(frameAt(r.series, 2.5).a.dronePos[0].x, 2500)
  const sentry = gun({ kind: 'drone', speed: 0, optimal: 1100, tracking: 0.01 })
  const s = run({ ...craft(1000, 0.1), weapons: [sentry] }, ship(), { behavior: 'free', heading: 90, speed: 1000 })
  close(s.b.dead, 9)
  close(s.series[5].a.dronePos[0].y, 0)
})

const drainShip = (effect, need = 0, capacity = 100) => ship({
  capacity, tactical: [{ index: 0, typeId: 1, t: { kind: 'neut', amount: 80, range: 1e4, falloff: 0, cycle: 10, ...effect } }],
  modules: [{ index: 0, need, cycle: 10 }]
})

test('both neutralizers debit their activation before either one drains', () => {
  const p = run(drainShip({}, 50), drainShip({}, 50)).series[0]
  close(p.a.c, 0)
  close(p.b.c, 0)
})

test('capital neutralizers scale with signature and resistance', () => {
  const p = run(drainShip({ sigRes: 8000 }), ship({ neutResist: 0.5 })).series[0]
  close(p.b.c, 0.995)
})

test('ordinary nosferatu compares GJ, with an override for bonused hulls', () => {
  const small = drainShip({ kind: 'nos', amount: 10 }, 20)
  const big = ship({ capacity: 1000, modules: [{ index: 1, need: 800, cycle: 10 }] })
  const p = run(small, big).series[0]
  close(p.a.c, 0.9)
  close(p.b.c, 0.19)
  close(run(drainShip({ kind: 'nos' }, 20, 1000), ship()).series[0].b.c, 1)
  close(run(drainShip({ kind: 'nos', nosOverride: true }, 20, 1000), ship()).series[0].b.c, 0.2)
})

test('a partial last flight step does not give the target a full extra tick to escape', () => {
  // The target lags uniform travel by 50 m, so they meet at 9.90 s between 9.8 and 10.0.
  close(chase({ ...traveling, optimal: 9920 }).b.dead, 10)
  close(chase({ ...traveling, optimal: 9880 }).a.dealt, 0)
})

test('the final repair and capacitor injection finish cycling before reload', () => {
  const b = ship({
    shield: layer(100), modules: [{ index: 2, cycle: 1, need: -50, shots: 1, reloadSec: 60 }],
    repairers: [{ index: 1, layer: 'shield', amount: 10, cycle: 1, need: 50, shots: 1, reloadSec: 60 }]
  })
  const tl = run(ship({ weapons: [gun()] }), b)
  // First damage at 0, boost at 0.2, space for injection at 0.4. Both cycles take 1 s.
  close(tl.events.find(e => e.kind === 'repReload').t, 1.2)
  close(tl.events.find(e => e.kind === 'capBoosterReload').t, 1.4)
  assert.deepEqual(tl.series[0].b.on, [])
  assert.deepEqual(tl.series[3].b.on, [])
})

test('simultaneous Nosferatu modules cannot transfer the same GJ twice', () => {
  const a = drainShip({ kind: 'nos', nosOverride: true }, 50)
  a.tactical.push({ ...a.tactical[0], index: 1 })
  a.modules.push({ ...a.modules[0], index: 1 })
  const p = run(a, ship({ capacity: 30 })).series[0]
  close(p.a.c, 0.3)
  close(p.b.c, 0)
})

test('recorded volleys share a path, stop on impact and do not drain HP early', () => {
  const weapons = [0, 1].map(moduleIndex => gun({ ...traveling, moduleIndex, cycle: 10 }))
  const args = [ship({ weapons }), ship({ hull: layer(35) }), orders(), orders(), 1400]
  const plain = runTimeline(...args)
  const recorded = runTimeline(...args, true)
  assert.equal(plain.trace, undefined)
  for (const key of ['a', 'b', 'events', 'end', 'winner']) assert.deepEqual(recorded[key], plain[key])
  const { volleys, impacts, dt } = recorded.trace
  assert.equal(volleys.length, 2)
  assert.equal(volleys[0].count, 2)
  close(volleys[0].xy.at(-2), 1400)
  close(impacts[0].t, 1.4)
  close(impacts[0].damage, 20)
  assert.equal(impacts[0].beam, false)
  close(frameAt(recorded.series, 1.39).b.h, 1)
  close(frameAt(recorded.series, 1.4).b.h, 15 / 35)
  close(recentDps(recorded.series, 1.4, 'a'), 20 / 1.4)
  close((volleys[0].xy.length / 2 - 1) * dt, impacts[0].t)
})

test('replay uses exact module states at fractional reload events and normal samples', () => {
  const w = gun({ shots: 1, cycle: 1.4, reloadSec: 2 })
  const r = runTimeline(ship({ weapons: [w] }), ship({ hull: layer(25) }), orders(), orders(), 1000, true)
  assert.deepEqual(frameAt(r.series, 1.39).a.on, [0])
  assert.deepEqual(frameAt(r.series, 1.4).a.on, [])
  assert.deepEqual(frameAt(r.series, 2).a.on, [])
  assert.deepEqual(frameAt(r.series, 3.4).a.on, [0])
  assert.equal(r.trace.impacts[0].beam, true)
  assert.ok(r.series.every((p, i) => !i || p.t > r.series[i - 1].t))
})

test('recorded drone damage never creates a beam from the owner', () => {
  const drone = gun({ kind: 'drone', speed: 2000 })
  const r = runTimeline(ship({ weapons: [drone] }), ship(), orders(), orders(), 1000, true)
  assert.ok(r.trace.impacts.length > 0)
  assert.ok(r.trace.impacts.every(h => !h.beam))
  assert.equal(r.trace.volleys.length, 0)
})

// Drone profiles represent one member. Damage on the fitted weapon is the whole flight.
const flight = (effect, overrides = {}) => gun({
  kind: 'drone', speed: 1000, count: 2, cycle: 1, typeId: 2456,
  dps: effect ? 0 : 20, damage: [effect ? 0 : 20, 0, 0, 0],
  drone: { shield: layer(0), armor: layer(0), hull: layer(10), orbit: 0, cruise: 0, shieldRechargeSec: 0,
    effect: effect && { range: 1500, falloff: 0, ...effect } },
  ...overrides
})
const pulse = (o = {}) => gun({ kind: 'smartbomb', optimal: 500, damage: [12, 0, 0, 0], cycle: 2, need: 5, ...o })
const record = (a, b, d = 3000, oa = {}, ob = {}) => runTimeline(a, b, orders(oa), orders(ob), d, true)

test('a smartbomb triggers on a hostile flight before arrival without a ship lock and spends cap just once', () => {
  const mine = ship({ weapons: [pulse()], lock: { range: 1000, scanResolution: 10 } })
  const other = ship({ weapons: [flight()] })
  for (const flip of [false, true]) {
    const r = flip ? record(other, mine) : record(mine, other)
    const victim = flip ? 'a' : 'b'
    const source = flip ? 'b' : 'a'
    assert.equal(r.trace.pulses.length, 1)
    close(r.trace.pulses[0].t, 2.6)
    assert.equal(r.events.find(e => e.kind === 'droneLost').count, 2)
    close(r[source].left.c, 0.95)
    close(r[source].dealt, 0)
    close(r[victim].dealt, 0)
    assert.equal(frameAt(r.series, 2.6)[victim].dr[0][1], 0)
    assert.deepEqual(frameAt(r.series, 2.6)[victim].droneHp[0], [0, 0])
  }
})

test('a pulse hits friendly deployed drones too, but does not fire for them alone or through an empty capacitor', () => {
  const mixed = ship({ weapons: [pulse(), flight()] })
  const closeFight = record(mixed, ship(), 500)
  assert.equal(closeFight.events.find(e => e.kind === 'droneLost').side, 'a')
  assert.equal(closeFight.series[0].a.dr[0][1], 0)
  close(closeFight.series[0].b.h, 0.88)
  assert.equal(record(mixed, ship(), 3000).trace.pulses.length, 0)
  assert.equal(record({ ...mixed, capacity: 0 }, ship(), 500).trace.pulses.length, 0)
  const inBay = record({ ...mixed, droneControlRange: 100 }, ship(), 500)
  assert.equal(inBay.series[0].a.dr[0][2], -1)
  assert.equal(inBay.series[0].a.dr[0][1], 2)
})

test('drone shield resists and armor absorb repeated pulses separately for each member', () => {
  const w = flight()
  w.drone.shield = layer(5, 0.5)
  w.drone.armor = layer(5)
  const r = record(ship({ weapons: [pulse()] }), ship({ weapons: [w] }))
  for (const hp of frameAt(r.series, 2.6).b.droneHp[0]) close(hp, 13 / 20)
  for (const hp of frameAt(r.series, 4.6).b.droneHp[0]) close(hp, 1 / 20)
  close(r.events.find(e => e.kind === 'droneLost').t, 6.6)
})

test('a grazing pulse can remove one orbiting drone and halve subsequent flight DPS', () => {
  const w = flight(undefined, { speed: 2000 })
  w.drone.orbit = 400
  w.drone.cruise = 400
  const r = record(ship({ weapons: [pulse({ optimal: 1000, cycle: 2 })], hull: layer(500) }),
    ship({ weapons: [w], hull: layer(500) }), 1000)
  // Both drones are inside at t=0. Delay release until after the first pulse.
  assert.equal(r.series[0].b.dr[0][1], 0)
  const friendly = record(ship({ weapons: [pulse({ optimal: 1000, cycle: 2 }), w], lock: { range: 1e5, scanResolution: 10000 }, hull: layer(500) }),
    ship({ hull: layer(500) }), 1000)
  const lost = friendly.events.find(e => e.kind === 'droneLost')
  close(lost.t, 2)
  assert.equal(lost.count, 1)
  assert.equal(frameAt(friendly.series, 2).a.dr[0][1], 1)
  close(friendly.trace.impacts.find(h => h.t > 2).damage, 10 * FULL)
})

test('a sentry outside a pulse stays at its deployment point', () => {
  const r = record(ship({ weapons: [pulse()] }), ship({ weapons: [flight(undefined, { speed: 0 })] }))
  assert.equal(r.trace.pulses.length, 0)
  assert.equal(r.winner, 'b')
})

test('SW projects from the drones and stacks per member with a ship web', () => {
  const sw = flight({ kind: 'web', strength: -10 })
  const web = { index: 1, typeId: 1, t: { kind: 'web', strength: -50, range: 1e6, falloff: 0 } }
  const pilot = ship({ weapons: [sw], tactical: [web] })
  const target = craft(200, 0.1)
  const move = { behavior: 'flee', speed: 200 }
  const r = record(pilot, target, 3000, {}, move)
  const expected = 100 * (1 - 0.1 * Math.exp(-((1 / 2.67) ** 2))) * (1 - 0.1 * Math.exp(-((2 / 2.67) ** 2)))
  close(r.series.at(-1).b.v, expected)
  assert.ok(r.events.find(e => e.kind === 'droneEwar').t >= 1.6)
  const off = record(pilot, target, 3000, { useEwar: false }, move)
  close(off.series.at(-1).b.v, 200)
  assert.equal(off.series[0].a.dr[0][2], -1)
})

test('TP increases missile application at impact, and TD reduces turret reach', () => {
  const missile = gun({ ...traveling, explosionRadius: 200, cycle: 1000 })
  const paint = flight({ kind: 'paint', strength: 50 }, { count: 1 })
  const painted = record(ship({ weapons: [missile, paint] }), ship())
  close(painted.a.dealt, 7.5)
  const td = flight({ kind: 'td', bonuses: { tracking: -50, range: -50, falloff: -50 } })
  const disruption = record(ship({ weapons: [td] }), ship({ weapons: [gun({ optimal: 3500 })] }))
  close(disruption.b.dealt, 20 * FULL)
})

test('SD breaks an existing lock, EV drains only on cycle boundaries and respects resistance', () => {
  const sd = flight({ kind: 'damp', bonuses: { lockRange: -50, scanResolution: -50 } })
  const r = record(ship({ weapons: [sd] }), ship({ lock: { range: 4000, scanResolution: 10000 }, weapons: [gun()] }))
  assert.ok(r.events.some(e => e.kind === 'lockLost' && e.side === 'b'))
  const ev = flight({ kind: 'neut', amount: 10 }, { cycle: 6 })
  const drained = record(ship({ weapons: [ev] }), ship({ neutResist: 0.5 }))
  close(frameAt(drained.series, 1).b.c, 1)
  close(frameAt(drained.series, 2).b.c, 0.9)
  close(frameAt(drained.series, 7).b.c, 0.9)
  close(frameAt(drained.series, 8).b.c, 0.8)
})

test('EC drones combine probabilities, break lock, allow reacquisition and leave deployed drones fighting', () => {
  const ec = flight({ kind: 'ecm', strength: 3, jamSec: 5 }, { cycle: 20 })
  const pilot = ship({ weapons: [ec], hull: layer(1e5) })
  const other = ship({ weapons: [gun(), flight()], sensorStrength: 10, lock: { range: 1e5, scanResolution: 10000 } })
  const r = record(pilot, other)
  const jam = r.events.find(e => e.kind === 'jammed')
  close(jam.chance, 0.51)
  close(jam.t, 1.6)
  close(r.events.find(e => e.kind === 'jamEnd').t, 6.6)
  assert.equal(frameAt(r.series, 3).b.jammed, true)
  assert.ok(r.events.some(e => e.kind === 'locked' && e.t > 6.6))
  assert.ok(r.trace.impacts.some(h => h.t > 4 && h.t < 6 && !h.beam))
  assert.ok(!r.trace.impacts.some(h => h.t > 1.6 && h.t < 6.6 && h.beam))
  assert.deepEqual(record(pilot, other).events, r.events)
  assert.equal(record(pilot, { ...other, ecmResist: 0 }).events.some(e => e.kind === 'jammed'), false)
  // The fight says how much luck is in it: the chance per cycle on the jammed side, none on the other or without ECM.
  close(r.b.ecmChance, 0.51)
  assert.equal(r.a.ecmChance, undefined)
  assert.equal(record(pilot, { ...other, ecmResist: 0 }).b.ecmChance, undefined)
})

test('destroyed EWAR drones stop projecting, and drone control range gates launch', () => {
  const web = flight({ kind: 'web', strength: -50 })
  const bomber = { ...craft(200, 0.1), weapons: [pulse()] }
  const r = record(ship({ weapons: [web] }), bomber, 3000, {}, { behavior: 'flee', speed: 200 })
  assert.ok(r.events.some(e => e.kind === 'droneLost'))
  close(r.series.at(-1).b.v, 200)
  assert.equal(r.series.at(-1).a.droneEffects[0], null)
  const bay = record(ship({ weapons: [web], droneControlRange: 2000 }), ship())
  assert.equal(bay.events.some(e => e.kind === 'droneEwar'), false)
})

test('SD preserves progress when scan resolution changes during a lock', () => {
  const sd = flight({ kind: 'damp', bonuses: { scanResolution: -50 } }, { count: 1 })
  const target = ship({ lock: { range: 10000, scanResolution: 200 } })
  const r = record(ship({ weapons: [sd] }), target)
  const arrival = r.events.find(e => e.kind === 'droneEwar').t
  const expected = arrival + (lockTime(200, 100) - arrival) * 2
  close(r.events.find(e => e.kind === 'locked' && e.side === 'b').t, Math.ceil(expected / 0.2) * 0.2)
})
