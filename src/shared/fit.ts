// Fit description sent to the dogma engine, and the stats it returns.

import type { AttrChange } from './moduleCompare.ts'

export type Slot = 'hi' | 'med' | 'lo' | 'rig' | 'sub'
export type ModuleState = 'offline' | 'online' | 'active' | 'overload'

export interface FitModule {
  typeId: number
  slot: Slot
  state: ModuleState
  chargeTypeId?: number
  /** A mutated (abyssal) module: its rolled attribute values (id → value) over the base module's, and the mutaplasmid */
  mutated?: { attrs: Record<number, number>; mutaplasmid?: number }
}

export interface FitDrone {
  typeId: number
  count: number
  /** How many of them are launched and counted for DPS. */
  active: number
}

export interface FitBooster {
  typeId: number
  side?: number[]
}

/** A fleet booster: its ship, the burst charges it runs and its implants (a mindlink); skills all at V. */
export interface FleetBoost {
  shipTypeId: number
  bursts: number[]
  implants?: number[]
}

export type ProjectedKind = 'web' | 'paint' | 'shieldRep' | 'armorRep' | 'neut' | 'damp' | 'td' | 'gd' | 'ecm'

/** A module another ship runs on this fit, and how many of them */
export interface FitProjected {
  typeId: number
  count: number
  /** The hull carrying it, for its bonuses (none: a capsule) */
  shipTypeId?: number
  /** Its script (dampeners, disruptors): what it works on */
  chargeTypeId?: number
}

export interface FitSpec {
  shipTypeId: number
  name: string
  modules: FitModule[]
  drones: FitDrone[]
  implants: number[]
  /** Boosters taken: their bonus always, a side effect only when listed in `side` (effect ids) */
  boosters?: FitBooster[]
  cargo?: { typeId: number; qty: number }[]
  /** Tactical destroyer mode (type id); undefined = Defense */
  mode?: number
  /** Abyssal weather celestial (type id) the fit flies in; undefined = normal space */
  environment?: number
  /** Command bursts from a fleet booster */
  fleet?: FleetBoost
  /** Webs, painters, remote repairs and neuts other ships put on this fit */
  projected?: FitProjected[]
  /** Whole fits (logistics, recons) working on this one, and how many of each */
  projectedFits?: { fit: FitSpec; count: number }[]
  /** Booster fits: the command bursts they run */
  boosterFits?: FitSpec[]
}

/**
 * Skill levels to fit with: a map of skill → level, or every skill at one level (V unless `level` says otherwise:
 * "all IV" for a theorycraft pilot, as Pyfa's built-in characters). `overrides` (trial levels in the fitting) sets
 * some skills to another level on top of it.
 */
export type SkillSource = { mode: 'all5'; level?: number; overrides?: Record<number, number> } | { mode: 'char'; levels: Record<number, number> }

export interface ResourceUse {
  used: number
  total: number
}

export interface LayerStats {
  hp: number
  /** Resistances as fractions 0..1: em, thermal, kinetic, explosive. */
  resist: [number, number, number, number]
  ehp: number
}

export type DroneEffect =
  | Extract<TacticalModule, { kind: 'web' | 'paint' | 'td' | 'damp' | 'neut' | 'nos' }>
  | { kind: 'ecm'; strength: number; range: number; falloff: number; jamSec: number }

export interface DroneProfile {
  shield: LayerStats
  armor: LayerStats
  hull: LayerStats
  shieldRechargeSec: number
  orbit: number
  cruise: number
  effect?: DroneEffect
}

export interface WeaponStats {
  drone?: DroneProfile
  moduleIndex: number
  typeId: number
  chargeTypeId?: number
  kind: 'turret' | 'missile' | 'drone' | 'smartbomb' | 'vorton'
  count: number
  volley: number
  dps: number
  /** DPS counting the reload after each full load of charges (equal to dps when there is none) */
  dpsReload: number
  /** em, thermal, kinetic, explosive volley */
  damage: [number, number, number, number]
  cycle: number
  optimal?: number
  falloff?: number
  tracking?: number
  /** Signature resolution of this tracking value, metres (Dogma 620). */
  optimalSigRadius?: number
  explosionRadius?: number
  explosionVelocity?: number
  /** Missile damage reduction factor (drf) */
  drf?: number
  /** Missile flight speed, m/s (the range is speed × flight time) */
  missileVelocity?: number
  /** Drone speed, m/s */
  speed?: number
  /** Triglavian disintegrators: the damage bonus reached after spooling up (2.125 = +212.5%) */
  spoolMax?: number
  /** ...and how much of it each cycle adds */
  spoolPerCycle?: number
  /** Cycles a load of charges lasts; undefined when it never stops to reload */
  shots?: number
  reloadSec?: number
}

export interface ModuleResult {
  index: number
  cpu: number
  power: number
  capPerSecond: number
  cycle: number
  /** Problems that prevent fitting/onlining this module. */
  problems: string[]
  /** Used now and then (a reactivation delay, like a micro jump drive), not cycled all the time */
  occasional?: boolean
  /** Capacitor boosters: cycles a load of charges lasts, and the reload after it */
  shots?: number
  reloadSec?: number
  optimal?: number
  falloff?: number
  /** What the module does to a target or to its own ship's movement, for the combat simulator */
  tactical?: TacticalModule
  /**
   * Heat (overheating): the module's structure hit points, and for a module that can be overheated the rack heat
   * it adds per second while overheated (heatAbsorbtionRateModifier) and the damage one overheated cycle deals
   * (heatDamage, after Thermodynamics and hull bonuses).
   */
  heat?: { hp: number; absorb?: number; damage?: number }
}

/** A hull's heat figures, per rack: the game's attributes (EVE University, Overheating). */
export interface HeatHull {
  /** heatGenerationMultiplier: how fast the hull's racks heat up */
  generation: number
  racks: Record<'hi' | 'med' | 'lo', { dissipation: number; attenuation: number }>
  /** High, mid, low and rig slots together: the heat damage chance is scaled by online modules over this */
  slots: number
}

/** Webs, painters, scrams, points and propulsion, with their strength (skills applied) and reach. */
export type TacticalModule =
  | { kind: 'web' | 'paint'; strength: number; range: number; falloff: number }
  | { kind: 'scram' | 'point'; strength: number; range: number }
  | { kind: 'neut' | 'nos'; amount: number; sigRes?: number; nosOverride?: boolean; range: number; falloff: number; cycle: number }
  /**
   * Tracking disruptor (turrets: range, falloff, tracking) or guidance disruptor (missiles: velocity, flight time,
   * explosion velocity, explosion radius): each a change in %, with its script loaded.
   */
  | { kind: 'td'; range: number; falloff: number; bonuses: { range: number; falloff: number; tracking: number } }
  | { kind: 'gd'; range: number; falloff: number; bonuses: { velocity: number; flightTime: number; explosionVelocity: number; explosionRadius: number } }
  /** Sensor dampener: targeting range and scan resolution, each a change in %, with its script loaded */
  | { kind: 'damp'; range: number; falloff: number; bonuses: { lockRange: number; scanResolution: number } }
  | { kind: 'mwd' | 'ab' }

export interface FitStats {
  /** Heat figures of the hull, for the combat simulator's overheating */
  heat?: HeatHull
  ship: {
    slots: Record<Slot, number>
    turrets: ResourceUse
    launchers: ResourceUse
    cpu: ResourceUse
    power: ResourceUse
    calibration: ResourceUse
    droneBay: ResourceUse
    droneBandwidth: ResourceUse
    maxActiveDrones: number
    cargo: number
  }
  defense: {
    shield: LayerStats
    armor: LayerStats
    hull: LayerStats
    ehp: number
    hp: number
    shieldRechargeSec: number
    passiveShieldRegen: number
    /** Active repair per second (HP/s) */
    shieldBoost: number
    armorRepair: number
    hullRepair: number
    /** Effective (resist-weighted) active tank per second */
    activeTankEhp: number
    /** The same repairs one module at a time, for the combat timeline */
    repairers: { index: number; layer: 'shield' | 'armor' | 'hull'; amount: number; cycle: number; shots?: number; reloadSec?: number }[]
    /** Multiplier on incoming neuts and nosferatus, 1 = none resisted */
    neutResist: number
    /** Multiplier on incoming tracking and guidance disruption (weaponDisruptionResistance), 1 = none resisted */
    disruptResist?: number
    /** Multiplier on incoming sensor dampening (sensorDampenerResistance), 1 = none resisted */
    dampResist?: number
    ecmResist?: number
    webResist?: number
    paintResist?: number
    /** A running Reactive Armor Hardener, for the combat timeline */
    rah?: { index: number; cycle: number; shift: number; start: number[]; rest: number[]; peers: number[][] }
    /** An assault damage control fitted (not offline): whether it is switched on in these figures, how long it runs, s, the wait after, s, and its capacitor cost, GJ */
    adc?: { index: number; typeId: number; on: boolean; duration: number; delay: number; need: number }
  }
  /** The boosters taken, with skills applied: each attribute that gives or takes something, and the chance of a side effect */
  boosters?: { typeId: number; values: Record<number, number>; chance: number }[]
  capacitor: {
    capacity: number
    rechargeSec: number
    peakRecharge: number
    usePerSecond: number
    stable: boolean
    /** Stable level 0..1 when stable */
    stableLevel?: number
    /** Seconds until empty when not stable */
    lastsSec?: number
    /** Holds up only while a capacitor booster has charges */
    onCharges?: boolean
  }
  offense: {
    weapons: WeaponStats[]
    /** Non-damaging flights stay out of paper DPS and weapon lists. */
    supportDrones?: WeaponStats[]
    totalDps: number
    /** With reloads (turrets and launchers; drones don't reload) */
    totalDpsReload: number
    totalVolley: number
    turretDps: number
    missileDps: number
    droneDps: number
  }
  navigation: {
    maxVelocity: number
    agility: number
    mass: number
    alignSec: number
    warpSpeed: number
    signatureRadius: number
  }
  targeting: {
    maxRange: number
    scanResolution: number
    maxTargets: number
    sensorStrength: number
    sensorType: string
    /** How far drones can be controlled, m (a character attribute raised by skills) */
    droneControlRange: number
  }
  modules: ModuleResult[]
  /** What the projected modules do, after the hull's resistances to them */
  projected?: {
    /** Speed and signature multipliers (webs, painters) */
    speedMult: number
    sigMult: number
    /** Incoming repairs, HP/s */
    shieldRep: number
    armorRep: number
    /** Capacitor drained, GJ/s */
    neut: number
    /** Lock range and scan resolution multipliers (dampeners) */
    lockMult: number
    scanMult: number
    /** Turret and missile disruptors on the fit */
    disruptors: number
    /** Chance per cycle that the ECM on the fit breaks its locks, 0–1 */
    ecmChance: number
  }
  problems: string[]
  /** Final values of any requested ship attributes */
  shipAttrs: Record<number, number>
}

export interface FittableType {
  id: number
  slot: Slot | 'drone' | 'implant'
  g: number
  mg?: number
  turret?: boolean
  launcher?: boolean
  /** Meta group */
  meta?: number
  /** Can be activated (has a timed active effect) */
  act?: boolean
  /** Can be overheated */
  oh?: boolean
  /** Takes charges */
  charges?: boolean
  /** Emergency module that can't be cycled (e.g. Assault Damage Control): kept online by default */
  burst?: boolean
  /** Subsystem kind (subSystemSlot: core, defensive, offensive, propulsion) */
  ss?: number
  /** Implant slot 1–10 (implantness): one implant per slot */
  is?: number
}

export interface SavedFit extends FitSpec {
  id: string
  updated: string
}

/** The numbers the fit optimizer compares. */
export interface FitMetrics {
  dps: number
  ehp: number
  activeTank: number
  speed: number
  align: number
  lockRange: number
  scanRes: number
  signature: number
  /** Weapons, DPS-weighted: reach (optimal + falloff, missile range), turret tracking, missile explosion radius and speed */
  range: number
  tracking: number
  explosionRadius: number
  explosionVelocity: number
  capStable: boolean
  /** Stable level 0..1, or seconds the capacitor lasts */
  capLevel: number
  capLasts: number
  /** CPU, powergrid and calibration all fit */
  fits: boolean
}

/** All modules (or drones) of one type swapped for another of the same family (T1, T2, faction...). */
export interface FitVariant {
  from: number
  to: number
  kind: 'module' | 'drone'
  count: number
  metrics: FitMetrics
  /** What the module (or drone) itself does differently: range, strength, amount… (shared/moduleCompare) */
  own: AttrChange[]
  /** The character lacks a skill for it */
  missingSkills: boolean
}
