// The golden check: reference fits and fights, worked out by the real engine on the real SDE, against the
// figures recorded in tests/golden/expected.json. Any figure that moves is reported: a bug, or an intended
// change (then the expected file is rewritten with --update and the reason goes in the commit).
//
// Bundled and run by tools/check/golden.mjs (the engine's main-process imports are swapped for a file-based SDE).

import { readFileSync, writeFileSync } from 'node:fs'
import { calculate } from '../../src/main/dogma/stats'
import { simulate, explore } from '../../src/main/dogma/combat'
import { summarize } from '../../src/shared/combatCompare'
import type { CombatScenario } from '../../src/shared/combat'
import assert from 'node:assert/strict'
import type { FitSpec, ModuleState, Slot } from '../../src/shared/fit'
import type { SdeDb } from '../../src/shared/sde'
import { db } from './golden-shim'

const ROOT = process.env.CANOPUS_ROOT!
const UPDATE = process.argv.includes('--update')
const EXPECTED = `${ROOT}/tests/golden/expected.json`

// ---------- EFT, the way the app reads it (lib/fitting.tsx fromEft, main/sde fittingCatalog) ----------

const SLOT_EFFECTS: [number, Slot][] = [
  [12, 'hi'],
  [13, 'med'],
  [11, 'lo'],
  [2663, 'rig'],
  [3772, 'sub']
]

function byName(d: SdeDb): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of Object.values(d.types)) {
    const key = t.n[0].toLowerCase()
    if (!m.has(key) || t.pub) m.set(key, t.id)
  }
  return m
}

function parseEft(text: string, d: SdeDb): { fits: FitSpec[]; unknown: string[] } {
  const names = byName(d)
  const unknown: string[] = []
  const fits: FitSpec[] = []
  let fit: FitSpec | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const head = /^\[(.+?),\s*(.+)\]$/.exec(line)
    if (head) {
      const ship = names.get(head[1].toLowerCase())
      if (!ship) unknown.push(head[1])
      fit = { shipTypeId: ship ?? 0, name: head[2], modules: [], drones: [], implants: [], cargo: [] }
      fits.push(fit)
      continue
    }
    if (!fit) continue
    const offline = /\/offline$/i.test(line)
    const clean = line.replace(/\s*\/offline$/i, '')
    const qty = /^(.+?) x(\d+)$/.exec(clean)
    const [modName, chargeName] = (qty ? qty[1] : clean).split(',').map((s) => s.trim())
    const id = names.get(modName.toLowerCase())
    if (!id) {
      unknown.push(modName)
      continue
    }
    const cat = d.groups[d.types[id].g]?.c
    const dogma = d.dogma[id]
    if (cat === 18) {
      fit.drones.push({ typeId: id, count: Number(qty?.[2] ?? 1), active: 0 })
      continue
    }
    if (cat === 20 && dogma?.a[331]) {
      fit.implants.push(id)
      continue
    }
    const slot = cat === 7 || cat === 32 ? SLOT_EFFECTS.find(([e]) => dogma?.e.includes(e))?.[1] : undefined
    if (!slot || qty) {
      fit.cargo!.push({ typeId: id, qty: Number(qty?.[2] ?? 1) })
      continue
    }
    const effects = (dogma?.e ?? []).map((e) => d.effects[e]).filter(Boolean)
    const act = effects.some((e) => (e.cat === 1 || e.cat === 2) && !!e.dur)
    const state: ModuleState = offline ? 'offline' : act ? 'active' : 'online'
    let chargeTypeId: number | undefined
    if (chargeName) {
      chargeTypeId = names.get(chargeName.toLowerCase())
      if (!chargeTypeId) unknown.push(chargeName)
    }
    fit.modules.push({ typeId: id, slot, state, ...(chargeTypeId ? { chargeTypeId } : {}) })
  }
  // Drones out as the bandwidth and the five-drone limit allow, in the order listed (as the app's launchFor).
  for (const f of fits) {
    const bw = d.dogma[f.shipTypeId]?.a[1271] ?? 0
    let left = bw
    let out = 0
    for (const dr of f.drones) {
      const each = d.dogma[dr.typeId]?.a[1272] ?? 0
      const n = Math.max(0, Math.min(dr.count, 5 - out, each > 0 ? Math.floor(left / each + 1e-9) : dr.count))
      dr.active = n
      out += n
      left -= n * each
    }
  }
  return { fits, unknown }
}

// ---------- What is recorded ----------

const r = (v: number | undefined, digits = 2): number | null => (v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(digits)))
const res = (a: number[]) => a.map((x) => r(x * 100, 2))

function fitFigures(spec: FitSpec, level = 5) {
  const s = calculate(db, spec, { mode: 'all5', level })
  if (level === 5 && s.problems.length) throw new Error(spec.name + ' — ' + s.problems.join(', '))
  return {
    problems: s.problems.length,
    cpu: r(s.ship.cpu.used),
    power: r(s.ship.power.used),
    dps: r(s.offense.totalDps),
    dpsReload: r(s.offense.totalDpsReload),
    volley: r(s.offense.totalVolley),
    droneDps: r(s.offense.droneDps),
    weapons: s.offense.weapons.map((w) => ({ kind: w.kind, dps: r(w.dps), optimal: r(w.optimal, 0), falloff: r(w.falloff, 0), tracking: r(w.tracking, 4), er: r(w.explosionRadius), ev: r(w.explosionVelocity) })),
    hp: { shield: r(s.defense.shield.hp), armor: r(s.defense.armor.hp), hull: r(s.defense.hull.hp) },
    resist: { shield: res(s.defense.shield.resist), armor: res(s.defense.armor.resist), hull: res(s.defense.hull.resist) },
    ehp: r(s.defense.ehp, 0),
    shieldBoost: r(s.defense.shieldBoost),
    armorRepair: r(s.defense.armorRepair),
    passiveRegen: r(s.defense.passiveShieldRegen),
    cap: { capacity: r(s.capacitor.capacity), rechargeSec: r(s.capacitor.rechargeSec), use: r(s.capacitor.usePerSecond), stable: s.capacitor.stable, level: r(s.capacitor.stableLevel, 3), lasts: r(s.capacitor.lastsSec, 0) },
    nav: { speed: r(s.navigation.maxVelocity), align: r(s.navigation.alignSec), sig: r(s.navigation.signatureRadius), warp: r(s.navigation.warpSpeed) },
    lock: { range: r(s.targeting.maxRange, 0), scan: r(s.targeting.scanResolution), targets: s.targeting.maxTargets, sensor: r(s.targeting.sensorStrength) },
    heat: s.modules.filter((m) => m.heat?.damage).map((m) => r(m.heat!.damage))
  }
}

function fightFigures(a: FitSpec, b: FitSpec, sc: CombatScenario) {
  const res = simulate({ fit: a, skills: { mode: 'all5' } }, { fit: b, skills: { mode: 'all5' } }, sc)
  const tl = res.timeline
  const side = (o: typeof tl.a) => ({
    shieldDown: r(o.shieldDown ?? undefined, 1),
    armorDown: r(o.armorDown ?? undefined, 1),
    dead: r(o.dead ?? undefined, 1),
    dealt: r(o.dealt, 0),
    left: { s: r(o.left.s, 3), a: r(o.left.a, 3), h: r(o.left.h, 3), c: r(o.left.c, 3) },
    burnt: o.heat?.modules.filter((m) => m.burnt !== null).length ?? 0
  })
  return { winner: tl.winner, end: r(tl.end, 1), a: side(tl.a), b: side(tl.b), events: tl.events.map((e) => `${e.t.toFixed(1)} ${e.side} ${e.kind}${e.index !== undefined ? `#${e.index}` : ''}`) }
}

// ---------- Compare ----------

function diff(path: string, was: unknown, now: unknown, out: string[]): void {
  if (typeof was === 'object' && was && typeof now === 'object' && now && !Array.isArray(was) === !Array.isArray(now)) {
    const keys = new Set([...Object.keys(was), ...Object.keys(now)])
    for (const k of keys) diff(`${path}.${k}`, (was as Record<string, unknown>)[k], (now as Record<string, unknown>)[k], out)
    return
  }
  if (JSON.stringify(was) !== JSON.stringify(now)) out.push(`${path}: ${JSON.stringify(was)} → ${JSON.stringify(now)}`)
}

const { fits, unknown } = parseEft(readFileSync(`${ROOT}/tests/golden/fits.eft`, 'utf8'), db)
if (unknown.length) {
  console.log(`Unknown names in fits.eft: ${[...new Set(unknown)].join(', ')}`)
  process.exit(2)
}
const dupes = fits.map((f) => f.name).filter((n, i, all) => all.indexOf(n) !== i)
if (dupes.length) {
  console.log(`Fit names used twice in fits.eft: ${[...new Set(dupes)].join(', ')}`)
  process.exit(2)
}
// A ship-wide slot error must never disappear into an updated golden snapshot.
const overloaded = fits.find(f => f.name === 'Golden T3 HAM')
assert.ok(overloaded)
const extraMid = overloaded.modules.find(m => m.slot === 'med')
assert.ok(extraMid)
assert.throws(() => fitFigures({ ...overloaded, modules: [...overloaded.modules, extraMid] }), /слотах/)
const exportIndex = process.argv.indexOf('--export-fits')
if (exportIndex !== -1) {
  writeFileSync(process.argv[exportIndex + 1], JSON.stringify(fits, null, 2))
  process.exit(0)
}
const byFit = new Map(fits.map((f) => [f.name, f]))
const fights = JSON.parse(readFileSync(`${ROOT}/tests/golden/fights.json`, 'utf8')) as { name: string; a: string; b: string; sc: CombatScenario }[]

const now = {
  sde: db.build,
  fits: Object.fromEntries(fits.map((f) => [f.name, fitFigures(f)])),
  fights: Object.fromEntries(
    fights.map((x) => {
      const a = byFit.get(x.a)
      const b = byFit.get(x.b)
      if (!a || !b) throw new Error(`fights.json: no fit "${!a ? x.a : x.b}"`)
      return [x.name, fightFigures(a, b, x.sc)]
    })
  )
}

// Check the actual hull modifiers and module attributes, independently of the timeline fixtures.
const warfare = parseEft(`[Cruor, Bonused NOS]
Small Energy Nosferatu II
[Rifter, Ordinary NOS]
Small Energy Nosferatu II
[Revelation, Capital warfare]
Capital Energy Neutralizer I
Capital Energy Nosferatu I`, db)
assert.deepEqual(warfare.unknown, [])
const [cruor, rifter, capital] = warfare.fits.map(f => {
  const fit = calculate(db, f, { mode: 'all5' })
  assert.deepEqual(fit.problems, [])
  return fit.modules.map(m => m.tactical).filter(t => t?.kind === 'neut' || t?.kind === 'nos')
})
assert.equal(cruor[0]?.nosOverride, true)
assert.equal(rifter[0]?.nosOverride, false)
assert.deepEqual(capital.map(t => [t.kind, t.sigRes]), [['neut', 8000], ['nos', 8000]])

// Real entity effects, per-drone defenses, and a pulse that can hit a flight but not its owner.
const droneCases = parseEft(`[Dominix, Pulses]
Large EMP Smartbomb II
Large EMP Smartbomb II
Large EMP Smartbomb II
Large EMP Smartbomb II
[Tristan, Flight]
Hobgoblin II x5
[Vexor, Control]
Warrior SW-300 x1
Warrior TP-300 x1
Acolyte TD-300 x1
Hobgoblin SD-300 x1
Acolyte EV-300 x1
[Tristan, Jammers]
Hornet EC-300 x5
[Rifter, Target]
125mm Gatling AutoCannon II, Republic Fleet EMP S`, db)
assert.deepEqual(droneCases.unknown, [])
const [pulses, flight, control, jammers, victim] = droneCases.fits.map(fit => {
  const skills = { mode: 'all5' as const }
  const stats = calculate(db, fit, skills)
  assert.deepEqual(stats.problems, [])
  return { fit, skills, stats }
})
assert.deepEqual(control.stats.offense.supportDrones?.map(w => w.drone?.effect?.kind), ['web','paint','td','damp','neut'])
assert.equal(control.stats.offense.totalDps, 0)
const ecmFlight = jammers.stats.offense.supportDrones?.[0]
assert.equal(ecmFlight?.cycle, 20)
assert.equal(ecmFlight?.drone?.effect?.kind, 'ecm')
assert.ok((flight.stats.offense.weapons[0].drone?.hull.hp ?? 0) > 0)
const stand = { distance: 15000, headingA: 0, headingB: 0, speedA: 0, speedB: 0, behaviorA: 'stop' as const, behaviorB: 'stop' as const }
const pulseFight = simulate(pulses, flight, stand)
assert.equal(pulseFight.timeline.a.dealt, 0)
assert.ok(pulseFight.timeline.trace?.pulses.length)
assert.equal(pulseFight.timeline.events.filter(e => e.kind === 'droneLost').reduce((n, e) => n + (e.count ?? 0), 0), 5)
const controlFight = simulate(control, victim, stand)
assert.equal(controlFight.timeline.events.filter(e => e.kind === 'droneEwar').length, 5)
assert.ok(controlFight.a.hasEwar)
const jamFight = simulate(jammers, victim, { ...stand, distance: 2000 })
assert.ok(jamFight.timeline.events.some(e => e.kind === 'jammed' && e.side === 'b'))

const gardes = calculate(db, byFit.get('Golden sentries')!, { mode: 'all5' }).offense.weapons
assert.equal(gardes.find(w => w.kind === 'drone' && (w.speed ?? 0) < 1)?.optimalSigRadius, 400)

// Re-run a real What If propulsion change with the exact speed the UI selects after Apply.
const example = fights.find(x => x.a === 'Golden T3 HAM' && x.b === 'Future HAM Loki' && x.sc.propA === false)
assert.ok(example, 'Missing Tengu propulsion test case')
const pilot = (name: string) => ({ fit: byFit.get(name)!, skills: { mode: 'all5' as const } })
const attacker = pilot(example.a)
const defender = pilot(example.b)
const scenario = example.sc
const preview = await explore(attacker, defender, scenario)
const prop = preview?.levers.find(x => x.lever.kind === 'prop')
assert.ok(prop && prop.lever.kind === 'prop' && prop.lever.on)
const toggled = { ...scenario, propA: prop.lever.on }
const speedA = Math.round(simulate(attacker, defender, toggled).a.maxVelocity)
assert.notEqual(speedA, scenario.speedA)
assert.deepEqual(prop.summary, summarize(simulate(attacker, defender, { ...toggled, speedA })), 'Propulsion preview differs from Apply')

// These independent figures never change on --update. Validate the subset
// Pyfa measures the same way and report the different capacitor conventions.
const reference = JSON.parse(readFileSync(`${ROOT}/tests/golden/pyfa-2.71.0.json`, 'utf8'))
let compared = 0
const capDiff = { level: 0, lasts: 0 }
function checkReference(path: string, ref: unknown, actual: unknown): void {
  if (ref !== null && typeof ref === 'object') {
    assert.ok(actual && typeof actual === 'object', path)
    if (Array.isArray(ref)) assert.ok(Array.isArray(actual) && actual.length === ref.length, path)
    for (const [k, v] of Object.entries(ref)) checkReference(path + '.' + k, v, (actual as Record<string, unknown>)[k])
    return
  }
  if (typeof ref === 'number') {
    assert.ok(typeof actual === 'number' && Number.isFinite(actual), path)
    const delta = Math.abs(actual - ref)
    const key = path.split('.').pop()!
    if (key === 'level' || key === 'lasts') {
      capDiff[key] = Math.max(capDiff[key], delta)
      return
    }
    // Figures above are rounded to two decimals, or whole HP and metres.
    // Pyfa also rounds CPU/PG per module before summing.
    const tolerance = key === 'ehp' || key === 'range' ? 0.500001 : key === 'cpu' || key === 'power' ? 0.05 : 0.005001
    assert.ok(delta <= tolerance, `${path}: Pyfa ${ref}, Canopus ${actual}`)
  } else assert.equal(actual, ref, path)
  if (ref !== null) compared++
}

for (const level of [4, 5]) {
  assert.deepEqual(Object.keys(reference[level]).sort(), [...byFit.keys()].sort(), 'Pyfa reference fit list')
  for (const fit of fits) {
    const result = level === 5 ? now.fits[fit.name] : fitFigures(fit, level)
    checkReference(`L${level} ${fit.name}`, reference[level][fit.name], result)
  }
}
console.log(`Pyfa 2.71.0: ${compared} matching checks across ${fits.length} fits at IV and V.`)
console.log(`Capacitor timing (informational): max difference ${(100 * capDiff.level).toFixed(2)} percentage points, ${capDiff.lasts.toFixed(2)} s.`)

if (UPDATE) {
  writeFileSync(EXPECTED, JSON.stringify(now, null, 1) + '\n')
  console.log(`Golden figures written: ${fits.length} fits, ${fights.length} fights (SDE ${db.build}).`)
  process.exit(0)
}

const was = JSON.parse(readFileSync(EXPECTED, 'utf8'))
const changes: string[] = []
diff('fits', was.fits, now.fits, changes)
diff('fights', was.fights, now.fights, changes)
if (!changes.length) {
  console.log(`Golden OK: ${fits.length} fits, ${fights.length} fights match (SDE ${db.build}).`)
  process.exit(0)
}
if (was.sde !== db.build) console.log(`Note: the figures were recorded on SDE ${was.sde}, this is ${db.build} — a balance patch moves numbers too.`)
console.log(`Golden figures changed (${changes.length}):`)
for (const c of changes.slice(0, 80)) console.log(`  ${c}`)
if (changes.length > 80) console.log(`  … and ${changes.length - 80} more`)
console.log('A bug: fix it. Intended: npm run golden -- --update, and say why in the commit.')
process.exit(1)
