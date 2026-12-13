// Combat simulator: two fits against each other at a given geometry (distance, speeds, headings).

import type { Behavior, Timeline } from './combatTimeline'
import type { FitSpec, SkillSource } from './fit'
import type { HeatPolicy } from './heat.ts'

export interface CombatPilot {
  fit: FitSpec
  skills: SkillSource
}

/**
 * Geometry of the engagement. Headings are the angle between a ship's velocity and the line from
 * "you" to the opponent, in degrees (0 = straight at the opponent / away from you, 90 = sideways).
 * Two ships moving sideways in opposite directions (90 and 270) add up their transversal speed.
 */
export interface CombatScenario {
  /** Distance between the ships, m */
  distance: number
  /** Your speed, m/s */
  speedA: number
  headingA: number
  /** Opponent's speed, m/s */
  speedB: number
  headingB: number
  /** Signature radius overrides (e.g. a painted target), m; undefined = from the fit */
  sigA?: number
  sigB?: number
  /** Propulsion (MWD / afterburner) on or off; undefined = as in the fit */
  propA?: boolean
  propB?: boolean
  /** Use this side's webs, target painters and scramblers on the other; undefined = on */
  ewarA?: boolean
  ewarB?: boolean
  /** What each ship does once the fight starts; undefined = keeps its course and speed */
  behaviorA?: Behavior
  behaviorB?: Behavior
  /** Which way each orbit turns around the other ship, seen from above: 1 counter-clockwise, -1 clockwise; undefined = 1.
   * The same sense on both sides circles a shared centre; opposite senses fly side by side. */
  orbitDirA?: 1 | -1
  orbitDirB?: 1 | -1
  /** Orbit or keep-at-range distance, m; undefined = the starting distance */
  rangeA?: number
  rangeB?: number
  /** Overheating: off, until modules burn out, or racks taken off in time; undefined = as the fit is set */
  heatA?: HeatPolicy
  heatB?: HeatPolicy
  /** Which modules each side overheats (indexes in its fit); every one that can when not given */
  heatOnlyA?: number[]
  heatOnlyB?: number[]
}

/** Something one side's modules do to the other at the current distance. */
export interface CombatEffect {
  kind: 'web' | 'paint' | 'scram' | 'point' | 'neut' | 'nos' | 'td' | 'gd' | 'damp'
  typeId: number
  count: number
  /** Change applied, % (−60 for a web at full strength, +30 for a painter, −30 range for a disruptor), after falloff and stacking */
  value: number
  /** 1 within optimal, falling off beyond it, 0 out of reach */
  efficiency: number
  range: number
  falloff: number
}

/** One weapon group as it applies against the target. */
export interface AppliedWeapon {
  typeId: number
  chargeTypeId?: number
  kind: 'turret' | 'missile' | 'drone' | 'smartbomb' | 'vorton'
  count: number
  /** Paper DPS */
  dps: number
  /** DPS that lands, before the target's resists */
  applied: number
  /** applied / dps */
  factor: number
  /** Why application is reduced ("out of range", "tracking", "explosion radius"...) */
  limit?: string
  /** Bonus a spooling weapon works up to; the figures above are before it */
  spoolMax?: number
}

export interface CombatDirection {
  weapons: AppliedWeapon[]
  paperDps: number
  /** Landing DPS per damage type (em, thermal, kinetic, explosive), before resists */
  appliedByType: [number, number, number, number]
  applied: number
  /** DPS after the target's resists, per layer */
  effective: { shield: number; armor: number; hull: number }
  /** Target's repairs per layer (HP/s): shield boost + passive regen, armor and hull repair */
  repair: { shield: number; armor: number; hull: number }
  /** Seconds the fight took to strip each layer; Infinity when it never did */
  time: { shield: number; armor: number; hull: number }
  timeToKill: number
}

export interface CombatSideInfo {
  shipTypeId: number
  name: string
  /** Top speed with the propulsion as chosen, before webs */
  maxVelocity: number
  /** Top speed under the opponent's webs */
  webbedVelocity: number
  /** Speed used in the calculation: the chosen one, capped by the webbed top speed */
  speed: number
  /** Signature with the propulsion bloom and the opponent's painters */
  signature: number
  /** The fit's propulsion module, and whether it runs in this simulation */
  prop?: { kind: 'mwd' | 'ab'; typeId: number; on: boolean; blocked: boolean }
  /** This side has webs / painters / scramblers to use on the other */
  hasEwar: boolean
  /** Modules that can run overheated, and whether the fit came with some set to overheat */
  heatable: number
  fittedHot: boolean
  /** What the opponent's modules do to this side */
  effects: CombatEffect[]
  ehp: number
  hp: { shield: number; armor: number; hull: number }
  resist: { shield: number[]; armor: number[]; hull: number[] }
  /**
   * Modules that can run overheated, with seconds until each burns out when the chosen ones run overheated without
   * a break (null: it lasts beyond 15 minutes)
   */
  heatMods?: { index: number; rack: 'hi' | 'med' | 'lo'; burnout: number | null }[]
  /** Weapon reach: turret optimal (+ falloff) or missile flight range, m */
  ranges: { kind: 'turret' | 'missile'; typeId: number; optimal: number; falloff?: number }[]
}

export interface CombatResult {
  a: CombatSideInfo
  b: CombatSideInfo
  /** You → opponent */
  ab: CombatDirection
  /** Opponent → you */
  ba: CombatDirection
  angularVelocity: number
  transversal: number
  /** The fight stepped through time */
  timeline: Timeline
  /** How it ends if the opponent, kept out of its own reach so far, just closes in; only when that changes the outcome */
  ifCloses?: { winner: Timeline['winner']; end: number }
  /** Applied DPS (before resists) over distance, for the chart */
  curve: { distance: number[]; ab: number[]; ba: number[] }
}
