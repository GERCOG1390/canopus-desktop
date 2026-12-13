import type { DroneEffect, FitSpec, FitStats, LayerStats, ModuleResult, SkillSource, Slot, WeaponStats, TacticalModule } from '../../shared/fit'
import { ecmJamChance, neutBite } from '../../shared/projectedRules.ts'
import { EWAR_BONUS, projectedFromFit, projectedValue } from './projected'
import { burstBuffs, burstBuffsOfFit } from './fleet'
import type { SdeDb } from '../../shared/sde'
import { Dogma, shipModes, stackingProduct, type Item } from './engine'
import { capacitorStability } from '../../shared/fitRules'

const A = {
  mass: 4,
  hp: 9,
  heatDissipationRateHi: 1179,
  heatAbsorbtionRateModifier: 1180,
  heatDissipationRateMed: 1196,
  heatDissipationRateLow: 1198,
  heatDamage: 1211,
  heatGenerationMultiplier: 1224,
  heatAttenuationHi: 1259,
  heatAttenuationMed: 1261,
  heatAttenuationLow: 1262,
  powerOutput: 11,
  lowSlots: 12,
  medSlots: 13,
  hiSlots: 14,
  power: 30,
  maxVelocity: 37,
  capacity: 38,
  cpuOutput: 48,
  cpu: 50,
  speed: 51,
  maxRange: 54,
  rechargeRate: 55,
  damageMultiplier: 64,
  shieldBonus: 68,
  agility: 70,
  maxTargetRange: 76,
  structureDamageAmount: 83,
  armorDamageAmount: 84,
  launcherSlotsLeft: 101,
  turretSlotsLeft: 102,
  emDamage: 114,
  explosiveDamage: 116,
  kineticDamage: 117,
  thermalDamage: 118,
  falloff: 158,
  trackingSpeed: 160,
  optimalSigRadius: 620,
  volume: 161,
  maxLockedTargets: 192,
  missileDamageMultiplier: 212,
  shieldCapacity: 263,
  armorHP: 265,
  explosionDelay: 281,
  droneCapacity: 283,
  maxActiveDrones: 352,
  shieldRechargeRate: 479,
  capacitorCapacity: 482,
  signatureRadius: 552,
  scanResolution: 564,
  warpSpeedMultiplier: 600,
  explosionVelocity: 653,
  explosionRadius: 654,
  upgradeCapacity: 1132,
  rigSlots: 1137,
  upgradeCost: 1153,
  droneBandwidth: 1271,
  droneBandwidthUsed: 1272,
  baseWarpSpeed: 1281,
  maxSubSystems: 1367,
  maxGroupFitted: 1544,
  rigSize: 1547,
  maxGroupActive: 763,
  aoeDamageReductionFactor: 1353,
  reloadTime: 1795,
  crystalsGetDamaged: 786,
  capacitorBonus: 67
}

const RESONANCE = {
  shield: [271, 274, 273, 272],
  armor: [267, 270, 269, 268],
  hull: [113, 110, 109, 111]
} as const

/** Sensor strength attribute → the ECM strength attribute that works against it */
const ECM_FOR_SENSOR: Record<number, number> = { 208: 241, 209: 239, 210: 240, 211: 238 }
const SENSORS: [number, string][] = [
  [208, 'Радар'],
  [209, 'Ладар'],
  [210, 'Магнитометрия'],
  [211, 'Гравиметрия']
]

const CAN_FIT_GROUP = [1298, 1299, 1300, 1872, 1879, 1880, 1881, 2065, 2396, 2476, 2477, 2478, 2479, 2480, 2481, 2482, 2483, 2484]
const CAN_FIT_TYPE = [1302, 1303, 1304, 1305, 1944, 2103, 2463, 2486, 2487, 2488, 2758]

const EFFECT = { turretFitted: 42, launcherFitted: 40, targetAttack: 10, projectileFired: 34, useMissiles: 101, disintegrator: 6995, vorton: 8037, smartbomb: 38 }
/** Ancillary armor repairers: repair multiplier with nanite paste loaded; disintegrator spool-up */
const ATTR_CHARGED_ARMOR_MULT = 1886
const ATTR_SPOOL_MAX = 2734
const ATTR_SPOOL_STEP = 2733
/** Charges an ancillary repairer burns per cycle */
const ATTR_CHARGE_RATE = 56
const ATTR_NEUT_RESIST = 2045
/** stasisWebifierResistance, targetPainterResistance, remoteRepairImpedance: 1 = none resisted */
const ATTR_WEB_RESIST = 2115
const ATTR_PAINT_RESIST = 2114
const ATTR_REP_IMPEDANCE = 2116
/** sensorDampenerResistance, weaponDisruptionResistance, ECMResistance */
const ATTR_DAMP_RESIST = 2112
const ATTR_DISRUPT_RESIST = 2113
const ATTR_ECM_RESIST = 2253
const SKILL_GUNNERY = 3300
const SKILL_MISSILES = 3319
const ATTR_RAH_SHIFT = 1849
const ATTR_EMP_RANGE = 99
const ATTR_AOE_VELOCITY = 653
const ATTR_AOE_CLOUD = 654
const ATTR_AOE_DRF = 1353

const ATTR_FITS_TO_SHIP_TYPE = 1380
const ATTR_SUBSYSTEM_SLOT = 1366
const subsystemKindsCache = new WeakMap<SdeDb, Map<number, number>>()

/**
 * Subsystem slots of a T3 hull: one per kind of subsystem made for it (core, defensive, offensive,
 * propulsion). The hulls' own maxSubSystems attribute still says 5 from before the Electronics
 * subsystems were removed; the game shows 4.
 */
export function subsystemSlots(db: SdeDb, shipTypeId: number): number {
  let byShip = subsystemKindsCache.get(db)
  if (!byShip) {
    const kinds = new Map<number, Set<number>>()
    for (const [id, dg] of Object.entries(db.dogma)) {
      const ship = dg.a[ATTR_FITS_TO_SHIP_TYPE]
      const slot = dg.a[ATTR_SUBSYSTEM_SLOT]
      if (!ship || !slot || !db.types[Number(id)]?.pub) continue
      const set = kinds.get(ship) ?? new Set<number>()
      set.add(slot)
      kinds.set(ship, set)
    }
    byShip = new Map([...kinds].map(([ship, set]) => [ship, set.size]))
    subsystemKindsCache.set(db, byShip)
  }
  return byShip.get(shipTypeId) ?? 0
}

export function calculate(db: SdeDb, spec: FitSpec, skills: SkillSource, extraShipAttrs: number[] = []): FitStats {
  const dogma = new Dogma(db, spec.shipTypeId, skills)
  spec.modules.forEach((m, i) => dogma.addModule(m.typeId, m.slot, m.state, m.chargeTypeId, i, m.mutated?.attrs))
  spec.drones.forEach((d, i) => dogma.addDrone(d.typeId, d.count, Math.min(d.active, d.count), i))
  spec.implants.forEach((id) => dogma.addImplant(id))
  spec.boosters?.forEach((b) => dogma.addBooster(b.typeId, b.side))
  // Tactical destroyers always fly in a mode: the chosen one, else Defense.
  const mode = spec.mode ?? shipModes(db, spec.shipTypeId)[0]?.id
  if (mode) dogma.setMode(mode)
  if (spec.environment) dogma.setEnvironment(spec.environment)
  if (spec.fleet?.bursts.length) dogma.addFleetBuffs(burstBuffs(db, spec.fleet))
  spec.boosterFits?.forEach((f) => dogma.addFleetBuffs(burstBuffsOfFit(db, f)))
  const projected = [
    ...(spec.projected ?? []).flatMap((p) => {
      const v = projectedValue(db, p.typeId, p.shipTypeId, p.chargeTypeId)
      return v ? Array.from({ length: Math.max(0, p.count) }, () => v) : []
    }),
    ...(spec.projectedFits ?? []).flatMap((p) => {
      const list = projectedFromFit(db, p.fit)
      return Array.from({ length: Math.max(0, p.count) }, () => list).flat()
    })
  ]
  for (const p of projected) {
    if (p.kind === 'web') dogma.projected.push({ attr: A.maxVelocity, value: p.amount, resist: ATTR_WEB_RESIST })
    if (p.kind === 'paint') dogma.projected.push({ attr: A.signatureRadius, value: p.amount, resist: ATTR_PAINT_RESIST })
    const on = p.kind === 'td' ? { items: 'module' as const, skill: SKILL_GUNNERY } : p.kind === 'gd' ? { items: 'charge' as const, skill: SKILL_MISSILES } : undefined
    if (p.kind === 'damp' || p.kind === 'td' || p.kind === 'gd') {
      for (const [src, attr] of EWAR_BONUS[p.kind]!) {
        const value = p.bonuses?.[src]
        if (value) dogma.projected.push({ attr, value, resist: p.kind === 'damp' ? ATTR_DAMP_RESIST : ATTR_DISRUPT_RESIST, ...(on ? { on } : {}) })
      }
    }
  }
  dogma.link()

  const ship = dogma.ship
  const a = (item: Item, attr: number) => dogma.attr(item, attr)
  const online = (m: Item) => m.state !== 'offline'
  const activeState = (m: Item) => m.state === 'active' || m.state === 'overload'
  const problems: string[] = []

  // ---------- Fitting resources ----------
  const slots: Record<Slot, number> = {
    hi: a(ship, A.hiSlots),
    med: a(ship, A.medSlots),
    lo: a(ship, A.lowSlots),
    rig: a(ship, A.rigSlots),
    sub: a(ship, A.maxSubSystems) > 0 ? Math.min(a(ship, A.maxSubSystems), subsystemSlots(db, spec.shipTypeId) || a(ship, A.maxSubSystems)) : 0
  }
  const hasEffect = (m: Item, e: number) => m.effects.includes(e)
  const cpuUsed = dogma.modules.filter(online).reduce((s, m) => s + a(m, A.cpu), 0)
  const powerUsed = dogma.modules.filter(online).reduce((s, m) => s + a(m, A.power), 0)
  const calibrationUsed = dogma.modules.filter((m) => m.slot === 'rig').reduce((s, m) => s + a(m, A.upgradeCost), 0)
  const turretsUsed = dogma.modules.filter((m) => hasEffect(m, EFFECT.turretFitted)).length
  const launchersUsed = dogma.modules.filter((m) => hasEffect(m, EFFECT.launcherFitted)).length
  const droneVolume = dogma.drones.reduce((s, d) => s + (db.types[d.typeId]?.vol ?? 0) * (d.count ?? 0), 0)
  const bandwidthUsed = dogma.drones.reduce((s, d) => s + a(d, A.droneBandwidthUsed) * (d.active ?? 0), 0)
  const activeDrones = dogma.drones.reduce((s, d) => s + (d.active ?? 0), 0)

  const res = {
    cpu: { used: cpuUsed, total: a(ship, A.cpuOutput) },
    power: { used: powerUsed, total: a(ship, A.powerOutput) },
    calibration: { used: calibrationUsed, total: a(ship, A.upgradeCapacity) },
    turrets: { used: turretsUsed, total: a(ship, A.turretSlotsLeft) },
    launchers: { used: launchersUsed, total: a(ship, A.launcherSlotsLeft) },
    droneBay: { used: droneVolume, total: a(ship, A.droneCapacity) },
    droneBandwidth: { used: bandwidthUsed, total: a(ship, A.droneBandwidth) }
  }
  const maxActiveDrones = a(dogma.char, A.maxActiveDrones)

  for (const slot of ['hi', 'med', 'lo', 'rig', 'sub'] as Slot[]) {
    const n = dogma.modules.filter((m) => m.slot === slot).length
    if (n > slots[slot]) problems.push(`Слишком много модулей в слотах «${slot}»: ${n} из ${slots[slot]}`)
  }
  if (res.cpu.used > res.cpu.total + 1e-6) problems.push('Не хватает CPU')
  if (res.power.used > res.power.total + 1e-6) problems.push('Не хватает мощности реактора (PG)')
  if (res.calibration.used > res.calibration.total + 1e-6) problems.push('Не хватает калибровки для ригов')
  if (turretsUsed > res.turrets.total) problems.push('Не хватает точек монтажа турелей')
  if (launchersUsed > res.launchers.total) problems.push('Не хватает точек монтажа пусковых установок')
  if (droneVolume > res.droneBay.total + 1e-6) problems.push('Дроны не помещаются в отсек')
  if (bandwidthUsed > res.droneBandwidth.total + 1e-6) problems.push('Не хватает пропускной способности для дронов')
  if (activeDrones > maxActiveDrones) problems.push(`Можно запустить не больше ${maxActiveDrones} дронов`)

  // ---------- Heat ----------
  const heatOf = (m: Item): ModuleResult['heat'] => {
    const absorb = a(m, A.heatAbsorbtionRateModifier)
    const damage = a(m, A.heatDamage)
    return { hp: a(m, A.hp), ...(absorb > 0 && damage > 0 ? { absorb, damage } : {}) }
  }

  // ---------- Per-module checks ----------
  const shipType = db.types[spec.shipTypeId]
  const moduleResults: ModuleResult[] = dogma.modules.map((m) => {
    const p: string[] = []
    const base = m.base
    const groups = CAN_FIT_GROUP.map((x) => base[x]).filter(Boolean)
    const types = CAN_FIT_TYPE.map((x) => base[x]).filter(Boolean)
    if ((groups.length || types.length) && !groups.includes(shipType?.g ?? -1) && !types.includes(spec.shipTypeId)) {
      p.push('Нельзя установить на этот корабль')
    }
    if (m.slot === 'rig' && base[A.rigSize] && a(ship, A.rigSize) && base[A.rigSize] !== a(ship, A.rigSize)) p.push('Неподходящий размер рига')
    const maxFitted = base[A.maxGroupFitted]
    if (maxFitted && dogma.modules.filter((x) => x.group === m.group).length > maxFitted) p.push(`Можно установить не больше ${maxFitted} модулей этой группы`)
    const maxActive = base[A.maxGroupActive]
    if (maxActive && activeState(m) && dogma.modules.filter((x) => x.group === m.group && activeState(x)).length > maxActive) {
      p.push(`Активным может быть не больше ${maxActive} модулей этой группы`)
    }
    const { cycle, capPerSecond, occasional } = cycleAndCap(dogma, m)
    return {
      index: m.index!,
      occasional: occasional || undefined,
      cpu: a(m, A.cpu),
      power: a(m, A.power),
      cycle,
      capPerSecond: activeState(m) ? capPerSecond : 0,
      problems: p,
      optimal: a(m, A.maxRange) || undefined,
      falloff: a(m, A.falloff) || undefined,
      tactical: tacticalOf(dogma, m),
      heat: m.slot === 'hi' || m.slot === 'med' || m.slot === 'lo' ? heatOf(m) : undefined
    }
  })
  moduleResults.forEach((r) => r.problems.forEach((p) => problems.push(`${db.types[spec.modules[r.index].typeId]?.n[0]}: ${p}`)))

  // ---------- Defense ----------
  const layer = (hpAttr: number, resonances: readonly number[], entity = ship): LayerStats => {
    const hp = a(entity, hpAttr)
    const r = resonances.map((x) => a(entity, x)) as [number, number, number, number]
    const avg = r.reduce((s, x) => s + x, 0) / 4
    return { hp, resist: r.map((x) => 1 - x) as LayerStats['resist'], ehp: avg > 0 ? hp / avg : hp }
  }
  const shield = layer(A.shieldCapacity, RESONANCE.shield)
  const armor = layer(A.armorHP, RESONANCE.armor)
  const hull = layer(A.hp, RESONANCE.hull)
  const shieldRechargeSec = a(ship, A.shieldRechargeRate) / 1000

  let shieldBoost = 0
  let armorRepair = 0
  let hullRepair = 0
  const repairers: FitStats['defense']['repairers'] = []
  /** Cycles a load of charges lasts for an ancillary repairer, and the reload after it. */
  const load = (m: Item): { shots?: number; reloadSec?: number } => {
    if (!m.other) return {}
    const vol = db.types[m.other.typeId]?.vol ?? 0
    const perCycle = a(m, ATTR_CHARGE_RATE) || 1
    const shots = vol > 0 ? Math.floor((db.types[m.typeId]?.cap ?? 0) / vol / perCycle + 1e-9) : 0
    return shots > 0 ? { shots, reloadSec: a(m, A.reloadTime) / 1000 } : {}
  }
  // A capacitor booster's charges run out in a fight.
  for (const m of dogma.modules.filter(activeState)) {
    if (defaultEffectName(dogma, m) !== 'powerBooster') continue
    const r = moduleResults.find((x) => x.index === m.index)
    if (r) Object.assign(r, load(m))
  }
  for (const m of dogma.modules.filter(activeState)) {
    const e = defaultEffectName(dogma, m)
    const { cycle } = cycleAndCap(dogma, m)
    if (!cycle) continue
    if (e === 'shieldBoosting' || e === 'fueledShieldBoosting') {
      const amount = a(m, A.shieldBonus)
      shieldBoost += amount / cycle
      repairers.push({ index: m.index!, layer: 'shield', amount, cycle, ...(e === 'fueledShieldBoosting' ? load(m) : {}) })
    }
    if (e === 'armorRepair') {
      const amount = a(m, A.armorDamageAmount)
      armorRepair += amount / cycle
      repairers.push({ index: m.index!, layer: 'armor', amount, cycle })
    }
    // Ancillary armor repairers repair three times as much with nanite paste loaded.
    if (e === 'fueledArmorRepair') {
      const amount = a(m, A.armorDamageAmount) * (m.other ? a(m, ATTR_CHARGED_ARMOR_MULT) || 1 : 1)
      armorRepair += amount / cycle
      repairers.push({ index: m.index!, layer: 'armor', amount, cycle, ...load(m) })
    }
    if (e === 'structureRepair') {
      const amount = a(m, A.structureDamageAmount)
      hullRepair += amount / cycle
      repairers.push({ index: m.index!, layer: 'hull', amount, cycle })
    }
  }
  // A running RAH, split from the rest of the armor resonances (em, thermal, kinetic, explosive).
  let rah: FitStats['defense']['rah']
  const rahModule = dogma.modules.filter(activeState).find((m) => defaultEffectName(dogma, m) === 'adaptiveArmorHardener')
  if (rahModule) {
    const parts = RESONANCE.armor.map((attr) => dogma.penalisedPeers(ship, attr, rahModule))
    rah = {
      index: rahModule.index!,
      cycle: cycleAndCap(dogma, rahModule).cycle,
      shift: a(rahModule, ATTR_RAH_SHIFT) / 100,
      start: RESONANCE.armor.map((attr) => a(rahModule, attr)),
      rest: parts.map((p) => p.rest),
      peers: parts.map((p) => p.peers)
    }
  }

  // An assault damage control: a burst of resists for a few seconds, then a long wait. The fight switches it itself.
  let adc: FitStats['defense']['adc']
  const adcModule = dogma.modules.find((m) => m.state !== 'offline' && defaultEffectName(dogma, m) === 'moduleBonusAssaultDamageControl')
  if (adcModule) {
    const e = dogma.defaultEffect(adcModule)!
    adc = {
      index: adcModule.index!,
      typeId: adcModule.typeId,
      on: activeState(adcModule),
      duration: dogma.attr(adcModule, e.dur!) / 1000,
      delay: dogma.attr(adcModule, REACTIVATION_DELAY) / 1000,
      need: e.dis ? dogma.attr(adcModule, e.dis) : 0
    }
  }

  // Remote repairs others give the fit, cut by its remote repair impedance.
  const impedance = a(ship, ATTR_REP_IMPEDANCE) || 1
  const incoming = (kind: string) => projected.filter((p) => p.kind === kind && p.cycle > 0).reduce((s, p) => s + (p.amount / p.cycle) * impedance, 0)
  const remoteShield = incoming('shieldRep')
  const remoteArmor = incoming('armorRep')
  shieldBoost += remoteShield
  armorRepair += remoteArmor

  const avgRes = (l: LayerStats) => 1 - l.resist.reduce((s, x) => s + x, 0) / 4
  const activeTankEhp = shieldBoost / (avgRes(shield) || 1) + armorRepair / (avgRes(armor) || 1) + hullRepair / (avgRes(hull) || 1)

  // ---------- Capacitor ----------
  const capacity = a(ship, A.capacitorCapacity)
  const rechargeSec = a(ship, A.rechargeRate) / 1000
  const usePerSecond = moduleResults.reduce((s, r) => s + (r.shots && r.reloadSec ? (r.capPerSecond * r.cycle * r.shots) / (r.shots * r.cycle + r.reloadSec) : r.capPerSecond), 0)
  // Each active module takes its whole cost when it cycles, like the game (and Pyfa) count it.
  const drains = moduleResults.filter((r) => r.capPerSecond && r.cycle).map((r) => ({ need: r.capPerSecond * r.cycle, cycle: r.cycle, occasional: r.occasional, shots: r.shots, reloadSec: r.reloadSec }))
  // Neutralizers on the fit drain each cycle, cut by its resistance to energy warfare.
  const neutResistance = a(ship, ATTR_NEUT_RESIST) || 1
  const neuts = projected.filter((p) => p.kind === 'neut' && p.cycle > 0)
  const signature = a(ship, A.signatureRadius)
  for (const p of neuts) drains.push({ need: neutBite(p.amount, neutResistance, signature, p.sigRes), cycle: p.cycle, occasional: undefined, shots: undefined, reloadSec: undefined })
  const neutPerSec = neuts.reduce((s, p) => s + neutBite(p.amount, neutResistance, signature, p.sigRes) / p.cycle, 0)
  const capacitor = capacitorStability(capacity, rechargeSec, drains)

  // ---------- Offense ----------
  const weapons: WeaponStats[] = []
  const dmgAttrs = [A.emDamage, A.thermalDamage, A.kineticDamage, A.explosiveDamage]
  /**
   * DPS with reloads: the weapon fires a full load (module capacity / charge volume), then reloads.
   * Frequency crystals are not used up, so lasers never stop to reload.
   */
  const loadOf = (m: Item, charge: Item): { shots?: number; reloadSec?: number } => {
    const cap = db.types[m.typeId]?.cap ?? 0
    const vol = db.types[charge.typeId]?.vol ?? 0
    const crystal = db.dogma[charge.typeId]?.a[A.crystalsGetDamaged] !== undefined
    const shots = vol > 0 ? Math.floor(cap / vol + 1e-9) : 0
    const reload = a(m, A.reloadTime) / 1000
    return crystal || shots <= 0 || !reload ? {} : { shots, reloadSec: reload }
  }
  const withReload = (m: Item, charge: Item, volley: number, cycle: number): number => {
    const { shots, reloadSec } = loadOf(m, charge)
    if (!shots) return volley / cycle
    return (volley * shots) / (shots * cycle + (reloadSec as number))
  }
  for (const m of dogma.modules.filter(activeState)) {
    // Smartbombs: damage of their own, every cycle, to everything within their radius.
    if (hasEffect(m, EFFECT.smartbomb)) {
      const cycle = a(m, 73) / 1000
      const damage = dmgAttrs.map((x) => a(m, x)) as WeaponStats['damage']
      const volley = damage.reduce((s, x) => s + x, 0)
      if (cycle && volley)
        weapons.push({ moduleIndex: m.index!, typeId: m.typeId, kind: 'smartbomb', count: 1, volley, dps: volley / cycle, dpsReload: volley / cycle, damage, cycle, optimal: a(m, ATTR_EMP_RANGE) })
      continue
    }
    const charge = m.other
    const isDisintegrator = hasEffect(m, EFFECT.disintegrator)
    const isTurret = hasEffect(m, EFFECT.targetAttack) || hasEffect(m, EFFECT.projectileFired) || isDisintegrator
    const isMissile = hasEffect(m, EFFECT.useMissiles)
    const isVorton = hasEffect(m, EFFECT.vorton)
    if (!charge || (!isTurret && !isMissile && !isVorton)) continue
    const cycle = a(m, A.speed) / 1000
    if (!cycle) continue
    if (isTurret) {
      const mult = a(m, A.damageMultiplier)
      const damage = dmgAttrs.map((x) => a(charge, x) * mult) as WeaponStats['damage']
      const volley = damage.reduce((s, x) => s + x, 0)
      weapons.push({
        moduleIndex: m.index!,
        typeId: m.typeId,
        chargeTypeId: charge.typeId,
        kind: 'turret',
        count: 1,
        volley,
        dps: volley / cycle,
        dpsReload: withReload(m, charge, volley, cycle),
        ...loadOf(m, charge),
        damage,
        cycle,
        optimal: a(m, A.maxRange),
        falloff: a(m, A.falloff),
        tracking: a(m, A.trackingSpeed),
        optimalSigRadius: a(m, A.optimalSigRadius) || undefined,
        // The game's fitting window shows disintegrators before they spool up; the bonus comes with time on target.
        spoolMax: isDisintegrator ? a(m, ATTR_SPOOL_MAX) || undefined : undefined,
        spoolPerCycle: isDisintegrator ? a(m, ATTR_SPOOL_STEP) || undefined : undefined
      })
    } else if (isVorton) {
      // Vorton projectors: charge damage x the projector's multiplier, applied like missiles (explosion radius and speed).
      const damage = dmgAttrs.map((x) => a(charge, x) * a(m, A.damageMultiplier)) as WeaponStats['damage']
      const volley = damage.reduce((s, x) => s + x, 0)
      weapons.push({
        moduleIndex: m.index!,
        typeId: m.typeId,
        chargeTypeId: charge.typeId,
        kind: 'vorton',
        count: 1,
        volley,
        dps: volley / cycle,
        dpsReload: withReload(m, charge, volley, cycle),
        ...loadOf(m, charge),
        damage,
        cycle,
        optimal: a(m, A.maxRange),
        explosionRadius: a(m, ATTR_AOE_CLOUD),
        explosionVelocity: a(m, ATTR_AOE_VELOCITY),
        drf: a(m, ATTR_AOE_DRF)
      })
    } else {
      const mult = a(dogma.char, A.missileDamageMultiplier) || 1
      const damage = dmgAttrs.map((x) => a(charge, x) * mult) as WeaponStats['damage']
      const volley = damage.reduce((s, x) => s + x, 0)
      weapons.push({
        moduleIndex: m.index!,
        typeId: m.typeId,
        chargeTypeId: charge.typeId,
        kind: 'missile',
        count: 1,
        volley,
        dps: volley / cycle,
        dpsReload: withReload(m, charge, volley, cycle),
        ...loadOf(m, charge),
        damage,
        cycle,
        optimal: (a(charge, A.maxVelocity) * a(charge, A.explosionDelay)) / 1000,
        explosionRadius: a(charge, A.explosionRadius),
        explosionVelocity: a(charge, A.explosionVelocity),
        drf: a(charge, A.aoeDamageReductionFactor),
        missileVelocity: a(charge, A.maxVelocity)
      })
    }
  }
  const supportDrones: WeaponStats[] = []
  for (const d of dogma.drones) {
    if (!d.active) continue
    const effect = droneEffect(dogma, d)
    const cycle = effect?.kind === 'ecm' ? a(d, 929) / 1000 : effect?.kind === 'neut' ? effect.cycle : a(d, effect ? 73 : A.speed) / 1000
    const mult = a(d, A.damageMultiplier)
    const damage = dmgAttrs.map((x) => a(d, x) * mult * (d.active ?? 0)) as WeaponStats['damage']
    const volley = damage.reduce((s, x) => s + x, 0)
    if (!cycle || (!volley && !effect)) continue
    const list = effect ? supportDrones : weapons
    list.push({
      drone: {
        shield: layer(A.shieldCapacity, RESONANCE.shield, d),
        armor: layer(A.armorHP, RESONANCE.armor, d),
        hull: layer(A.hp, RESONANCE.hull, d),
        shieldRechargeSec: a(d, A.shieldRechargeRate) / 1000,
        orbit: a(d, 416), cruise: a(d, 508), effect
      },
      moduleIndex: d.index!,
      typeId: d.typeId,
      kind: 'drone',
      count: d.active ?? 0,
      volley,
      dps: volley / cycle,
      dpsReload: volley / cycle,
      damage,
      cycle,
      optimal: a(d, A.maxRange),
      falloff: a(d, A.falloff),
      tracking: a(d, A.trackingSpeed),
      optimalSigRadius: a(d, A.optimalSigRadius) || undefined,
      speed: a(d, A.maxVelocity)
    })
  }
  const sumDps = (kind: WeaponStats['kind']) => weapons.filter((w) => w.kind === kind).reduce((s, w) => s + w.dps, 0)

  // ---------- Navigation & targeting ----------
  const mass = a(ship, A.mass)
  const agility = a(ship, A.agility)
  const sensor = SENSORS.map(([id, name]) => [a(ship, id), name] as [number, string]).sort((x, y) => y[0] - x[0])[0]
  const sensorId = [...SENSORS].sort((x, y) => a(ship, y[0]) - a(ship, x[0]))[0][0]

  const shipAttrs: Record<number, number> = {}
  for (const id of extraShipAttrs) shipAttrs[id] = a(ship, id)

  return {
    heat: {
      generation: a(ship, A.heatGenerationMultiplier),
      racks: {
        hi: { dissipation: a(ship, A.heatDissipationRateHi), attenuation: a(ship, A.heatAttenuationHi) },
        med: { dissipation: a(ship, A.heatDissipationRateMed), attenuation: a(ship, A.heatAttenuationMed) },
        lo: { dissipation: a(ship, A.heatDissipationRateLow), attenuation: a(ship, A.heatAttenuationLow) }
      },
      slots: slots.hi + slots.med + slots.lo + slots.rig
    },
    ship: { slots, ...res, maxActiveDrones, cargo: a(ship, A.capacity) },
    boosters: dogma.implants
      .filter((i) => i.off)
      .map((i) => {
        const srcs = i.effects.flatMap((e) => db.effects[e]?.mods ?? []).flatMap((m) => (m.src === undefined ? [] : [m.src]))
        const chanceAttrs = Object.keys(i.base).map(Number).filter((id) => /^boosterEffectChance\d$/.test(db.attributes[id]?.name ?? ''))
        return { typeId: i.typeId, values: Object.fromEntries(srcs.map((id) => [id, a(i, id)])), chance: Math.max(0, ...chanceAttrs.map((id) => a(i, id))) }
      }),
    defense: {
      shield,
      armor,
      hull,
      ehp: shield.ehp + armor.ehp + hull.ehp,
      hp: shield.hp + armor.hp + hull.hp,
      shieldRechargeSec,
      passiveShieldRegen: shieldRechargeSec ? (2.5 * shield.hp) / shieldRechargeSec : 0,
      shieldBoost,
      armorRepair,
      hullRepair,
      activeTankEhp,
      repairers,
      rah,
      adc,
      neutResist: a(ship, ATTR_NEUT_RESIST) || 1,
      disruptResist: a(ship, ATTR_DISRUPT_RESIST) || 1,
      ecmResist: a(ship, ATTR_ECM_RESIST) || 1,
      webResist: a(ship, ATTR_WEB_RESIST) || 1,
      paintResist: a(ship, ATTR_PAINT_RESIST) || 1,
      dampResist: a(ship, ATTR_DAMP_RESIST) || 1
    },
    capacitor: { capacity, rechargeSec, usePerSecond: usePerSecond + neutPerSec, ...capacitor, onCharges: moduleResults.some((r) => r.capPerSecond < 0) },
    offense: {
      weapons,
      supportDrones,
      totalDps: weapons.reduce((s, w) => s + w.dps, 0),
      totalDpsReload: weapons.reduce((s, w) => s + w.dpsReload, 0),
      totalVolley: weapons.reduce((s, w) => s + w.volley, 0),
      turretDps: sumDps('turret'),
      missileDps: sumDps('missile'),
      droneDps: sumDps('drone')
    },
    navigation: {
      maxVelocity: a(ship, A.maxVelocity),
      agility,
      mass,
      alignSec: (Math.log(4) * agility * mass) / 1_000_000,
      warpSpeed: a(ship, A.warpSpeedMultiplier) * (a(ship, A.baseWarpSpeed) || 1),
      signatureRadius: a(ship, A.signatureRadius)
    },
    targeting: {
      maxRange: a(ship, A.maxTargetRange),
      scanResolution: a(ship, A.scanResolution),
      maxTargets: Math.min(a(ship, A.maxLockedTargets), a(dogma.char, A.maxLockedTargets) || Infinity),
      sensorStrength: sensor[0],
      sensorType: sensor[1],
      droneControlRange: a(dogma.char, 458)
    },
    modules: moduleResults,
    projected: projected.length
      ? {
          speedMult: stackingProduct(projected.filter((p) => p.kind === 'web').map((p) => 1 + (p.amount * (a(ship, ATTR_WEB_RESIST) || 1)) / 100)),
          sigMult: stackingProduct(projected.filter((p) => p.kind === 'paint').map((p) => 1 + (p.amount * (a(ship, ATTR_PAINT_RESIST) || 1)) / 100)),
          shieldRep: remoteShield,
          armorRep: remoteArmor,
          neut: neutPerSec,
          lockMult: stackingProduct(projected.filter((p) => p.kind === 'damp').map((p) => 1 + ((p.bonuses?.[309] ?? 0) * (a(ship, ATTR_DAMP_RESIST) || 1)) / 100)),
          scanMult: stackingProduct(projected.filter((p) => p.kind === 'damp').map((p) => 1 + ((p.bonuses?.[566] ?? 0) * (a(ship, ATTR_DAMP_RESIST) || 1)) / 100)),
          disruptors: projected.filter((p) => p.kind === 'td' || p.kind === 'gd').length,
          ecmChance: ecmJamChance(
            projected.filter((p) => p.kind === 'ecm').map((p) => p.bonuses?.[ECM_FOR_SENSOR[sensorId]] ?? 0),
            a(ship, ATTR_ECM_RESIST) || 1,
            a(ship, sensorId)
          )
        }
      : undefined,
    problems,
    shipAttrs
  }
}

const defaultEffectName = (dogma: Dogma, m: Item): string | undefined => dogma.defaultEffect(m)?.name

/** speedFactor, signatureRadiusBonus, maxRange, warpScrambleStrength, falloffEffectiveness */
const TA = { speedFactor: 20, sigBonus: 554, range: 54, scramStrength: 105, falloffEff: 2044, neutAmount: 97, nosAmount: 90, neutSigRes: 2451, nosOverride: 1945 }

/** Drone entity effects use different timing/range attributes from fitted modules. */
function droneEffect(dogma: Dogma, drone: Item): DroneEffect | undefined {
  const a = (attr: number) => dogma.attr(drone, attr)
  const reach = { range: a(54), falloff: a(2044) }
  for (const id of drone.effects) {
    switch (id) {
      case 6690: return { kind: 'web', strength: a(20), ...reach }
      case 6691: return { kind: 'neut', amount: a(97), cycle: a(942) / 1000, range: a(98), falloff: a(2044) }
      case 6692: return { kind: 'paint', strength: a(554), ...reach }
      case 6693: return { kind: 'damp', bonuses: { lockRange: a(309), scanResolution: a(566) }, ...reach }
      case 6694: return { kind: 'td', bonuses: { range: a(351), falloff: a(349), tracking: a(767) }, ...reach }
      // ECM drones have identical strength against all four sensor types.
      case 6695: return { kind: 'ecm', strength: a(238), range: a(936), falloff: a(953), jamSec: a(2822) / 1000 }
    }
  }
}

function tacticalOf(dogma: Dogma, m: Item): TacticalModule | undefined {
  const a = (id: number) => dogma.attr(m, id)
  switch (defaultEffectName(dogma, m)) {
    case 'remoteWebifierFalloff':
      return { kind: 'web', strength: a(TA.speedFactor), range: a(TA.range), falloff: a(TA.falloffEff) }
    case 'remoteTargetPaintFalloff':
      return { kind: 'paint', strength: a(TA.sigBonus), range: a(TA.range), falloff: a(TA.falloffEff) }
    case 'warpScrambleBlockMWDWithNPCEffect':
      return { kind: 'scram', strength: a(TA.scramStrength), range: a(TA.range) }
    case 'warpDisrupt':
      return { kind: 'point', strength: a(TA.scramStrength), range: a(TA.range) }
    case 'energyNeutralizerFalloff':
      return { kind: 'neut', sigRes: a(TA.neutSigRes) || undefined, amount: a(TA.neutAmount), range: a(TA.range), falloff: a(TA.falloffEff), cycle: cycleAndCap(dogma, m).cycle }
    case 'energyNosferatuFalloff':
      return { kind: 'nos', nosOverride: a(TA.nosOverride) > 0, sigRes: a(TA.neutSigRes) || undefined, amount: a(TA.nosAmount), range: a(TA.range), falloff: a(TA.falloffEff), cycle: cycleAndCap(dogma, m).cycle }
    case 'remoteSensorDampFalloff':
      return { kind: 'damp', range: a(TA.range), falloff: a(TA.falloffEff), bonuses: { lockRange: a(309), scanResolution: a(566) } }
    case 'shipModuleTrackingDisruptor':
      return { kind: 'td', range: a(TA.range), falloff: a(TA.falloffEff), bonuses: { range: a(351), falloff: a(349), tracking: a(767) } }
    case 'shipModuleGuidanceDisruptor':
      return { kind: 'gd', range: a(TA.range), falloff: a(TA.falloffEff), bonuses: { velocity: a(547), flightTime: a(596), explosionVelocity: a(847), explosionRadius: a(848) } }
    case 'moduleBonusMicrowarpdrive':
      return { kind: 'mwd' }
    case 'moduleBonusAfterburner':
      return { kind: 'ab' }
  }
  return undefined
}

/** moduleReactivationDelay, ms */
const REACTIVATION_DELAY = 669

function cycleAndCap(dogma: Dogma, m: Item): { cycle: number; capPerSecond: number; occasional?: boolean } {
  const e = dogma.defaultEffect(m)
  if (!e?.dur) return { cycle: 0, capPerSecond: 0 }
  const cycle = dogma.attr(m, e.dur) / 1000
  if (!cycle) return { cycle: 0, capPerSecond: 0 }
  let cap = e.dis ? dogma.attr(m, e.dis) : 0
  // Capacitor boosters inject charge instead of using it.
  if (e.name === 'powerBooster' && m.other) cap -= dogma.attr(m.other, A.capacitorBonus)
  // Ancillary shield boosters burn cap booster charges instead of capacitor while they have them.
  if (e.name === 'fueledShieldBoosting' && m.other) cap = 0
  // Modules with a reactivation delay (micro jump drives: 180 s) can only start again after it.
  const delay = dogma.attr(m, REACTIVATION_DELAY) / 1000
  const every = cycle + delay
  return { cycle: every, capPerSecond: cap / every, occasional: delay > 0 }
}

