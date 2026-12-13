// Combat simulator: applied damage of one fit against another at the opening geometry, using the game's
// published formulas, and the fight itself stepped through time (shared/combatTimeline.ts).

import type { AppliedWeapon, CombatDirection, CombatEffect, CombatPilot, CombatResult, CombatScenario, CombatSideInfo } from '../../shared/combat'
import { fightProblems, rate, searchAdvice, type Candidate, type CombatAdvice, type Rated } from '../../shared/combatAdvice'
import { application, dampened, dependsOnStayingAway, disrupted, ewarEfficiency, isSentry, runTimeline, stackingPenalty, type Combatant, type Geometry, type Orders, type Tactical, type Timeline } from '../../shared/combatTimeline'
import type { FitStats, TacticalModule } from '../../shared/fit'
import { neutBite } from '../../shared/projectedRules.ts'
import { burnoutTimes, type HeatModule, type HeatPolicy } from '../../shared/heat.ts'
import { chargesFor } from '../sde'
import { summarize } from '../../shared/combatCompare.ts'
import { outcomeKind, type CombatExplore, type DistancePoint, type Lever, type LeverResult } from '../../shared/combatExplore.ts'
import { calculateFit } from './index'

function direction(att: FitStats, def: FitStats, g: Geometry): CombatDirection {
  const weapons: AppliedWeapon[] = att.offense.weapons.map((w) => {
    const { factor, limit } = application(w, g)
    return { typeId: w.typeId, chargeTypeId: w.chargeTypeId, kind: w.kind, count: w.count, dps: w.dps, applied: w.dps * factor, factor, limit, spoolMax: w.spoolMax }
  })
  const appliedByType = [0, 0, 0, 0] as [number, number, number, number]
  att.offense.weapons.forEach((w, i) => {
    const factor = weapons[i].factor
    w.damage.forEach((d, k) => (appliedByType[k] += (d / (w.cycle || 1)) * factor))
  })
  const d = def.defense
  const layerEffective = (l: FitStats['defense']['shield']): number => appliedByType.reduce((sum, v, i) => sum + v * (1 - l.resist[i]), 0)
  const effective = { shield: layerEffective(d.shield), armor: layerEffective(d.armor), hull: layerEffective(d.hull) }
  const repair = { shield: d.shieldBoost + d.passiveShieldRegen, armor: d.armorRepair, hull: d.hullRepair }

  const paperDps = weapons.reduce((s, w) => s + w.dps, 0)
  const applied = weapons.reduce((s, w) => s + w.applied, 0)
  // Identical weapons (same module and charge) as one line: "6× Heavy Assault Missile Launcher II".
  const grouped = new Map<string, AppliedWeapon>()
  for (const w of weapons) {
    const key = `${w.kind}|${w.typeId}|${w.chargeTypeId ?? 0}`
    const g = grouped.get(key)
    if (g) grouped.set(key, { ...g, count: g.count + w.count, dps: g.dps + w.dps, applied: g.applied + w.applied })
    else grouped.set(key, { ...w })
  }
  return {
    weapons: [...grouped.values()],
    paperDps,
    appliedByType,
    applied,
    effective,
    repair,
    time: { shield: Infinity, armor: Infinity, hull: Infinity },
    timeToKill: Infinity
  }
}

function sideInfo(side: Side, st: SideState): CombatSideInfo {
  const d = st.stats.defense
  return {
    shipTypeId: side.pilot.fit.shipTypeId,
    name: side.pilot.fit.name,
    maxVelocity: st.maxVelocity,
    webbedVelocity: st.webbedVelocity,
    speed: st.speed,
    signature: st.signature,
    prop: side.prop && { kind: side.prop.kind, typeId: side.prop.typeId, on: st.propOn, blocked: st.blocked },
    hasEwar: !!st.stats.offense.supportDrones?.length || side.ewar.some((m) => m.t.kind !== 'point'),
    heatable: side.heatable().length,
    fittedHot: side.fittedHot,
    effects: st.effects,
    ehp: d.ehp,
    hp: { shield: d.shield.hp, armor: d.armor.hp, hull: d.hull.hp },
    resist: { shield: d.shield.resist, armor: d.armor.resist, hull: d.hull.resist },
    ranges: weaponRanges(st.stats)
  }
}

/** Distinct weapon ranges of a fit, for the range rings on the tactical map. */
function weaponRanges(s: FitStats): CombatSideInfo['ranges'] {
  const out: CombatSideInfo['ranges'] = []
  for (const w of s.offense.weapons) {
    if (w.kind !== 'turret' && w.kind !== 'missile' && w.kind !== 'vorton') continue
    const r = { kind: w.kind === 'turret' ? ('turret' as const) : ('missile' as const), typeId: w.typeId, optimal: w.optimal ?? 0, falloff: w.kind === 'turret' ? (w.falloff ?? 0) : undefined }
    if (!out.some((x) => x.kind === r.kind && Math.abs(x.optimal - r.optimal) < 1 && (x.falloff ?? 0) === (r.falloff ?? 0))) out.push(r)
  }
  return out
}

/** Farthest distance any weapon of either side still reaches, for the chart. */
function chartRange(stats: FitStats[], current: number): number {
  let max = 0
  for (const s of stats)
    for (const w of s.offense.weapons) {
      if (w.kind === 'turret') max = Math.max(max, (w.optimal ?? 0) + 2.5 * (w.falloff ?? 0))
      else if (w.kind === 'missile' || w.kind === 'vorton') max = Math.max(max, (w.optimal ?? 0) * 1.1)
    }
  return Math.min(300_000, Math.max(10_000, max, current * 1.25))
}

/** Webs, painters, scrams, points and neuts of a fit that are fitted (not offline). */
function ewarModules(pilot: CombatPilot, s: FitStats): (Tactical & { index: number })[] {
  return s.modules
    .filter((r) => r.tactical && r.tactical.kind !== 'mwd' && r.tactical.kind !== 'ab' && pilot.fit.modules[r.index]?.state !== 'offline')
    .map((r) => ({ index: r.index, typeId: pilot.fit.modules[r.index].typeId, t: r.tactical! }))
}

/**
 * Combined multiplier of several webs or painters (strength in %, −60 or +30) at a distance, strongest
 * first with the stacking penalty, plus one line per module type for the UI.
 */
function stacked(mods: Tactical[], kind: 'web' | 'paint', d: number): { mult: number; effects: CombatEffect[] } {
  const list = mods
    .filter((m) => m.t.kind === kind)
    .map((m) => {
      const t = m.t as Extract<TacticalModule, { kind: 'web' | 'paint' }>
      const efficiency = ewarEfficiency(d, t.range, t.falloff)
      return { typeId: m.typeId, t, efficiency, value: t.strength * efficiency }
    })
    .filter((m) => m.efficiency > 0.001)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  let mult = 1
  const byType = new Map<number, CombatEffect>()
  list.forEach((m, i) => {
    const value = m.value * stackingPenalty(i)
    mult *= 1 + value / 100
    const e = byType.get(m.typeId)
    if (e) {
      e.count++
      e.value = ((1 + e.value / 100) * (1 + value / 100) - 1) * 100
    } else byType.set(m.typeId, { kind, typeId: m.typeId, count: 1, value, efficiency: m.efficiency, range: m.t.range, falloff: m.t.falloff })
  })
  return { mult, effects: [...byType.values()] }
}

/** Scramblers or disruptors of a kind in reach at a distance, one line per module type. */
function tackle(mods: Tactical[], kind: 'scram' | 'point', d: number): CombatEffect[] {
  const byType = new Map<number, CombatEffect>()
  for (const m of mods) {
    if (m.t.kind !== kind || m.t.range < d) continue
    const e = byType.get(m.typeId)
    if (e) e.count++
    else byType.set(m.typeId, { kind, typeId: m.typeId, count: 1, value: 0, efficiency: 1, range: m.t.range, falloff: 0 })
  }
  return [...byType.values()]
}

/** Neuts or nosferatus in reach at a distance, one line per module type; value is GJ per cycle after falloff. */
function drains(mods: Tactical[], kind: 'neut' | 'nos', d: number, resistance: number, signature: number): CombatEffect[] {
  const byType = new Map<number, CombatEffect>()
  for (const m of mods) {
    if (m.t.kind !== kind) continue
    const efficiency = ewarEfficiency(d, m.t.range, m.t.falloff)
    if (efficiency <= 0.001) continue
    const amount = neutBite(m.t.amount * efficiency, resistance, signature, m.t.sigRes)
    const e = byType.get(m.typeId)
    if (e) {
      e.count++
      e.value += amount
    } else byType.set(m.typeId, { kind, typeId: m.typeId, count: 1, value: amount, efficiency, range: m.t.range, falloff: m.t.falloff })
  }
  return [...byType.values()]
}

/**
 * Tracking and guidance disruptors and sensor dampeners in reach, one line per module type; value is the strongest
 * change it makes (range, tracking, flight, explosion, targeting range or scan resolution, by its script), %, after
 * falloff, stacking and the target's resistance.
 */
function disruptions(mods: Tactical[], d: number, resist: number, dampResist: number): CombatEffect[] {
  const byType = new Map<number, { e: CombatEffect; bonuses: Record<string, number[]> }>()
  for (const m of mods) {
    if (m.t.kind !== 'td' && m.t.kind !== 'gd' && m.t.kind !== 'damp') continue
    const efficiency = ewarEfficiency(d, m.t.range, m.t.falloff)
    const r = m.t.kind === 'damp' ? dampResist : resist
    if (efficiency <= 0.001 || r <= 0) continue
    const hit = byType.get(m.typeId) ?? { e: { kind: m.t.kind, typeId: m.typeId, count: 0, value: 0, efficiency, range: m.t.range, falloff: m.t.falloff }, bonuses: {} }
    hit.e.count++
    for (const [k, v] of Object.entries(m.t.bonuses)) (hit.bonuses[k] ??= []).push(v * efficiency * r)
    byType.set(m.typeId, hit)
  }
  return [...byType.values()].map(({ e, bonuses }) => {
    const total = Object.values(bonuses).map((list) => (list.sort((a, b) => Math.abs(b) - Math.abs(a)).reduce((mult, v, i) => mult * (1 + (v * stackingPenalty(i)) / 100), 1) - 1) * 100)
    return { ...e, value: total.reduce((best, v) => (Math.abs(v) > Math.abs(best) ? v : best), 0) }
  })
}

/** One side's fit with the propulsion module switched on or off (for MWD/AB toggles and a scram). */
function withProp(pilot: CombatPilot, index: number, on: boolean): CombatPilot {
  return {
    ...pilot,
    fit: { ...pilot.fit, modules: pilot.fit.modules.map((m, i) => (i === index ? { ...m, state: on ? (m.state === 'overload' ? 'overload' : 'active') : 'online' } : m)) }
  }
}

/** One module of a fit set to a state. */
function withState(pilot: CombatPilot, index: number, state: 'online' | 'active'): CombatPilot {
  return { ...pilot, fit: { ...pilot.fit, modules: pilot.fit.modules.map((m, i) => (i === index ? { ...m, state } : m)) } }
}

/**
 * A side of the fight: its fit stats with the propulsion on or off, computed once each. An assault damage control
 * counts as off in these: it runs only for seconds at a time, and the fight switches it on itself (`adc`).
 */
class Side {
  readonly pilot: CombatPilot
  readonly base: FitStats
  readonly prop?: { kind: 'mwd' | 'ab'; typeId: number; index: number; fitOn: boolean }
  readonly ewar: (Tactical & { index: number })[]
  /** The burst: resonance multipliers per layer while it runs */
  readonly adc?: NonNullable<Combatant['adc']>
  readonly hardeners?: Combatant['hardeners']
  /** The fit had modules set to overheat: the side overheats unless told otherwise */
  readonly fittedHot: boolean
  private cache = new Map<boolean, FitStats>()
  private hotStats?: FitStats

  constructor(pilot: CombatPilot) {
    // Overheating is the fight's to switch (Orders.heat): the fit's own overheated modules start as merely active.
    this.fittedHot = pilot.fit.modules.some((m) => m.state === 'overload')
    if (this.fittedHot) pilot = { ...pilot, fit: { ...pilot.fit, modules: pilot.fit.modules.map((m) => (m.state === 'overload' ? { ...m, state: 'active' as const } : m)) } }
    const fitted = calculateFit(pilot.fit, pilot.skills)
    const adc = fitted.defense.adc
    if (adc) {
      pilot = withState(pilot, adc.index, 'online')
      const off = adc.on ? calculateFit(pilot.fit, pilot.skills) : fitted
      const on = adc.on ? fitted : calculateFit(withState(pilot, adc.index, 'active').fit, pilot.skills)
      const mult = (l: 'shield' | 'armor' | 'hull') => on.defense[l].resist.map((r, i) => (1 - off.defense[l].resist[i] > 0 ? (1 - r) / (1 - off.defense[l].resist[i]) : 1))
      this.adc = { index: adc.index, need: adc.need, duration: adc.duration, delay: adc.delay, mult: { shield: mult('shield'), armor: mult('armor'), hull: mult('hull') } }
      this.base = off
    } else this.base = fitted
    this.pilot = pilot
    this.hardeners = this.findHardeners()
    const p = this.base.modules.find((r) => r.tactical?.kind === 'mwd' || r.tactical?.kind === 'ab')
    if (p) {
      const m = pilot.fit.modules[p.index]
      this.prop = { kind: p.tactical!.kind as 'mwd' | 'ab', typeId: m.typeId, index: p.index, fitOn: m.state === 'active' || m.state === 'overload' }
    }
    this.ewar = ewarModules(pilot, this.base)
  }

  /** Running modules that hold up the resists: they stop when the capacitor does, and the resists go with them. */
  private findHardeners(): Combatant['hardeners'] {
    const d = this.base.defense
    const others = new Set([...this.base.offense.weapons.map((w) => w.moduleIndex), ...d.repairers.map((r) => r.index), d.rah?.index, d.adc?.index])
    const resists = (s: FitStats): string => JSON.stringify([s.defense.shield.resist, s.defense.armor.resist, s.defense.hull.resist])
    const types = new Map<number, number[]>()
    for (const m of this.base.modules) {
      if (others.has(m.index) || m.occasional || m.tactical || m.capPerSecond <= 0) continue
      const typeId = this.pilot.fit.modules[m.index].typeId
      types.set(typeId, [...(types.get(typeId) ?? []), m.index])
    }
    const without = (indexes: number[]): FitStats =>
      calculateFit({ ...this.pilot.fit, modules: this.pilot.fit.modules.map((m, i) => (indexes.includes(i) ? { ...m, state: 'online' as const } : m)) }, this.pilot.skills)
    const indexes = [...types.values()].filter((list) => resists(without(list)) !== resists(this.base)).flat()
    if (!indexes.length) return undefined
    const off = without(indexes)
    const mult = (l: 'shield' | 'armor' | 'hull') => d[l].resist.map((r, i) => (1 - r > 0 ? (1 - off.defense[l].resist[i]) / (1 - r) : 1))
    return { indexes, mult: { shield: mult('shield'), armor: mult('armor'), hull: mult('hull') } }
  }

  /** Modules that can run overheated: running ones with heat figures (a passive module can't). */
  heatable(): number[] {
    return this.base.modules.filter((r) => r.heat?.absorb && (this.pilot.fit.modules[r.index].state === 'active' || r.index === this.prop?.index)).map((r) => r.index)
  }

  /** The fit with every overheatable module overheated (the propulsion running). */
  hot(): FitStats {
    if (!this.hotStats) {
      const set = new Set(this.heatable())
      this.hotStats = calculateFit({ ...this.pilot.fit, modules: this.pilot.fit.modules.map((m, i) => (set.has(i) ? { ...m, state: 'overload' as const } : m)) }, this.pilot.skills)
    }
    return this.hotStats
  }

  stats(propOn: boolean): FitStats {
    if (!this.prop || propOn === this.prop.fitOn) return this.base
    let s = this.cache.get(propOn)
    if (!s) this.cache.set(propOn, (s = calculateFit(withProp(this.pilot, this.prop.index, propOn).fit, this.pilot.skills)))
    return s
  }
}

/** Where one side stands at a distance: its stats, top speed and signature under the opponent's modules. */
interface SideState {
  stats: FitStats
  propOn: boolean
  blocked: boolean
  maxVelocity: number
  webbedVelocity: number
  speed: number
  signature: number
  effects: CombatEffect[]
}

function sideState(me: Side, them: Side, d: number, wantProp: boolean | undefined, theirEwar: boolean, speed: number, sigOverride?: number): SideState {
  const want = wantProp ?? me.prop?.fitOn ?? false
  const ewar = theirEwar ? them.ewar : []
  const scrams = tackle(ewar, 'scram', d)
  // A warp scrambler shuts down a microwarpdrive (not an afterburner).
  const blocked = want && me.prop?.kind === 'mwd' && scrams.length > 0
  const propOn = !!me.prop && want && !blocked
  const own = me.stats(propOn)
  // Their tracking and guidance disruptors on my weapons (a copy: the side's stats are cached).
  const resist = own.defense.disruptResist ?? 1
  const disrupting = ewar.some((m) => m.t.kind === 'td' || m.t.kind === 'gd')
  const dampResist = own.defense.dampResist ?? 1
  const damping = ewar.some((m) => m.t.kind === 'damp')
  let stats: FitStats = disrupting ? { ...own, offense: { ...own.offense, weapons: own.offense.weapons.map((w) => disrupted(w, ewar, d, resist)) } } : own
  // Their sensor dampeners on my targeting.
  if (damping) {
    const lock = dampened({ range: own.targeting.maxRange, scanResolution: own.targeting.scanResolution }, ewar, d, dampResist)
    stats = { ...stats, targeting: { ...stats.targeting, maxRange: lock.range, scanResolution: lock.scanResolution } }
  }
  const web = stacked(ewar, 'web', d)
  const paint = stacked(ewar, 'paint', d)
  const signature = sigOverride ?? stats.navigation.signatureRadius * paint.mult
  const maxVelocity = stats.navigation.maxVelocity
  const webbedVelocity = maxVelocity * Math.max(0, web.mult)
  return {
    stats,
    propOn,
    blocked,
    maxVelocity,
    webbedVelocity,
    speed: Math.min(speed, webbedVelocity),
    signature,
    effects: [...web.effects, ...paint.effects, ...scrams, ...tackle(ewar, 'point', d), ...drains(ewar, 'neut', d, own.defense.neutResist, signature), ...drains(ewar, 'nos', d, own.defense.neutResist, signature), ...disruptions(ewar, d, resist, dampResist)]
  }
}

/** A side as the fight needs it: its running modules one by one, with what each costs. */
function combatant(side: Side, propWanted: boolean): Combatant {
  // The modules running as fitted; propulsion is added or left out on top of this.
  const base = side.stats(false)
  const d = base.defense
  const need = (index: number): number => {
    const r = base.modules.find((m) => m.index === index)
    return r ? r.capPerSecond * r.cycle : 0
  }
  const weapons = [...base.offense.weapons, ...(base.offense.supportDrones ?? [])].map((w) => (w.kind === 'drone' ? w : { ...w, need: need(w.moduleIndex) }))
  const taken = new Set([...base.offense.weapons.filter((w) => w.kind !== 'drone').map((w) => w.moduleIndex), ...d.repairers.map((r) => r.index)])
  const motion = (s: FitStats) => ({ maxVelocity: s.navigation.maxVelocity, signature: s.navigation.signatureRadius, alignSec: s.navigation.alignSec })
  const modules = base.modules
    .filter((m) => !taken.has(m.index) && !m.occasional && m.cycle > 0 && (m.capPerSecond !== 0 || m.tactical || m.index === d.rah?.index))
    .filter((m) => m.tactical?.kind !== 'mwd' && m.tactical?.kind !== 'ab')
    .map((m) => ({ index: m.index, need: m.capPerSecond * m.cycle, cycle: m.cycle, shots: m.shots, reloadSec: m.reloadSec }))
  let on: Combatant['on']
  if (side.prop && propWanted) {
    const running = side.stats(true)
    const r = running.modules.find((m) => m.index === side.prop!.index)
    on = { ...motion(running), index: side.prop.index, kind: side.prop.kind, need: r ? r.capPerSecond * r.cycle : 0, cycle: r?.cycle || 10 }
  }
  return {
    heat: heatOf(side, base),
    weapons,
    shield: d.shield,
    armor: d.armor,
    hull: d.hull,
    shieldRechargeSec: d.shieldRechargeSec,
    sensorStrength: base.targeting.sensorStrength,
    ecmResist: d.ecmResist,
    webResist: d.webResist,
    paintResist: d.paintResist,
    neutResist: d.neutResist,
    disruptResist: d.disruptResist,
    dampResist: d.dampResist,
    capacity: base.capacitor.capacity,
    capRechargeSec: base.capacitor.rechargeSec,
    repairers: d.repairers.map((r) => ({ ...r, need: need(r.index) })),
    rah: d.rah,
    adc: side.adc,
    hardeners: side.hardeners,
    lock: { range: base.targeting.maxRange, scanResolution: base.targeting.scanResolution },
    droneControlRange: base.targeting.droneControlRange,
    modules,
    tactical: side.ewar,
    off: motion(base),
    on
  }
}

/**
 * The modules a side can overheat, each with how long it lasts when the chosen ones run overheated without a break
 * (its overheated cycle; a neighbour in the rack can burn too).
 */
function heatPlan(side: Side, only: number[] | undefined): CombatSideInfo['heatMods'] {
  const h = heatOf(side, side.base)
  if (!h) return undefined
  const cycles: Record<number, number> = {}
  for (const i of side.heatable()) {
    const c = h.hot.weapons[i]?.cycle ?? h.hot.repairers[i]?.cycle ?? h.hot.modules[i]?.cycle ?? (i === side.prop?.index ? h.hot.on?.cycle : undefined)
    if (c && c > 0) cycles[i] = c
  }
  const times = burnoutTimes(h, only, cycles)
  return h.modules.filter((m) => m.absorb).map((m) => ({ index: m.index, rack: m.rack, burnout: times[m.index] ?? null }))
}

/** The side's racks and modules for overheating, and what its overheatable modules do overheated. */
function heatOf(side: Side, base: FitStats): Combatant['heat'] {
  const indexes = side.heatable()
  if (!indexes.length || !base.heat) return undefined
  const hot = side.hot()
  const pos: Record<string, number> = {}
  const modules: HeatModule[] = []
  side.pilot.fit.modules.forEach((m, i) => {
    if (m.slot !== 'hi' && m.slot !== 'med' && m.slot !== 'lo') return
    const r = base.modules.find((x) => x.index === i)
    const place = pos[m.slot] ?? 0
    pos[m.slot] = place + 1
    // An offline module takes no heat damage and isn't counted among those online.
    if (!r?.heat || m.state === 'offline') return
    const can = indexes.includes(i)
    modules.push({ index: i, rack: m.slot, pos: place, hp: r.heat.hp, ...(can ? { absorb: r.heat.absorb, damage: r.heat.damage } : {}) })
  })
  const row = (i: number) => hot.modules.find((m) => m.index === i)
  const need = (i: number) => {
    const r = row(i)
    return r ? r.capPerSecond * r.cycle : 0
  }
  const weapons: NonNullable<Combatant['heat']>['hot']['weapons'] = {}
  for (const w of hot.offense.weapons) if (w.kind !== 'drone' && indexes.includes(w.moduleIndex)) weapons[w.moduleIndex] = { ...w, need: need(w.moduleIndex) }
  const repairers: NonNullable<Combatant['heat']>['hot']['repairers'] = {}
  for (const r of hot.defense.repairers) if (indexes.includes(r.index)) repairers[r.index] = { ...r, need: need(r.index) }
  const mods: NonNullable<Combatant['heat']>['hot']['modules'] = {}
  const tactical: NonNullable<Combatant['heat']>['hot']['tactical'] = {}
  for (const r of hot.modules) {
    if (!indexes.includes(r.index)) continue
    mods[r.index] = { index: r.index, need: r.capPerSecond * r.cycle, cycle: r.cycle, shots: r.shots, reloadSec: r.reloadSec }
    if (r.tactical && r.tactical.kind !== 'mwd' && r.tactical.kind !== 'ab') tactical[r.index] = { typeId: side.pilot.fit.modules[r.index].typeId, t: r.tactical }
  }
  const p = side.prop && indexes.includes(side.prop.index) ? row(side.prop.index) : undefined
  const on = p ? { maxVelocity: hot.navigation.maxVelocity, signature: hot.navigation.signatureRadius, alignSec: hot.navigation.alignSec, need: p.capPerSecond * p.cycle, cycle: p.cycle || 10 } : undefined
  // Hardeners: the resonance with them overheated over the one with them merely running.
  const hardened = (side.hardeners?.indexes ?? []).filter((i) => indexes.includes(i))
  const mult = (l: 'shield' | 'armor' | 'hull') => base.defense[l].resist.map((r, i) => (1 - r > 0 ? (1 - hot.defense[l].resist[i]) / (1 - r) : 1))
  const resist = hardened.length ? { indexes: hardened, mult: { shield: mult('shield'), armor: mult('armor'), hull: mult('hull') } } : undefined
  return { ...base.heat, modules, hot: { weapons, repairers, modules: mods, tactical, ...(on ? { on } : {}), ...(resist ? { resist } : {}) } }
}

/** Layer times of the one being shot, from the fight. */
function timesOf(tl: Timeline, target: 'a' | 'b'): { time: CombatDirection['time']; timeToKill: number } {
  const o = tl[target]
  const shield = o.shieldDown ?? (o.dead !== null ? 0 : Infinity)
  const armor = o.armorDown === null ? (o.dead !== null ? 0 : Infinity) : o.armorDown - (o.shieldDown ?? 0)
  const hull = o.dead === null ? Infinity : o.dead - (o.armorDown ?? o.shieldDown ?? 0)
  return { time: { shield, armor, hull }, timeToKill: o.dead ?? Infinity }
}

export function simulate(a: CombatPilot, b: CombatPilot, sc: CombatScenario): CombatResult {
  const A = new Side(a)
  const B = new Side(b)
  const rad = Math.PI / 180
  // An orbit flies across the line, which way by its direction: the same sense on both sides moves them opposite ways
  // along the shared sideways axis (they pass each other), opposite senses the same way (side by side). As the timeline flies it.
  const headingA = sc.behaviorA === 'orbit' ? (sc.orbitDirA === -1 ? 270 : 90) : sc.headingA
  const headingB = sc.behaviorB === 'orbit' ? (sc.orbitDirB === -1 ? 90 : 270) : sc.headingB
  const at = (d: number) => {
    const sa = sideState(A, B, d, sc.propA, sc.ewarB !== false, sc.speedA, sc.sigA)
    const sb = sideState(B, A, d, sc.propB, sc.ewarA !== false, sc.speedB, sc.sigB)
    // Sideways components along the same axis: opposite directions add up.
    const transversal = Math.abs(sb.speed * Math.sin(headingB * rad) - sa.speed * Math.sin(headingA * rad))
    const geo = (target: SideState, heading: number, sign: number): Geometry => ({
      distance: d, transversal, targetSpeed: target.speed, targetSig: target.signature,
      targetTransversal: Math.abs(target.speed * Math.sin(heading * rad)),
      receding: sign * target.speed * Math.cos(heading * rad)
    })
    return { sa, sb, transversal, ab: geo(sb, headingB, 1), ba: geo(sa, headingA, -1) }
  }

  const now = at(sc.distance)
  const maxD = chartRange([now.sa.stats, now.sb.stats], sc.distance)
  const points = 80
  const curve = { distance: [] as number[], ab: [] as number[], ba: [] as number[] }
  for (let i = 0; i <= points; i++) {
    const d = Math.max(500, (maxD * i) / points)
    const p = at(d)
    curve.distance.push(d)
    curve.ab.push(p.sa.stats.offense.weapons.reduce((s, w) => s + w.dps * application(w, p.ab).factor, 0))
    curve.ba.push(p.sb.stats.offense.weapons.reduce((s, w) => s + w.dps * application(w, p.ba).factor, 0))
  }

  const wantA = sc.propA ?? A.prop?.fitOn ?? false
  const wantB = sc.propB ?? B.prop?.fitOn ?? false
  const heatA: HeatPolicy = sc.heatA ?? (A.fittedHot ? 'burn' : 'off')
  const heatB: HeatPolicy = sc.heatB ?? (B.fittedHot ? 'burn' : 'off')
  const orders = (orbitDir: CombatScenario['orbitDirA'], behavior: CombatScenario['behaviorA'], range: number | undefined, heading: number, speed: number, wantProp: boolean, useEwar: boolean, sig: number | undefined, heat: HeatPolicy, heatOnly?: number[]): Orders => ({
    behavior: behavior ?? 'free',
    orbitDir,
    range: range ?? sc.distance,
    heading,
    speed,
    wantProp,
    useEwar,
    sig,
    heat,
    heatOnly
  })
  const timeline = runTimeline(
    combatant(A, wantA),
    combatant(B, wantB),
    orders(sc.orbitDirA, sc.behaviorA, sc.rangeA, sc.headingA, sc.speedA, wantA, sc.ewarA !== false, sc.sigA, heatA, sc.heatOnlyA),
    orders(sc.orbitDirB, sc.behaviorB, sc.rangeB, sc.headingB, sc.speedB, wantB, sc.ewarB !== false, sc.sigB, heatB, sc.heatOnlyB),
    sc.distance,
    true
  )

  // A win that leans on the opponent idling out of its own reach: what if it simply came closer?
  const closing = (): CombatResult['ifCloses'] => {
    if (!dependsOnStayingAway(timeline)) return undefined
    const tl = runTimeline(
      combatant(A, wantA),
      combatant(B, !!B.prop),
      orders(sc.orbitDirA, sc.behaviorA, sc.rangeA, sc.headingA, sc.speedA, wantA, sc.ewarA !== false, sc.sigA, heatA, sc.heatOnlyA),
      { behavior: 'approach', range: 1000, heading: sc.headingB, orbitDir: sc.orbitDirB, speed: 1e6, wantProp: !!B.prop, useEwar: sc.ewarB !== false, sig: sc.sigB, heat: heatB, heatOnly: sc.heatOnlyB },
      sc.distance
    )
    return tl.winner === timeline.winner ? undefined : { winner: tl.winner, end: tl.end }
  }

  return {
    a: { ...sideInfo(A, now.sa), heatMods: heatPlan(A, sc.heatOnlyA) },
    b: { ...sideInfo(B, now.sb), heatMods: heatPlan(B, sc.heatOnlyB) },
    ifCloses: closing(),
    ab: { ...direction(now.sa.stats, now.sb.stats, now.ab), ...timesOf(timeline, 'b') },
    ba: { ...direction(now.sb.stats, now.sa.stats, now.ba), ...timesOf(timeline, 'a') },
    timeline,
    angularVelocity: now.transversal / Math.max(sc.distance, 1),
    transversal: now.transversal,
    curve
  }
}

/** Default scenario values from both fits: their top speeds, 10 km, the opponent orbiting. */
export function defaults(a: CombatPilot, b: CombatPilot): { speedA: number; speedB: number; sigA: number; sigB: number } {
  const sa = calculateFit(a.fit, a.skills)
  const sb = calculateFit(b.fit, b.skills)
  return { speedA: sa.navigation.maxVelocity, speedB: sb.navigation.maxVelocity, sigA: sa.navigation.signatureRadius, sigB: sb.navigation.signatureRadius }
}

// Applying propulsion in CombatWindow sets the speed dial to the rounded opening
// maximum. This also accounts for an MWD blocked by a scrambler at the start.
function appliedSpeed(me: Side, them: Side, sc: CombatScenario, on: boolean): number {
  return Math.round(sideState(me, them, sc.distance, on, sc.ewarB !== false, 0).maxVelocity)
}

/** Ranges to try, up to what the weapons reach; a fit with only flying drones has no such limit. */
const RANGE_STEPS = [1, 2.5, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250].map((km) => km * 1000)

function rangesFor(s: FitStats, current: number): number[] {
  let reach = 0
  for (const w of s.offense.weapons) {
    if (w.kind === 'turret' || isSentry(w)) reach = Math.max(reach, (w.optimal ?? 0) + 2 * (w.falloff ?? 0))
    else if (w.kind === 'missile' || w.kind === 'vorton') reach = Math.max(reach, w.optimal ?? 0)
    else if (w.kind === 'drone') reach = Math.max(reach, 30_000)
  }
  const steps = reach > 0 ? RANGE_STEPS.filter((r) => r <= reach * 1.05) : []
  return [...new Set([...(steps.length ? steps : [RANGE_STEPS[0]]), current])].sort((x, y) => x - y)
}

/** Runs a fight per option: weapons' ammo, range, flying mode and propulsion against the opponent as set. */
export async function advise(a: CombatPilot, b: CombatPilot, sc: CombatScenario): Promise<CombatAdvice> {
  const B = new Side(b)
  const wantB = sc.propB ?? B.prop?.fitOn ?? false
  const enemy = combatant(B, wantB)
  const hpOf = (s: FitStats) => ({ shield: s.defense.shield.hp, armor: s.defense.armor.hp, hull: s.defense.hull.hp })
  const baseA = new Side(a)
  const hp = { a: hpOf(baseA.base), b: hpOf(B.base) }

  // The weapons that have charges loaded, and what else they could load.
  const loaded = new Map<number, number>()
  for (const m of a.fit.modules) if (m.chargeTypeId && baseA.base.offense.weapons.some((w) => w.typeId === m.typeId)) loaded.set(m.typeId, m.chargeTypeId)
  const charges: Record<number, number[]> = {}
  for (const typeId of loaded.keys()) charges[typeId] = chargesFor(typeId)
  const startAmmo = Object.fromEntries(loaded)

  // A side per ammo set, kept: the fit is only worked out once for each.
  const sides = new Map<string, Side>()
  const sideFor = (ammo: Record<number, number>): Side => {
    const key = JSON.stringify(Object.entries(ammo).sort())
    let side = sides.get(key)
    if (!side) {
      side = new Side({ ...a, fit: { ...a.fit, modules: a.fit.modules.map((m) => (m.typeId in ammo ? { ...m, chargeTypeId: ammo[m.typeId] } : m)) } })
      sides.set(key, side)
    }
    return side
  }
  // Overheating stays as set for both: the search picks ammo, range and flying, not how hard to push the modules.
  const heatA: HeatPolicy = sc.heatA ?? (baseA.fittedHot ? 'burn' : 'off')
  const heatB: HeatPolicy = sc.heatB ?? (B.fittedHot ? 'burn' : 'off')
  const mine = (c: Candidate): Orders => ({ behavior: c.behavior, range: c.range, heading: sc.headingA, orbitDir: sc.orbitDirA, speed: appliedSpeed(sideFor(c.ammo), B, sc, c.prop), wantProp: c.prop, useEwar: sc.ewarA !== false, sig: sc.sigA, heat: heatA, heatOnly: sc.heatOnlyA })
  const theirs: Orders = { behavior: sc.behaviorB ?? 'free', range: sc.rangeB ?? sc.distance, heading: sc.headingB, orbitDir: sc.orbitDirB, speed: sc.speedB, wantProp: wantB, useEwar: sc.ewarB !== false, sig: sc.sigB, heat: heatB, heatOnly: sc.heatOnlyB }
  const fightAgainst = (c: Candidate, opp: Orders): Timeline => runTimeline(combatant(sideFor(c.ammo), c.prop), enemy, mine(c), opp, sc.distance)

  const wantA = sc.propA ?? baseA.prop?.fitOn ?? false
  const start: Candidate = { behavior: 'keep', range: sc.rangeA ?? sc.distance, ammo: startAmmo, prop: wantA }
  const found = await searchAdvice({
    start,
    rangesFor: (ammo) => rangesFor(sideFor(ammo).base, sc.rangeA ?? sc.distance),
    charges,
    canProp: !!baseA.prop,
    fight: (c) => fightAgainst(c, theirs),
    hp,
    pause: () => new Promise((resolve) => setImmediate(resolve))
  })

  // What's flown now, as it's set up.
  const now = simulate(a, b, sc)
  // Described as it's flown: an orbit is an orbit, anything else is told as keeping range.
  const current = rate({ ...start, behavior: sc.behaviorA === 'orbit' ? 'orbit' : 'keep' }, now.timeline, hp)
  const alreadyBest = found.best.score <= current.score + 0.005

  // The same choice if the opponent doesn't do as assumed: comes at you, or keeps away at its own longest reach.
  let kiteRange = 0
  for (const w of B.base.offense.weapons) if (w.kind === 'turret' || w.kind === 'missile' || w.kind === 'vorton') kiteRange = Math.max(kiteRange, w.optimal ?? 0)
  kiteRange = kiteRange || sc.distance
  const flat = { speed: 1e6, heading: sc.headingB, orbitDir: sc.orbitDirB, wantProp: !!B.prop, useEwar: sc.ewarB !== false, sig: sc.sigB, heat: heatB, heatOnly: sc.heatOnlyB }
  const enemyFull = combatant(B, !!B.prop)
  const reaction = (o: Orders): Rated => rate(found.best.candidate, runTimeline(combatant(sideFor(found.best.candidate.ammo), found.best.candidate.prop), enemyFull, mine(found.best.candidate), o, sc.distance), hp)
  return {
    current,
    best: found.best,
    alreadyBest,
    alternatives: found.alternatives,
    ifOpponent: { rushes: reaction({ ...flat, behavior: 'approach', range: 500 }), kites: reaction({ ...flat, behavior: 'keep', range: kiteRange }), kiteRange },
    problems: fightProblems(now),
    exhaustive: found.exhaustive,
    tried: found.tried
  }
}

/** Each explore call replaces the one before: a superseded run stops at its next pause. */
let exploreRun = 0
const SUPERSEDED = Symbol('superseded')

/**
 * The setup beyond the one fight: how it ends from every starting distance, and how each single change of your
 * side (ammo, overheating, propulsion, the range you hold) moves the outcome. Everything else stays as set.
 */
export async function explore(a: CombatPilot, b: CombatPilot, sc: CombatScenario): Promise<CombatExplore | null> {
  const run = ++exploreRun
  const A = new Side(a)
  const B = new Side(b)
  const wantA = sc.propA ?? A.prop?.fitOn ?? false
  const wantB = sc.propB ?? B.prop?.fitOn ?? false
  const heatA: HeatPolicy = sc.heatA ?? (A.fittedHot ? 'burn' : 'off')
  const heatB: HeatPolicy = sc.heatB ?? (B.fittedHot ? 'burn' : 'off')
  const hpOf = (s: FitStats) => ({ shield: s.defense.shield.hp, armor: s.defense.armor.hp, hull: s.defense.hull.hp })
  const hp = { a: hpOf(A.base), b: hpOf(B.base) }
  const mine = (distance: number, o: Partial<Orders> = {}): Orders => ({
    behavior: sc.behaviorA ?? 'free',
    range: sc.rangeA ?? distance,
    heading: sc.headingA,
    orbitDir: sc.orbitDirA,
    speed: sc.speedA,
    wantProp: wantA,
    useEwar: sc.ewarA !== false,
    sig: sc.sigA,
    heat: heatA,
    heatOnly: sc.heatOnlyA,
    ...o
  })
  const theirs = (distance: number): Orders => ({ behavior: sc.behaviorB ?? 'free', range: sc.rangeB ?? distance, heading: sc.headingB, orbitDir: sc.orbitDirB, speed: sc.speedB, wantProp: wantB, useEwar: sc.ewarB !== false, sig: sc.sigB, heat: heatB, heatOnly: sc.heatOnlyB })
  const enemy = combatant(B, wantB)
  const you = combatant(A, wantA)
  const summaryOf = (tl: Timeline) => summarize({ a: { hp: hp.a }, b: { hp: hp.b }, timeline: tl })
  const anyCandidate: Candidate = { behavior: 'keep', range: 0, ammo: {}, prop: false }
  const score = (tl: Timeline) => rate(anyCandidate, tl, hp).score
  let tried = 0
  const fight = async (c: Combatant, o: Orders, distance: number): Promise<Timeline> => {
    const tl = runTimeline(c, enemy, o, theirs(distance), distance)
    if (++tried % 3 === 0) {
      await new Promise((resolve) => setImmediate(resolve))
      if (run !== exploreRun) throw SUPERSEDED
    }
    return tl
  }

  try {
    // From every starting distance, up to where the farthest weapon of either side still reaches.
    const maxD = chartRange([A.base, B.base], sc.distance)
    const byDistance: DistancePoint[] = []
    const N = 24
    for (let i = 0; i < N; i++) {
      const d = Math.round(500 + ((maxD - 500) * i) / (N - 1))
      const tl = await fight(you, mine(d), d)
      byDistance.push({ distance: d, kind: outcomeKind(tl.winner, tl.a.dealt, tl.b.dealt), end: tl.end })
    }

    const nowTl = await fight(you, mine(sc.distance), sc.distance)
    const base = score(nowTl)
    const levers: LeverResult[] = []
    const lever = async (l: Lever, c: Combatant, o: Orders) => {
      const tl = await fight(c, o, sc.distance)
      levers.push({ lever: l, summary: summaryOf(tl), delta: score(tl) - base })
    }

    // Other ammo, one weapon group at a time.
    for (const m of a.fit.modules) {
      if (!m.chargeTypeId || !A.base.offense.weapons.some((w) => w.typeId === m.typeId)) continue
      if (levers.some((l) => l.lever.kind === 'ammo' && l.lever.weapon === m.typeId)) continue
      for (const charge of chargesFor(m.typeId).slice(0, 16)) {
        if (charge === m.chargeTypeId) continue
        const side = new Side({ ...a, fit: { ...a.fit, modules: a.fit.modules.map((x) => (x.typeId === m.typeId ? { ...x, chargeTypeId: charge } : x)) } })
        await lever({ kind: 'ammo', weapon: m.typeId, from: m.chargeTypeId, charge }, combatant(side, wantA), mine(sc.distance))
      }
    }
    // How hard to push the modules.
    if (A.heatable().length) for (const policy of ['off', 'safe', 'burn'] as const) if (policy !== heatA) await lever({ kind: 'heat', policy }, you, mine(sc.distance, { heat: policy }))
    // Propulsion on or off.
    if (A.prop) await lever({ kind: 'prop', on: !wantA, typeId: A.prop.typeId }, combatant(A, !wantA), mine(sc.distance, { wantProp: !wantA, speed: appliedSpeed(A, B, sc, !wantA) }))
    // The range you hold (an orbit stays an orbit).
    const behavior = sc.behaviorA === 'orbit' ? 'orbit' : 'keep'
    const held = sc.rangeA ?? sc.distance
    for (const range of rangesFor(A.base, held).filter((r) => r !== held).slice(0, 10)) {
      await lever({ kind: 'range', behavior, range }, you, mine(sc.distance, { behavior, range }))
    }
    return { byDistance, current: summaryOf(nowTl), levers, tried }
  } catch (e) {
    if (e === SUPERSEDED) return null
    throw e
  }
}
