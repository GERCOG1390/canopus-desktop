// The fight as it unfolds: ships move with inertia, weapons cycle, reload and spool up, the capacitor drains
// and recharges, repairers burn charges and neuts bite, all stepped through time. Values are averages (no
// random misses), so the same setup always gives the same fight.
//
// Overheating (heat.ts): racks heat up and cool down, overheated cycles deal heat damage to their rack, and a module
// that burns out stops. Command bursts come in through the fits' own stats.
//
// Not modelled: fitted ECM modules, the tracking of mobile drones (those that keep up land in full), and what a burnt-out passive
// module (a damage control, a heat sink) took with it.

import type { LayerStats, TacticalModule, WeaponStats } from './fit'
import type { ReplayTrace, Volley } from './combatReplay'
import { ecmJamChance, neutBite } from './projectedRules.ts'
import { HeatState, type HeatPolicy, type HeatSpec } from './heat.ts'

// ---------- One shot at one moment: the game's formulas ----------

/** Turret tracking is normalised to a 40 km signature resolution since the 2019 rework. */
const TURRET_SIG_RESOLUTION = 40_000

/** Average damage multiplier for a hit chance, including 1% wrecking shots at 3x (as the game rolls it). */
export function turretMultiplier(chance: number): number {
  const wrecking = Math.min(chance, 0.01)
  const normal = chance - wrecking
  const normalPart = normal > 0 ? normal * ((0.01 + chance) / 2 + 0.49) : 0
  return normalPart + wrecking * 3
}

export interface Geometry {
  distance: number
  /** Relative sideways speed, m/s */
  transversal: number
  /** Target's own speed (for missiles and drones), m/s */
  targetSpeed: number
  targetSig: number
  /** Transversal in the frame of a stationary sentry. */
  targetTransversal?: number
  /** Target velocity projected onto the launch direction, m/s. */
  receding: number
}

/** Sentry drones don't fly: their speed is a tiny fraction of a metre per second. */
export const isSentry = (w: Pick<WeaponStats, 'kind' | 'speed'>): boolean => w.kind === 'drone' && (w.speed ?? 0) < 1

function gunnery(w: WeaponStats, g: Geometry): { factor: number; limit?: string } {
  const angular = g.transversal / Math.max(g.distance, 1)
  // Sentries carry their native tracking value (e.g. 400 m for Garde II).
  const resolution = w.optimalSigRadius ?? TURRET_SIG_RESOLUTION
  const trackingTerm = w.tracking && g.targetSig > 0 ? ((angular * resolution) / (w.tracking * g.targetSig)) ** 2 : 0
  const beyond = Math.max(0, g.distance - (w.optimal ?? 0))
  const rangeTerm = beyond > 0 ? (w.falloff ? (beyond / w.falloff) ** 2 : Infinity) : 0
  const factor = turretMultiplier(0.5 ** (trackingTerm + rangeTerm))
  const limit = factor > 0.98 ? undefined : rangeTerm > trackingTerm ? (rangeTerm === Infinity ? 'вне дальности' : 'фоллоф') : 'наводка'
  return { factor, limit }
}

/** Share of a weapon's damage that lands, and what limits it. */
export function application(w: WeaponStats, g: Geometry): { factor: number; limit?: string } {
  if (w.kind === 'turret') return gunnery(w, g)
  if (isSentry(w)) return gunnery(w, { ...g, transversal: g.targetTransversal ?? g.transversal })
  if (w.kind === 'smartbomb') return g.distance <= (w.optimal ?? 0) ? { factor: 1 } : { factor: 0, limit: 'вне радиуса смартбомбы' }
  if (w.kind === 'missile' || w.kind === 'vorton') {
    // A missile chasing a target that moves away covers (speed − receding speed) × flight time;
    // against one coming closer it reaches farther.
    if (w.optimal !== undefined) {
      const flightTime = w.missileVelocity ? w.optimal / w.missileVelocity : 0
      const reach = w.missileVelocity ? Math.max(0, (w.missileVelocity - g.receding) * flightTime) : w.optimal
      if (g.distance > reach) return { factor: 0, limit: g.receding > 0 && g.distance <= w.optimal ? 'цель уходит от ракет' : 'вне дальности полёта' }
    }
    const e = w.explosionRadius ?? 0
    const ve = w.explosionVelocity ?? 0
    const drf = w.drf ?? 0.5
    const sigTerm = e > 0 ? g.targetSig / e : 1
    const speedTerm = e > 0 && g.targetSpeed > 0 && ve > 0 ? ((g.targetSig * ve) / (e * g.targetSpeed)) ** drf : Infinity
    const factor = Math.min(1, sigTerm, speedTerm)
    const limit = factor > 0.98 ? undefined : sigTerm <= speedTerm ? 'радиус взрыва' : 'скорость взрыва'
    return { factor, limit }
  }
  if (w.kind === 'drone') {
    // Drones fly to the target: range doesn't matter. As in Pyfa, drones faster than the target keep pace
    // with it (no transversal, full application); a faster target simply outruns them.
    if (w.speed && g.targetSpeed > w.speed) return { factor: 0, limit: 'цель быстрее дронов' }
    return { factor: turretMultiplier(1) }
  }
  return { factor: 1 }
}

/** The game's stacking penalty for the n-th strongest module of a kind (0-based). */
export const stackingPenalty = (n: number): number => Math.exp(-((n / 2.67) ** 2))

/** Strength of a falloff module at a distance: full within range, 0.5^((d − range)/falloff)² beyond. */
export function ewarEfficiency(d: number, range: number, falloff: number): number {
  if (d <= range) return 1
  if (!falloff) return 0
  return 0.5 ** (((d - range) / falloff) ** 2)
}

/** A module working on the other ship. */
export interface Tactical {
  /** A deployed drone projects from its own location. */
  distance?: number
  typeId: number
  t: TacticalModule
}

/** A web's or painter's reach and strength, narrowed from the union. */
type Falloff = Extract<TacticalModule, { kind: 'web' | 'paint' }>

/** Combined multiplier of several webs or painters at a distance, strongest first with the stacking penalty. */
export function stackedMultiplier(mods: Tactical[], kind: 'web' | 'paint', d: number): number {
  const values = mods
    .filter((m) => m.t.kind === kind)
    .map((m) => {
      const t = m.t as Falloff
      return t.strength * ewarEfficiency(m.distance ?? d, t.range, t.falloff)
    })
    .sort((a, b) => Math.abs(b) - Math.abs(a))
  return values.reduce((mult, v, i) => mult * (1 + (v * stackingPenalty(i)) / 100), 1)
}

/**
 * A weapon under the other ship's tracking disruptors (turrets) or guidance disruptors (missiles) at a distance: each
 * change in %, by falloff and the target's weaponDisruptionResistance (`resist`, 1 = none), strongest first with the
 * stacking penalty, as Pyfa's projected modules. Drones, smartbombs and vorton projectors are left alone.
 */
type Scripted = Extract<TacticalModule, { kind: 'td' | 'gd' | 'damp' }>

/** The combined multiplier of one bonus (`key`) of e-war modules of a kind at a distance: falloff, resistance, stacking. */
function bonusMultiplier(mods: Tactical[], kind: Scripted['kind'], key: string, d: number, resist: number): number {
  const values = mods
    .filter((m) => m.t.kind === kind)
    .map((m) => {
      const t = m.t as Scripted
      return ((t.bonuses as Record<string, number>)[key] ?? 0) * ewarEfficiency(m.distance ?? d, t.range, t.falloff) * resist
    })
    .filter((v) => Math.abs(v) > 1e-9)
    .sort((a, b) => Math.abs(b) - Math.abs(a))
  return values.reduce((m, v, i) => m * (1 + (v * stackingPenalty(i)) / 100), 1)
}

/** Targeting under the other ship's sensor dampeners at a distance (`resist`: sensorDampenerResistance, 1 = none). */
export function dampened<L extends { range: number; scanResolution: number } | undefined>(lock: L, mods: Tactical[], d: number, resist: number): L {
  if (!lock || resist <= 0 || !mods.some((m) => m.t.kind === 'damp')) return lock
  return { ...lock, range: lock.range * bonusMultiplier(mods, 'damp', 'lockRange', d, resist), scanResolution: lock.scanResolution * bonusMultiplier(mods, 'damp', 'scanResolution', d, resist) }
}

export function disrupted<W extends WeaponStats>(w: W, mods: Tactical[], d: number, resist: number): W {
  const kind = w.kind === 'turret' ? 'td' : w.kind === 'missile' ? 'gd' : undefined
  if (!kind || resist <= 0 || !mods.some((m) => m.t.kind === kind)) return w
  const mult = (key: string): number => bonusMultiplier(mods, kind, key, d, resist)
  if (kind === 'td') {
    return { ...w, optimal: w.optimal !== undefined ? w.optimal * mult('range') : undefined, falloff: w.falloff !== undefined ? w.falloff * mult('falloff') : undefined, tracking: w.tracking !== undefined ? w.tracking * mult('tracking') : undefined }
  }
  const velocity = mult('velocity')
  return {
    ...w,
    missileVelocity: w.missileVelocity !== undefined ? w.missileVelocity * velocity : undefined,
    // Flight range is velocity × flight time.
    optimal: w.optimal !== undefined ? w.optimal * velocity * mult('flightTime') : undefined,
    explosionVelocity: w.explosionVelocity !== undefined ? w.explosionVelocity * mult('explosionVelocity') : undefined,
    explosionRadius: w.explosionRadius !== undefined ? w.explosionRadius * mult('explosionRadius') : undefined
  }
}

// ---------- The fight ----------

export type Behavior = 'orbit' | 'keep' | 'approach' | 'flee' | 'stop' | 'free'

export interface Orders {
  behavior: Behavior
  /** Orbit, keep-at-range or approach distance, m */
  range: number
  /** Degrees from the line between the ships: where 'free' flies */
  heading: number
  /** Which way an orbit turns around the other ship, seen from above: 1 counter-clockwise (the default), -1 clockwise */
  orbitDir?: 1 | -1
  /** Top speed asked for, m/s; webs and the ship itself may hold it lower */
  speed: number
  wantProp: boolean
  /** Use webs, painters, scramblers and neuts on the other ship */
  useEwar: boolean
  /** Signature set by hand */
  sig?: number
  /** Overheating: off, until modules burn out, or racks taken off before they do */
  heat?: HeatPolicy
  /** Which modules run overheated (indexes); every one that can when not given */
  heatOnly?: number[]
}

/**
 * A Reactive Armor Hardener: 60% resist in all, starting 15% each, drifting towards the damage taken. Resonances
 * below (1 − resist) go em, thermal, kinetic, explosive. Each armor resist is `rest` × the stacking-penalised product
 * of `peers` and the RAH's own resonance, the way the engine stacks it.
 */
export interface Rah {
  index: number
  cycle: number
  /** Share one type gives up per cycle, 0.06 */
  shift: number
  start: number[]
  /** Everything else on that armor resonance */
  rest: number[]
  /** Other modules penalised in the same stage */
  peers: number[][]
}

const stacked = (mults: number[]): number => {
  const run = (list: number[]): number => list.reduce((p, m, i) => p * (1 + (m - 1) * Math.exp(-((i / 2.67) ** 2))), 1)
  return run(mults.filter((m) => m > 1).sort((a, b) => b - a)) * run(mults.filter((m) => m < 1).sort((a, b) => a - b))
}

/** Armor resists with the RAH at these resonances. */
export const rahResist = (r: Rah, vector: number[]): number[] => vector.map((v, i) => 1 - r.rest[i] * stacked([...r.peers[i], v]))

// When types took the same damage the game orders them em, explosive, kinetic, thermal.
const RAH_TIE_ORDER = [0, 3, 2, 1]

/**
 * One cycle of the RAH, from the armor damage taken in it. Three or four types hit: the two least hit give up to
 * `shift` each and the two most hit share it. One or two hit: every untouched type gives, and only those hit receive.
 * The state it settles at is the game's; the pace for one or two types is the same per-cycle cap.
 */
export function adaptRah(vector: number[], damage: number[], shift: number): number[] {
  const order = [...RAH_TIE_ORDER].sort((x, y) => damage[x] - damage[y])
  const hit = order.filter((i) => damage[i] > 0)
  if (!hit.length) return vector
  const givers = hit.length >= 3 ? order.slice(0, 2) : order.filter((i) => damage[i] <= 0)
  const takers = hit.length >= 3 ? order.slice(2) : hit
  const out = [...vector]
  let pool = 0
  for (const i of givers) {
    const give = Math.min(shift, 1 - out[i])
    out[i] += give
    pool += give
  }
  for (const i of takers) out[i] -= pool / takers.length
  return out
}

export interface Repairer {
  index: number
  layer: 'shield' | 'armor' | 'hull'
  amount: number
  cycle: number
  need: number
  /** Cycles a load of charges lasts, for ancillary repairers; undefined when it needs none */
  shots?: number
  reloadSec?: number
}

export interface CapModule {
  index: number
  need: number
  cycle: number
  /** Cycles a load of charges lasts, for capacitor boosters */
  shots?: number
  reloadSec?: number
}

export interface Motion {
  maxVelocity: number
  signature: number
  alignSec: number
}

export interface Combatant {
  weapons: (WeaponStats & { need?: number })[]
  shield: LayerStats
  armor: LayerStats
  hull: LayerStats
  shieldRechargeSec: number
  /** Multiplier on incoming neuts, 1 = none resisted */
  neutResist: number
  sensorStrength?: number
  ecmResist?: number
  webResist?: number
  paintResist?: number
  /** Multiplier on incoming tracking and guidance disruption, 1 = none resisted */
  disruptResist?: number
  /** Multiplier on incoming sensor dampening, 1 = none resisted */
  dampResist?: number
  capacity: number
  capRechargeSec: number
  repairers: Repairer[]
  rah?: Rah
  /**
   * An assault damage control, off as the fight starts. The pilot switches it on once half the ship is gone; it runs
   * `duration` s, then waits `delay` s. While on, each layer's resonances are multiplied by `mult` (em, thermal, kinetic, explosive).
   */
  adc?: { index: number; need: number; duration: number; delay: number; mult: { shield: number[]; armor: number[]; hull: number[] } }
  /** Active hardeners: their module indexes, and each layer's resonance multiplier with all of them off */
  hardeners?: { indexes: number[]; mult: { shield: number[]; armor: number[]; hull: number[] } }
  /** Targeting range, m, and scan resolution, mm; undefined = always locked */
  lock?: { range: number; scanResolution: number }
  /** How far drones can be ordered to attack, m; undefined = no limit */
  droneControlRange?: number
  /** Everything else that draws on the capacitor */
  modules: CapModule[]
  tactical: (Tactical & { index: number })[]
  off: Motion
  /** With the propulsion running */
  on?: Motion & { index: number; kind: 'mwd' | 'ab'; need: number; cycle: number }
  /**
   * Heat: the racks and modules, and what the overheatable modules do overheated (by module index; the propulsion
   * as its motion). `resist`: each layer's resonance multiplier with every overheatable hardener overheated.
   */
  heat?: HeatSpec & {
    hot: {
      weapons: Record<number, Combatant['weapons'][number]>
      repairers: Record<number, Repairer>
      modules: Record<number, CapModule>
      tactical: Record<number, Tactical>
      on?: Motion & { need: number; cycle: number }
      resist?: { indexes: number[]; mult: { shield: number[]; armor: number[]; hull: number[] } }
    }
  }
}

export type TimelineEvent = {
  t: number
  side: 'a' | 'b'
  kind: 'shieldDown' | 'armorDown' | 'dead' | 'capEmpty' | 'reload' | 'repReload' | 'propBlocked' | 'lostRange' | 'backInRange' | 'adcOn' | 'locked' | 'lockLost' | 'capBoosterReload' | 'burnout' | 'heatOff' | 'droneLost' | 'droneEwar' | 'jammed' | 'jamEnd'
  droneType?: number
  count?: number
  chance?: number
  /** The module (fit index) a burnout is about */
  index?: number
}

export interface TimelinePoint {
  t: number
  distance: number
  transversal: number
  /** Where the ships are, for the replay; only the gap between them means anything */
  pos: { ax: number; ay: number; bx: number; by: number }
  /** Per side: shield, armor, hull and capacitor as a share 0–1, speed, and damage dealt since the last sample after resists */
  a: SidePoint
  b: SidePoint
}

/** One side at one moment of the replay. */
export interface SidePoint {
  s: number
  a: number
  h: number
  c: number
  v: number
  dealt: number
  /** Interpolate regeneration up to this level, then apply the hit at its recorded tick. */
  beforeHit?: { s: number; a: number; h: number }
  heat?: number
  /** Module indexes at work: weapons firing, propulsion running, modules paid for, repairers cycling */
  on?: number[]
  /** Module indexes running overheated */
  hot?: number[]
  /** Module indexes burnt out */
  out?: number[]
  /** Drone groups: type, count, where they are (−1 in the bay, 0–1 on the way, 1 at the target), sentry (1) */
  dr?: [number, number, number, number][]
  dronePos?: (Vec | null)[]
  /** Individual remaining HP fractions, zero for a lost drone. */
  droneHp?: number[][]
  droneEffects?: (string | null)[]
  jammed?: boolean
}

export interface SideOutcome {
  /** The highest chance per cycle that ECM jams this side, when anyone tried: the replay rounds the jams, the game rolls them */
  ecmChance?: number
  /** When each layer fell, s */
  shieldDown: number | null
  armorDown: number | null
  dead: number | null
  /** Total damage dealt after the target's resists */
  dealt: number
  /** What remains at the end, 0–1 */
  left: { s: number; a: number; h: number; c: number }
  /** Armor resists at the end, for a ship with a RAH */
  armorResist?: number[]
  /** Share of the paper damage that was out of reach, over the fight */
  idle: number
  /** Damage dealt after resists, per second of the fight */
  averageDps: number
  /** Overheating: the hottest a rack got (0–1), and the heat damage each module took */
  heat?: { peak: number; modules: { index: number; damage: number; hp: number; burnt: number | null }[] }
}

export interface Timeline {
  winner: 'a' | 'b' | 'both' | null
  end: number
  a: SideOutcome
  b: SideOutcome
  events: TimelineEvent[]
  series: TimelinePoint[]
  trace?: ReplayTrace
}

/** A fight that hasn't ended by then is called off. */
export const TIMELINE_MAX_SEC = 900
const DT = 0.2
/** Below this share of its damage nobody bothers firing: chance is practically nil, ammo and capacitor are not. */
const WORTH_FIRING = 0.01
/** Nothing in reach of anything for this long: the fight is over. */
const OUT_OF_REACH_SEC = 60
const LOG4 = Math.log(4)
/** How far off the asked range an orbit steers straight back rather than around */
const ORBIT_STIFFNESS_M = 500
const ORBIT_MAX_LEAN = 0.7
/** How far off a keep-at-range or approach distance a ship eases off */
const RANGE_STIFFNESS_M = 500

type Vec = { x: number; y: number }
const length = (v: Vec): number => Math.hypot(v.x, v.y)

/** Capacitor and shield share one recharge curve; this solves it exactly, so an empty one still comes back. */
export function recharge(value: number, max: number, tauSec: number, dt: number): number {
  if (max <= 0 || tauSec <= 0) return value
  const r = 1 + (Math.sqrt(Math.max(0, Math.min(value, max)) / max) - 1) * Math.exp((-5 * dt) / tauSec)
  return Math.max(value, max * r * r)
}

// Move a group towards the current target, returning the gap left after this step.
function pursue(pos: Vec, target: Vec, travel: number): number {
  const dx = target.x - pos.x
  const dy = target.y - pos.y
  const gap = Math.hypot(dx, dy)
  if (gap <= travel + 1e-8) {
    pos.x = target.x
    pos.y = target.y
    return 0
  }
  pos.x += dx * travel / gap
  pos.y += dy * travel / gap
  return gap - travel
}

interface DroneMember {
  shield: number
  armor: number
  hull: number
  pos: Vec
  phase: number
}

interface WeaponState {
  members?: DroneMember[]
  arrivedAt?: number
  projecting?: boolean
  effectNext?: number
  w: Combatant['weapons'][number]
  next: number
  shots: number
  spool: number
  /** World position from the moment the drones are dispatched. */
  dronePos?: Vec
  progress: number
}

interface RepState {
  r: Repairer
  next: number
  shots: number
  pending: { at: number; amount: number } | null
}

interface ModState extends CapModule {
  next: number
  on: boolean
  left: number
  tactical?: Combatant['tactical'][number]
}

type Reload = 'reload' | 'repReload' | 'capBoosterReload'
interface State {
  key: 'a' | 'b'
  c: Combatant
  /** The RAH: where it stands, whether it's running, and the armor damage of this cycle */
  rah?: { vector: number[]; running: boolean; damage: number[] }
  /** When the lock on the other ship is done; null while there is none */
  lockAt: number | null
  lockScan?: number
  locked: boolean
  /** Inside targeting range last step */
  lockInRange: boolean | null
  /** The assault damage control: running until, and free to start again from */
  adc: { until: number; ready: number }
  o: Orders
  pos: Vec
  previous: Vec
  vel: Vec
  desired: Vec
  freeDir: Vec
  orbitSign: number
  shield: number
  armor: number
  hull: number
  cap: number
  weapons: WeaponState[]
  flights: WeaponState[]
  jamUntil: number
  jamCredit: number
  reps: RepState[]
  mods: ModState[]
  propNext: number
  propPaid: boolean
  propOn: boolean
  blocked: boolean
  outcome: SideOutcome
  dealtBucket: number
  capFlag: boolean
  seenReloads: Set<Reload>
  inRange: boolean | null
  idleSum: number
  heat?: HeatState
  /** How it flies this step: propulsion on (overheated or not) or off */
  motion?: Motion
  heatPeak: number
  burntAt: Map<number, number>
  /** A cycle ends before a reload starts. The next activation may be much later. */
  running: Map<number, { end: number; reload?: Reload }>
  /** Launch stats are fixed. Application uses the target at impact. */
  inFlight: { pos: Vec; w: WeaponStats; boost: number; remaining: number; track?: Volley }[]
}

const empty = (): SideOutcome => ({ shieldDown: null, armorDown: null, dead: null, dealt: 0, left: { s: 1, a: 1, h: 1, c: 1 }, idle: 0, averageDps: 0 })

function start(key: 'a' | 'b', c: Combatant, o: Orders, pos: Vec): State {
  const rad = (o.heading * Math.PI) / 180
  const weapons: WeaponState[] = c.weapons.map(w => ({ w, next: 0, shots: w.shots ?? 0, spool: 0, progress: -1 }))
  // 0° is along the line, away from "you": towards the opponent for you, away from you for them.
  const freeDir = { x: Math.cos(rad), y: Math.sin(rad) }
  return {
    key,
    // The armor as it stands in the fight; the fitted figure stays with the fit.
    c: c.rah ? { ...c, armor: { ...c.armor, resist: rahResist(c.rah, c.rah.start) as LayerStats['resist'] } } : c,
    rah: c.rah ? { vector: c.rah.start, running: true, damage: [0, 0, 0, 0] } : undefined,
    lockAt: null,
    locked: !c.lock,
    lockInRange: null,
    seenReloads: new Set(),
    adc: { until: -1, ready: 0 },
    o,
    pos,
    previous: { ...pos },
    vel: { x: 0, y: 0 },
    desired: { x: 0, y: 0 },
    freeDir,
    orbitSign: o.orbitDir ?? 1,
    shield: c.shield.hp,
    armor: c.armor.hp,
    hull: c.hull.hp,
    cap: c.capacity,
    weapons,
    flights: weapons.filter(ws => ws.w.kind === 'drone'),
    jamUntil: 0,
    jamCredit: 0.5,
    reps: c.repairers.map((r) => ({ r, next: 0, shots: r.shots ?? 0, pending: null })),
    mods: c.modules.map((m) => ({ ...m, next: 0, on: true, left: m.shots ?? 0, tactical: c.tactical.find((t) => t.index === m.index) })),
    propNext: 0,
    propPaid: true,
    propOn: false,
    blocked: false,
    outcome: empty(),
    dealtBucket: 0,
    capFlag: false,
    inRange: null,
    idleSum: 0,
    heat: c.heat && o.heat && o.heat !== 'off' ? new HeatState(c.heat, o.heat, o.heatOnly) : undefined,
    heatPeak: 0,
    burntAt: new Map(),
    running: new Map(),
    inFlight: []
  }
}

const hotOf = (s: State, index: number | undefined): boolean => index !== undefined && !!s.heat?.hot(index)
const burnt = (s: State, index: number | undefined): boolean => index !== undefined && !!s.heat?.burnt.has(index)
/** A weapon, repairer or module as it runs now: overheated or not. */
const weaponNow = (s: State, w: Combatant['weapons'][number]) => (w.kind !== 'drone' && hotOf(s, w.moduleIndex) ? (s.c.heat?.hot.weapons[w.moduleIndex] ?? w) : w)
const repNow = (s: State, r: Repairer) => (hotOf(s, r.index) ? (s.c.heat?.hot.repairers[r.index] ?? r) : r)
const mod = (s: State, m: CapModule) => (hotOf(s, m.index) ? (s.c.heat?.hot.modules[m.index] ?? m) : m)
const tacticalNow = (s: State, t: Tactical & { index: number }): Tactical => (hotOf(s, t.index) ? (s.c.heat?.hot.tactical[t.index] ?? t) : t)

/** The other ship's modules that are running and aimed at this one: none before it has a lock. */
function incoming(them: State): Tactical[] {
  if (!them.o.useEwar || !them.locked) return []
  // A module that draws on the capacitor works only while it's paid for; one that doesn't always works. Burnt out, it doesn't.
  return them.c.tactical.filter((t) => them.mods.find((m) => m.index === t.index)?.on !== false && !burnt(them, t.index)).map((t) => tacticalNow(them, t))
}

const scrammed = (mods: Tactical[], d: number): boolean => mods.some((m) => m.t.kind === 'scram' && m.t.range >= d)

function desiredVelocity(me: State, other: State, d: number, speed: number): Vec {
  const radial = { x: (other.pos.x - me.pos.x) / d, y: (other.pos.y - me.pos.y) / d }
  const o = me.o
  const tau = (me.propOn && me.c.on ? me.c.on.alignSec : me.c.off.alignSec) / LOG4
  const opening = (other.vel.x - me.vel.x) * radial.x + (other.vel.y - me.vel.y) * radial.y
  // Where the distance would settle if it let go now: stopping takes v·τ. Full speed until then, so a heavy ship isn't held back.
  const closing = (range: number): number => Math.max(-1, Math.min(1, (d + opening * tau - range) / RANGE_STIFFNESS_M))
  switch (o.behavior) {
    case 'stop':
      return { x: 0, y: 0 }
    case 'free':
      return { x: me.freeDir.x * speed, y: me.freeDir.y * speed }
    case 'flee':
      return { x: -radial.x * speed, y: -radial.y * speed }
    case 'approach': {
      const k = Math.max(0, closing(o.range))
      return { x: radial.x * speed * k, y: radial.y * speed * k }
    }
    case 'keep': {
      const k = closing(o.range)
      return { x: radial.x * speed * k, y: radial.y * speed * k }
    }
    case 'orbit': {
      // Where the distance is heading a turn from now, not only where it is: without that the ship weaves. And a
      // lean inwards for the turn itself: velocity lags the heading by v·τ/r, and left alone that carries it outwards.
      // Worked from the asked range and capped: from the current distance it would feed itself and fly the ship into the target.
      // A wingman on a parallel course needs no turn once our sideways velocities agree.
      const turnSpeed = Math.abs((other.vel.y - me.vel.y) * radial.x - (other.vel.x - me.vel.x) * radial.y)
      const lean = Math.min(ORBIT_MAX_LEAN, (turnSpeed * tau) / Math.max(o.range, 1))
      // When the other ship holds a distance too, both correct the same error: each takes half, or together they overshoot
      // and swing until the speed bleeds away.
      const share = other.o.behavior === 'orbit' || other.o.behavior === 'keep' ? 0.5 : 1
      const k = Math.max(-1, Math.min(1, (share * (d + opening * tau - o.range)) / ORBIT_STIFFNESS_M + lean))
      // The turn is a sense of rotation around the other ship. Two ships turning the same way circle a shared centre and
      // pass each other; opposite senses fly side by side, with no transversal between them.
      const tangent = { x: -radial.y * me.orbitSign, y: radial.x * me.orbitSign }
      const across = Math.sqrt(1 - k * k)
      return { x: (tangent.x * across + radial.x * k) * speed, y: (tangent.y * across + radial.y * k) * speed }
    }
  }
}

/** Seconds to lock a target, by the game's formula. */
export const lockTime = (scanResolution: number, signature: number): number => (scanResolution > 0 && signature > 0 ? 40000 / (scanResolution * Math.asinh(signature) ** 2) : Infinity)

/**
 * A side's layers as they take damage now: its hardeners off while there is no capacitor to run them (those stopped
 * are taken as an even share of the whole set), and the assault damage control's burst while it runs.
 */
function layersNow(s: State, t: number): State['c'] {
  const adc = s.c.adc && t + 1e-9 < s.adc.until ? s.c.adc : undefined
  const h = s.c.hardeners
  const off = h ? h.indexes.filter((i) => s.mods.find((m) => m.index === i)?.on === false || burnt(s, i)).length / h.indexes.length : 0
  // Overheated hardeners, as an even share of those that can be.
  const hr = s.c.heat?.hot.resist
  const hot = hr && s.heat ? hr.indexes.filter((i) => s.heat!.hot(i) && s.mods.find((m) => m.index === i)?.on !== false).length / hr.indexes.length : 0
  if (!adc && !off && !hot) return s.c
  const layer = (name: 'shield' | 'armor' | 'hull'): LayerStats => ({
    ...s.c[name],
    resist: s.c[name].resist.map(
      (r, i) => 1 - Math.min(1, (1 - r) * (h ? 1 + (h.mult[name][i] - 1) * off : 1) * (hr ? 1 + (hr.mult[name][i] - 1) * hot : 1) * (adc ? adc.mult[name][i] : 1))
    ) as LayerStats['resist']
  })
  return { ...s.c, shield: layer('shield'), armor: layer('armor'), hull: layer('hull') }
}

/** Damage after this layer's resists, spilling what's left to the next layer. */
export function applyDamage(s: { shield: number; armor: number; hull: number }, c: { shield: LayerStats; armor: LayerStats; hull: LayerStats }, byType: readonly number[], onArmor?: (taken: number[]) => void): number {
  let left: number[] = [...byType]
  let dealt = 0
  for (const name of ['shield', 'armor', 'hull'] as const) {
    if (s[name] <= 0) continue
    const after = left.reduce((sum, d, i) => sum + d * (1 - c[name].resist[i]), 0)
    if (after <= 0) return dealt
    const landed = Math.min(1, s[name] / after)
    if (name === 'armor') onArmor?.(left.map((d, i) => d * (1 - c.armor.resist[i]) * landed))
    if (after < s[name]) {
      s[name] -= after
      return dealt + after
    }
    const share = 1 - s[name] / after
    dealt += s[name]
    s[name] = 0
    left = left.map((d) => d * share)
  }
  return dealt
}

function launchDrones(ws: WeaponState, pos: Vec): void {
  ws.dronePos = { ...pos }
  ws.progress = isSentry(ws.w) ? 1 : 0
  const profile = ws.w.drone
  if (!profile) return
  const count = ws.w.count
  ws.members = Array.from({ length: count }, (_, i) => ({
    shield: profile.shield.hp, armor: profile.armor.hp, hull: profile.hull.hp,
    pos: { ...pos }, phase: (2 * Math.PI * i) / count
  }))
}

function survivors(ws: WeaponState): number {
  return ws.members ? ws.members.reduce((n, m) => n + Number(m.hull > 0), 0) : ws.w.count ?? 1
}

/** Group pursuit matches the damage model. Individual offsets grow to the SDE orbit radius
 * on arrival, so a pulse near the edge of that orbit can hit only part of the flight. */
function moveFlight(ws: WeaponState, target: Vec, d: number, t: number): void {
  const anchor = ws.dronePos
  if (!anchor || !survivors(ws)) return
  const mobile = !isSentry(ws.w)
  if (mobile) {
    const left = pursue(anchor, target, (ws.w.speed ?? 0) * DT)
    ws.progress = left === 0 ? 1 : 1 - left / Math.max(left, d)
    if (left === 0) ws.arrivedAt ??= t
    else ws.arrivedAt = undefined
  }
  const profile = ws.w.drone
  if (!profile || !ws.members) return
  const elapsed = ws.arrivedAt === undefined ? 0 : t - ws.arrivedAt
  const radius = Math.min(profile.orbit, elapsed * profile.cruise)
  for (const m of ws.members) {
    if (m.hull <= 0) continue
    if (m.shield < profile.shield.hp) m.shield = recharge(m.shield, profile.shield.hp, profile.shieldRechargeSec, DT)
    if (!mobile) continue
    const angle = m.phase + elapsed * profile.cruise / Math.max(profile.orbit, 1)
    m.pos.x = anchor.x + radius * Math.cos(angle)
    m.pos.y = anchor.y + radius * Math.sin(angle)
  }
}

const separation = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
const inPulse = (m: DroneMember, origin: Vec, radius: number) => m.hull > 0 && separation(m.pos, origin) <= radius

/** Most of a fight is decided by the opponent's guns not reaching: worth asking what if it simply came closer. */
export const dependsOnStayingAway = (tl: Pick<Timeline, 'winner'> & { b: Pick<SideOutcome, 'idle'> }): boolean => (tl.winner === 'a' || tl.winner === null) && tl.b.idle >= 0.3

export function runTimeline(a: Combatant, b: Combatant, orderA: Orders, orderB: Orders, distance: number, recordReplay = false): Timeline {
  // Only the visible fight needs paths. Batch comparisons and advice omit the recording.
  const trace: ReplayTrace | undefined = recordReplay ? { dt: DT, volleys: [], pulses: [], impacts: [] } : undefined
  const A = start('a', a, orderA, { x: 0, y: 0 })
  const B = start('b', b, orderB, { x: Math.max(distance, 1), y: 0 })
  const events: TimelineEvent[] = []
  const series: TimelinePoint[] = []
  const log = (t: number, s: State, kind: TimelineEvent['kind'], index?: number): void => void events.push({ t, side: s.key, kind, ...(index !== undefined ? { index } : {}) })
  /** An overheated cycle ended: heat damage to the rack, and what burnt out. */
  const cycledHot = (t: number, s: State, index: number | undefined): void => {
    if (index === undefined || !s.heat?.hot(index)) return
    const cooled = s.heat.cooled.size
    for (const i of s.heat.cycled(index)) {
      s.burntAt.set(i, t)
      log(t, s, 'burnout', i)
    }
    if (s.heat.cooled.size > cooled) log(t, s, 'heatOff')
  }

  const frac = (s: State) => ({
    s: s.c.shield.hp ? s.shield / s.c.shield.hp : 0,
    a: s.c.armor.hp ? s.armor / s.c.armor.hp : 0,
    h: s.c.hull.hp ? s.hull / s.c.hull.hp : 0,
    c: s.c.capacity ? s.cap / s.c.capacity : 0
  })

  const pay = (s: State, need: number): boolean => {
    if (need <= 0) {
      s.cap = Math.min(s.c.capacity, s.cap - need)
      return true
    }
    if (s.cap < need) return false
    s.cap -= need
    return true
  }
  const noCap = (t: number, s: State): void => {
    if (s.capFlag) return
    s.capFlag = true
    log(t, s, 'capEmpty')
  }

  // Preserve fractional cycle times during sustained fire, but never borrow time spent idle.
  const cycleEnd = (t: number, due: number, duration: number) => (t - due < DT - 1e-9 ? due : t) + duration
  const steps = Math.round(TIMELINE_MAX_SEC / DT)
  let end = TIMELINE_MAX_SEC
  let finished = false
  let nextSample = 0
  let quietSince: number | null = null
  // The last geometry each side shot under: missiles still in the air after a death land with it.
  const lastGeo = new Map<State, Geometry>()

  for (let step = 0; step <= steps; step++) {
    const t = step * DT
    const beforeEvents = events.length
    const pairs: [State, State][] = [[A, B], [B, A]]
    // Advance the interval just finished. At t=0 no time has elapsed.
    if (step > 0) {
      for (const [s] of pairs) {
        const tau = Math.max(0.1, (s.motion ?? s.c.off).alignSec / LOG4)
        const k = -Math.expm1(-DT / tau)
        // Integrate v(t) = desired + (v0 - desired) exp(-t / tau) exactly for this command.
        for (const axis of ['x', 'y'] as const) {
          s.previous[axis] = s.pos[axis]
          const delta = (s.desired[axis] - s.vel[axis]) * k
          s.pos[axis] += s.desired[axis] * DT - tau * delta
          s.vel[axis] += delta
        }
        s.cap = recharge(s.cap, s.c.capacity, s.c.capRechargeSec, DT)
        s.shield = recharge(s.shield, s.c.shield.hp, s.c.shieldRechargeSec, DT)
        if (s.heat) {
          s.heat.step(DT, (i) => s.running.has(i) && (i !== s.c.on?.index || s.propOn))
          s.heatPeak = Math.max(s.heatPeak, s.heat.peak())
        }
        for (const [index, cycle] of s.running) {
          if (cycle.end > t + 1e-9) continue
          s.running.delete(index)
          cycledHot(t, s, index)
          if (cycle.reload && !burnt(s, index) && !s.seenReloads.has(cycle.reload)) {
            s.seenReloads.add(cycle.reload)
            log(t, s, cycle.reload)
          }
        }
      }
    }
    const gap = { x: B.pos.x - A.pos.x, y: B.pos.y - A.pos.y }
    const d = Math.max(length(gap), 1)
    const transfers: { me: State; them: State; amount: number; conditional: boolean; nos: boolean }[] = []
    const pulses: { owner: State; w: WeaponStats }[] = []
    const projected: Record<'a' | 'b', Tactical[]> = { a: [], b: [] }
    // Already dispatched drones keep operating even when their owner's lock drops.
    for (const [me, them] of pairs) {
      const jammers: number[] = []
      let jamSec = 0
      for (const ws of me.flights) {
        moveFlight(ws, them.pos, d, t)
        const effect = ws.w.drone?.effect
        if (!effect || !me.o.useEwar || !ws.members) continue
        const due = t + 1e-9 >= (ws.effectNext ?? 0)
        let active = 0
        for (const member of ws.members) {
          if (member.hull <= 0) continue
          const distance = separation(member.pos, them.pos)
          const efficiency = ewarEfficiency(distance, effect.range, effect.falloff)
          if (efficiency <= 0.001) continue
          active++
          if (effect.kind === 'ecm') {
            if (due) {
              jammers.push(effect.strength * efficiency)
              jamSec = Math.max(jamSec, effect.jamSec)
            }
          } else if (effect.kind === 'neut') {
            if (due) transfers.push({ me, them, amount: effect.amount * efficiency * them.c.neutResist, conditional: false, nos: false })
          } else {
            const tactical = effect.kind === 'web' || effect.kind === 'paint'
              ? { ...effect, strength: effect.strength * ((effect.kind === 'web' ? them.c.webResist : them.c.paintResist) ?? 1) }
              : effect
            projected[me.key].push({ typeId: ws.w.typeId, t: tactical, distance })
          }
        }
        if (active && due) ws.effectNext = t + ws.w.cycle
        if (active && !ws.projecting) events.push({ t, side: me.key, kind: 'droneEwar', droneType: ws.w.typeId, count: active })
        ws.projecting = active > 0
      }
      if (them.jamUntil && t + 1e-9 >= them.jamUntil) {
        them.jamUntil = 0
        log(t, them, 'jamEnd')
      }
      if (jammers.length && (them.c.sensorStrength ?? 0) > 0) {
        // Deterministic expected count, rounded to the nearest jam over successive attempts.
        const chance = ecmJamChance(jammers, them.c.ecmResist ?? 1, them.c.sensorStrength!)
        if (chance > 0) them.outcome.ecmChance = Math.max(them.outcome.ecmChance ?? 0, chance)
        them.jamCredit += chance
        if (them.jamCredit >= 1) {
          them.jamCredit -= 1
          them.jamUntil = Math.max(them.jamUntil, t + jamSec)
          them.locked = false
          them.lockAt = null
          events.push({ t, side: them.key, kind: 'jammed', chance })
        }
      }
    }
    // Both pilots see the same pre-command lock state. Stack drone and module effects together.
    const effects = { a: incoming(A).concat(projected.a), b: incoming(B).concat(projected.b) }

    // ----- What each ship can do under the other's modules, and how it moves.
    for (const [me, them] of pairs) {
      const mods = effects[them.key]
      const blocked = me.c.on?.kind === 'mwd' && scrammed(mods, d)
      if (blocked && me.o.wantProp && !me.blocked) log(t, me, 'propBlocked')
      me.blocked = !!blocked
      const propHot = me.c.on && hotOf(me, me.c.on.index) && me.c.heat?.hot.on ? { ...me.c.on, ...me.c.heat.hot.on } : undefined
      const prop = me.c.on && !burnt(me, me.c.on.index) ? (propHot ?? me.c.on) : undefined
      let on = false
      if (prop && me.o.wantProp && !blocked) {
        if (t + 1e-9 >= me.propNext) {
          me.propPaid = pay(me, prop.need)
          if (!me.propPaid) noCap(t, me)
          me.propNext = me.propPaid ? cycleEnd(t, me.propNext, prop.cycle) : t + DT
          if (me.propPaid) me.running.set(prop.index, { end: me.propNext })
        }
        on = me.propPaid
      }
      me.propOn = on
      const motion = on && prop ? prop : me.c.off
      me.motion = motion
      const top = motion.maxVelocity * Math.max(0, stackedMultiplier(mods, 'web', d))
      const speed = Math.min(me.o.speed, top)
      me.desired = desiredVelocity(me, them, d, speed)
    }

    const line = { x: gap.x / d, y: gap.y / d }
    const rel = { x: B.vel.x - A.vel.x, y: B.vel.y - A.vel.y }
    const transversal = Math.abs(rel.x * -line.y + rel.y * line.x)

    const signature = (target: State, source: State) =>
      target.o.sig ?? (target.motion ?? target.c.off).signature * stackedMultiplier(effects[source.key], 'paint', d)

    for (const [me, them] of pairs) {
      // A target has to be inside targeting range, and the lock takes its time; losing the range loses the lock.
      // The other ship's sensor dampeners shorten the range and slow the lock.
      const lock = dampened(me.c.lock, effects[them.key], d, me.c.dampResist ?? 1)
      const inLockRange = !lock || d <= lock.range
      if (me.jamUntil > t) continue
      if (!lock) me.locked = true
      if (lock) {
        if (!inLockRange) {
          if (me.lockInRange !== false) log(t, me, 'lockLost')
          me.lockAt = null
          me.locked = false
        } else {
          // A damp arriving or disappearing during acquisition changes only the remaining work.
          if (me.lockAt === null) {
            me.lockAt = t + lockTime(lock.scanResolution, signature(them, me))
          } else if (!me.locked && me.lockScan && lock.scanResolution > 0 && me.lockScan !== lock.scanResolution) {
            me.lockAt = t + Math.max(0, me.lockAt - t) * me.lockScan / lock.scanResolution
          }
          me.lockScan = lock.scanResolution
          if (!me.locked && t + 1e-9 >= me.lockAt) {
            me.locked = true
            log(t, me, 'locked')
          }
        }
        me.lockInRange = inLockRange
      }
      if (me.locked && (me.c.droneControlRange === undefined || d <= me.c.droneControlRange)) {
        for (const ws of me.flights) {
          if (!ws.dronePos && (!ws.w.drone?.effect || me.o.useEwar)) launchDrones(ws, me.pos)
        }
      }
    }

    // ----- Fire. Both ships shoot in the same instant; the damage lands together afterwards.
    const beams = { a: false, b: false }
    const hits = new Map<State, number[]>([
      [A, [0, 0, 0, 0]],
      [B, [0, 0, 0, 0]]
    ])
    for (const [me, them] of pairs) {
      const geo = {
        distance: d,
        transversal,
        targetSpeed: length(them.vel),
        targetSig: signature(them, me),
        receding: (me === A ? 1 : -1) * (them.vel.x * line.x + them.vel.y * line.y)
      }
      lastGeo.set(me, geo)
      // Resolve previous launches before adding new ones. Losing lock does not recall a volley.
      if (me.inFlight.length) {
        const h = hits.get(them)!
        me.inFlight = me.inFlight.filter((m) => {
          const stepRange = m.w.missileVelocity! * DT
          const travel = Math.min(m.remaining, stepRange)
          // Interpolate only to expiry when the last step is shorter than DT.
          const target = travel >= stepRange ? them.pos : {
            x: them.previous.x + (them.pos.x - them.previous.x) * travel / stepRange,
            y: them.previous.y + (them.pos.y - them.previous.y) * travel / stepRange
          }
          m.remaining -= travel
          const left = pursue(m.pos, target, travel)
          m.track?.xy.push(m.pos.x, m.pos.y)
          if (left > 0) return m.remaining > 1e-8
          const impact = application(m.w, { ...geo, distance: 0, receding: 0 }).factor
          m.w.damage.forEach((v, i) => (h[i] += v * m.boost * impact))
          return false
        })
      }
      const inLockRange = me.lockInRange !== false
      // The other ship's tracking and guidance disruptors on my weapons.
      const disruptors = effects[them.key]
      const inControl = me.c.droneControlRange === undefined || d <= me.c.droneControlRange
      let launches: Map<string, Volley> | undefined
      let anyInReach = false
      const paper = me.weapons.reduce((sum, ws) => sum + ws.w.dps, 0)
      for (const ws of me.weapons) {
        const drone = ws.w.kind === 'drone'
        // Burnt out: it fires no more.
        if (!drone && burnt(me, ws.w.moduleIndex)) {
          if (paper > 0) me.idleSum += ws.w.dps / paper
          continue
        }
        const w = disrupted(weaponNow(me, ws.w), disruptors, d, me.c.disruptResist ?? 1)
        if (w.drone?.effect) continue
        const alive = drone ? survivors(ws) : 1
        if (!alive) {
          if (paper > 0) me.idleSum += w.dps / paper
          continue
        }
        let shot = geo
        if (ws.dronePos && isSentry(w)) {
          const dx = them.pos.x - ws.dronePos.x
          const dy = them.pos.y - ws.dronePos.y
          const distance = Math.max(1, Math.hypot(dx, dy))
          shot = { ...geo, distance, transversal: Math.abs(dx * them.vel.y - dy * them.vel.x) / distance }
        }
        const area = w.kind === 'smartbomb'
        const droneInRange = area && them.flights.some(f => f.members?.some(m => inPulse(m, me.pos, w.optimal ?? 0)))
        const unreachable = drone ? !ws.dronePos && (!inLockRange || !inControl) : !area && !inLockRange
        const waiting = drone ? ws.progress < 1 : !area && !me.locked
        const factor = unreachable ? 0 : application(w, shot).factor
        if (droneInRange || factor >= WORTH_FIRING) anyInReach = true
        else if (paper > 0) me.idleSum += ws.w.dps / paper
        if (waiting || t + 1e-9 < ws.next) continue
        // Out of reach: nothing is fired, and a spooled weapon loses its spool.
        if (!droneInRange && factor < WORTH_FIRING) {
          ws.spool = 0
          continue
        }
        if (w.need && !pay(me, w.need)) {
          noCap(t, me)
          continue
        }
        if (area) {
          pulses.push({ owner: me, w })
          trace?.pulses.push({ side: me.key, t, ...me.pos, radius: w.optimal ?? 0 })
        }
        const boost = (1 + ws.spool) * (drone ? alive / (w.count || 1) : 1)
        if (w.kind === 'missile' && w.missileVelocity) {
          let track: Volley | undefined
          if (trace) {
            launches ??= new Map()
            const key = w.missileVelocity + '/' + w.optimal
            const group = launches.get(key)
            if (group) group.count += w.count ?? 1
            else {
              // Only the first missile writes the shared path.
              track = { side: me.key, start: t, xy: [me.pos.x, me.pos.y], count: w.count ?? 1 }
              launches.set(key, track)
              trace.volleys.push(track)
            }
          }
          me.inFlight.push({ pos: { ...me.pos }, w, boost, remaining: w.optimal ?? Infinity, track })
        } else {
          if (w.kind === 'turret' || w.kind === 'vorton') beams[me.key] = true
          w.damage.forEach((v, i) => ((hits.get(them) as number[])[i] += v * boost * factor))
        }
        if (w.spoolMax) ws.spool = Math.min(w.spoolMax, ws.spool + (w.spoolPerCycle ?? 0))
        const end = cycleEnd(t, ws.next, w.cycle)
        const empty = !!ws.w.shots && --ws.shots <= 0
        if (empty) {
          ws.shots = ws.w.shots ?? 0
          ws.spool = 0
        }
        const reload = empty ? ws.w.reloadSec ?? 0 : 0
        ws.next = end + reload
        if (!drone) me.running.set(w.moduleIndex, { end, reload: reload ? 'reload' : undefined })
      }
      if (me.weapons.length) {
        if (me.inRange === true && !anyInReach) log(t, me, 'lostRange')
        if (me.inRange === false && anyInReach) log(t, me, 'backInRange')
        me.inRange = anyInReach
      }
    }

    // Apply all paid pulses together. No friendly-fire exemption for deployed drones.
    if (pulses.length) for (const [side] of pairs) {
      for (const ws of side.flights) {
        if (!ws.members || !ws.w.drone) continue
        const before = survivors(ws)
        for (const member of ws.members) {
          const damage = [0, 0, 0, 0]
          for (const { owner, w } of pulses) {
            if (inPulse(member, owner.pos, w.optimal ?? 0)) w.damage.forEach((v, i) => (damage[i] += v))
          }
          if (damage.some(v => v > 0)) applyDamage(member, ws.w.drone, damage)
        }
        const lost = before - survivors(ws)
        if (lost) events.push({ t, kind: 'droneLost', side: side.key, droneType: ws.w.typeId, count: lost })
        if (!survivors(ws)) ws.projecting = false
      }
    }

    // Both ships pay their own activation costs before either can be drained.
    const drains = { a: { loss: 0, gain: 0 }, b: { loss: 0, gain: 0 } }
    for (const [me, them] of pairs) {
      for (const m of me.mods) {
        if (t + 1e-9 < m.next) continue
        if (burnt(me, m.index)) {
          m.on = false
          m.next = Infinity
          continue
        }
        const now = mod(me, m)
        const tactical: TacticalModule | undefined = m.tactical ? tacticalNow(me, m.tactical).t : undefined
        const aimed = tactical && tactical.kind !== 'mwd' && tactical.kind !== 'ab'
        const reach = !aimed ? 1 : !me.o.useEwar || !me.locked ? 0 : 'falloff' in tactical ? ewarEfficiency(d, tactical.range, tactical.falloff) : (tactical as { range: number }).range >= d ? 1 : 0
        // Nobody runs a web or a neut at something it can't reach.
        if (aimed && reach <= 0.001) {
          m.on = false
          m.next = t + DT
          continue
        }
        // A capacitor booster is pressed when there is room for its charge, not into a full capacitor.
        if (now.need < 0 && me.cap - now.need > me.c.capacity) {
          m.next = t + DT
          continue
        }
        const rah = me.c.rah?.index === m.index ? me.c.rah : undefined
        if (!pay(me, now.need)) {
          if (now.need > 0) noCap(t, me)
          m.on = false
          m.next = t + DT
          // Off, it gives nothing at all; turned on again it starts from the even split.
          if (rah && me.rah?.running) {
            me.rah = { vector: [1, 1, 1, 1], running: false, damage: [0, 0, 0, 0] }
            me.c.armor.resist = rahResist(rah, me.rah.vector) as LayerStats['resist']
          }
          continue
        }
        m.on = true
        if (rah && me.rah) {
          me.rah = { vector: me.rah.running ? (t > 0 ? adaptRah(me.rah.vector, me.rah.damage, rah.shift) : me.rah.vector) : rah.start, running: true, damage: [0, 0, 0, 0] }
          me.c.armor.resist = rahResist(rah, me.rah.vector) as LayerStats['resist']
        }
        const end = cycleEnd(t, m.next, now.cycle)
        const empty = !!m.shots && --m.left <= 0
        if (empty) m.left = m.shots ?? 0
        const reload = empty ? m.reloadSec ?? 0 : 0
        me.running.set(m.index, { end, reload: reload ? 'capBoosterReload' : undefined })
        m.next = end + reload
        if (tactical?.kind === 'neut' || tactical?.kind === 'nos') {
          const nos = tactical.kind === 'nos'
          const amount = neutBite(tactical.amount * reach, them.c.neutResist, signature(them, me), tactical.sigRes)
          transfers.push({ me, them, amount, conditional: nos && !tactical.nosOverride, nos })
        }
      }
    }
    // Ordinary Nosferatu compare absolute GJ. Resolve all eligibility against the same snapshot.
    for (const { me, them, amount, conditional, nos } of transfers) {
      if (conditional && them.cap <= me.cap) continue
      const taken = Math.min(amount, them.cap - drains[them.key].loss)
      drains[them.key].loss += taken
      if (nos) drains[me.key].gain += taken
    }
    for (const [s] of pairs) {
      const { gain, loss } = drains[s.key]
      s.cap = Math.min(s.c.capacity, s.cap - loss + gain)
    }

    // ----- The assault damage control: on once half the ship is gone, if the capacitor allows.
    for (const s of [A, B]) {
      const adc = s.c.adc
      if (!adc || t + 1e-9 < s.adc.ready || s.adc.until > t) continue
      const total = s.c.shield.hp + s.c.armor.hp + s.c.hull.hp
      if (!total || (s.shield + s.armor + s.hull) / total > 0.5) continue
      if (!pay(s, adc.need)) continue
      s.adc = { until: t + adc.duration, ready: t + adc.duration + adc.delay }
      log(t, s, 'adcOn')
    }

    // ----- Repairs: shield boosters heal when they start, armor and hull ones when they finish.
    for (const s of [A, B]) {
      for (const rs of s.reps) {
        const r = repNow(s, rs.r)
        if (rs.pending && t + 1e-9 >= rs.pending.at) {
          s[r.layer] = Math.min(s.c[r.layer].hp, s[r.layer] + rs.pending.amount)
          rs.pending = null
        }
        // An emptied layer is still repaired, as in the game: the HP goes back onto it.
        if (t + 1e-9 < rs.next || s[r.layer] >= s.c[r.layer].hp || burnt(s, r.index)) continue
        if (!pay(s, r.need)) {
          noCap(t, s)
          continue
        }
        const end = cycleEnd(t, rs.next, r.cycle)
        if (r.layer === 'shield') s.shield = Math.min(s.c.shield.hp, s.shield + r.amount)
        else rs.pending = { at: end, amount: r.amount }
        const empty = !!r.shots && --rs.shots <= 0
        if (empty) rs.shots = r.shots ?? 0
        const reload = empty ? r.reloadSec ?? 0 : 0
        s.running.set(r.index, { end, reload: reload ? 'repReload' : undefined })
        rs.next = end + reload
      }
    }

    // ----- Damage of this instant.
    const preHitA = trace && hits.get(A)!.some(v => v > 0) ? frac(A) : undefined
    const preHitB = trace && hits.get(B)!.some(v => v > 0) ? frac(B) : undefined
    for (const [me, them] of pairs) {
      const before = { s: them.shield, a: them.armor }
      const dealt = applyDamage(them, layersNow(them, t), hits.get(them) as number[], (taken) => {
        if (them.rah) taken.forEach((v, i) => ((them.rah as NonNullable<State['rah']>).damage[i] += v))
      })
      if (trace && dealt > 0) trace.impacts.push({ t, side: me.key, damage: dealt, beam: beams[me.key] })
      me.outcome.dealt += dealt
      me.dealtBucket += dealt
      // The first fall counts: a repair landing on an empty layer can bring it back for a moment.
      if (before.s > 0 && them.shield <= 0 && them.c.shield.hp > 0 && them.outcome.shieldDown === null) {
        them.outcome.shieldDown = t
        log(t, them, 'shieldDown')
      }
      if (before.a > 0 && them.armor <= 0 && them.c.armor.hp > 0 && them.outcome.armorDown === null) {
        them.outcome.armorDown = t
        log(t, them, 'armorDown')
      }
    }
    for (const s of [A, B]) {
      if (s.hull <= 0 && s.outcome.dead === null) {
        s.outcome.dead = t
        log(t, s, 'dead')
      }
    }
    finished = A.outcome.dead !== null || B.outcome.dead !== null
    // Only once someone has had a gun and lost its reach: two unarmed ships aren't "over", they're just flying.
    const anyArmed = A.weapons.length > 0 || B.weapons.length > 0
    const reachable = A.inRange === true || B.inRange === true
    if (!anyArmed || reachable || A.inFlight.length || B.inFlight.length) quietSince = null
    else quietSince ??= t
    if (quietSince !== null && t - quietSince >= OUT_OF_REACH_SEC) finished = true
    // Keep event stops exact even between normal one-second samples.
    const sampleDue = t + 1e-9 >= nextSample
    if (sampleDue || finished || preHitA || preHitB || (trace && (pulses.length || events.length !== beforeEvents))) {
      const fa = frac(A)
      const fb = frac(B)
      series.push({
        t,
        distance: d,
        transversal,
        pos: { ax: A.pos.x, ay: A.pos.y, bx: B.pos.x, by: B.pos.y },
        a: { ...fa, ...(preHitA && { beforeHit: preHitA }), v: length(A.vel), dealt: A.dealtBucket, ...(A.heat ? { heat: A.heat.peak() } : {}), ...atWork(A, t) },
        b: { ...fb, ...(preHitB && { beforeHit: preHitB }), v: length(B.vel), dealt: B.dealtBucket, ...(B.heat ? { heat: B.heat.peak() } : {}), ...atWork(B, t) }
      })
      A.dealtBucket = 0
      B.dealtBucket = 0
      if (sampleDue) nextSample += 1
    }
    if (finished) {
      end = t
      break
    }
  }

  // Missiles already launched keep flying after their ship dies, as in the game: a dead launcher can still take the
  // other one with it. The survivor holds its course, its shield recharges; nothing new is fired by either side.
  for (const [dead, alive] of [[A, B], [B, A]] as const) {
    if (dead.outcome.dead === null || alive.outcome.dead !== null || !dead.inFlight.length) continue
    const geo = lastGeo.get(dead)
    let t = end
    while (dead.inFlight.length && alive.hull > 0 && t < TIMELINE_MAX_SEC) {
      t += DT
      alive.previous = { ...alive.pos }
      alive.pos = { x: alive.pos.x + alive.vel.x * DT, y: alive.pos.y + alive.vel.y * DT }
      alive.shield = recharge(alive.shield, alive.c.shield.hp, alive.c.shieldRechargeSec, DT)
      const hit = [0, 0, 0, 0]
      dead.inFlight = dead.inFlight.filter((m) => {
        const travel = Math.min(m.remaining, m.w.missileVelocity! * DT)
        m.remaining -= travel
        const left = pursue(m.pos, alive.pos, travel)
        m.track?.xy.push(m.pos.x, m.pos.y)
        if (left > 0) return m.remaining > 1e-8
        const impact = application(m.w, { ...(geo as Geometry), targetSpeed: length(alive.vel), distance: 0, receding: 0 }).factor
        m.w.damage.forEach((v, i) => (hit[i] += v * m.boost * impact))
        return false
      })
      if (!hit.some((v) => v > 0)) continue
      const before = { s: alive.shield, a: alive.armor }
      const pre = trace ? frac(alive) : undefined
      const dealt = applyDamage(alive, layersNow(alive, t), hit, () => {})
      if (trace && dealt > 0) trace.impacts.push({ t, side: dead.key, damage: dealt, beam: false })
      dead.outcome.dealt += dealt
      if (before.s > 0 && alive.shield <= 0 && alive.c.shield.hp > 0 && alive.outcome.shieldDown === null) {
        alive.outcome.shieldDown = t
        log(t, alive, 'shieldDown')
      }
      if (before.a > 0 && alive.armor <= 0 && alive.c.armor.hp > 0 && alive.outcome.armorDown === null) {
        alive.outcome.armorDown = t
        log(t, alive, 'armorDown')
      }
      if (alive.hull <= 0) {
        alive.outcome.dead = t
        log(t, alive, 'dead')
      }
      const side = (s: State) => ({ ...frac(s), v: s.hull > 0 ? length(s.vel) : 0, dealt: s === dead ? dealt : 0, ...atWork(s, t) })
      const [pa, pb] = dead === A ? [side(A), { ...side(B), ...(pre && { beforeHit: pre }) }] : [{ ...side(A), ...(pre && { beforeHit: pre }) }, side(B)]
      series.push({ t, distance: Math.hypot(B.pos.x - A.pos.x, B.pos.y - A.pos.y), transversal: 0, pos: { ax: A.pos.x, ay: A.pos.y, bx: B.pos.x, by: B.pos.y }, a: pa, b: pb })
      end = t
    }
  }

  A.outcome.left = frac(A)
  B.outcome.left = frac(B)
  const ticks = Math.max(1, Math.round(end / DT) + 1)
  for (const s of [A, B]) {
    s.outcome.idle = s.idleSum / ticks
    s.outcome.averageDps = s.outcome.dealt / Math.max(end, 1)
  }
  for (const s of [A, B]) {
    if (!s.heat) continue
    s.outcome.heat = {
      peak: s.heatPeak,
      modules: s.heat.spec.modules.map((m) => ({ index: m.index, damage: Math.min(m.hp, s.heat!.damage.get(m.index) ?? 0), hp: m.hp, burnt: s.burntAt.get(m.index) ?? null }))
    }
  }
  if (a.rah) A.outcome.armorResist = [...A.c.armor.resist]
  if (b.rah) B.outcome.armorResist = [...B.c.armor.resist]
  const winner = A.outcome.dead !== null && B.outcome.dead !== null ? 'both' : B.outcome.dead !== null ? 'a' : A.outcome.dead !== null ? 'b' : null
  return { winner, end, a: A.outcome, b: B.outcome, events, series, ...(trace ? { trace } : {}) }
}

/** The fight at any moment between its points. Damage isn't blended: it is what the coming point says was dealt. */
/** What a side has at work at a moment, for the replay: modules, overheating, burnouts, drones. */
function atWork(s: State, t: number): Pick<SidePoint, 'on' | 'hot' | 'out' | 'dr' | 'dronePos' | 'droneHp' | 'droneEffects' | 'jammed'> {
  // A destroyed ship runs nothing, and its drones are gone with it.
  if (s.hull <= 0) return { on: [] }
  const on = new Set([...s.running.keys()].filter((i) => !burnt(s, i)))
  if (s.c.on && !s.propOn) on.delete(s.c.on.index)
  if (s.c.adc && s.adc.until > t) on.add(s.c.adc.index)
  const hot = s.heat ? [...on].filter((i) => hotOf(s, i)) : []
  const out = [...s.burntAt.keys()]
  const groups = s.flights
  const dr = groups.map((ws): [number, number, number, number] => [
    ws.w.typeId, survivors(ws), Math.round(ws.progress * 100) / 100, isSentry(ws.w) ? 1 : 0
  ])
  return {
    on: [...on].sort((a, b) => a - b),
    ...(hot.length ? { hot } : {}),
    ...(out.length ? { out } : {}),
    ...(s.jamUntil > t ? { jammed: true } : {}),
    ...(dr.length ? {
      dr, dronePos: groups.map(ws => ws.dronePos ? { ...ws.dronePos } : null),
      droneEffects: groups.map(ws => ws.projecting ? ws.w.drone?.effect?.kind ?? null : null),
      droneHp: groups.map(ws => {
        const p = ws.w.drone
        if (!p || !ws.members) return []
        const total = p.shield.hp + p.armor.hp + p.hull.hp
        return ws.members.map(m => m.hull > 0 ? (m.shield + m.armor + m.hull) / Math.max(total, 1) : 0)
      })
    } : {})
  }
}

/** How long the live damage reading looks back: two cycles of most long-cycle weapons (cruise launchers, large guns). */
export const RECENT_DPS_SEC = 20

/**
 * Damage a side dealt over the last seconds of the replay before `t`, per second, after the target's resists: the
 * damage that is landing now, as the ships close in or pull apart. Each sample holds the damage dealt since the one
 * before it; early in the fight the window is as long as the fight so far.
 */
export function recentDps(series: TimelinePoint[], t: number, side: 'a' | 'b', window = RECENT_DPS_SEC): number {
  if (!series.length || t <= series[0].t) return 0
  const from = Math.max(series[0].t, t - window)
  let sum = 0
  for (const p of series) if (p.t > from && p.t <= t + 1e-9) sum += p[side].dealt
  return sum / (t - from)
}

export function frameAt(series: TimelinePoint[], t: number): TimelinePoint {
  if (t <= series[0].t) return series[0]
  const last = series[series.length - 1]
  if (t >= last.t) return last
  let lo = 0
  let hi = series.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (series[mid].t < t) lo = mid
    else hi = mid
  }
  if (Math.abs(series[hi].t - t) < 1e-9) return series[hi]
  const p = series[hi - 1]
  const q = series[hi]
  const k = (t - p.t) / (q.t - p.t)
  const mix = (a: number, b: number): number => a + (b - a) * k
  const side = (x: TimelinePoint['a'], y: TimelinePoint['a']): TimelinePoint['a'] => ({
    s: mix(x.s, y.beforeHit?.s ?? y.s),
    a: mix(x.a, y.beforeHit?.a ?? y.a),
    h: mix(x.h, y.beforeHit?.h ?? y.h),
    c: mix(x.c, y.c),
    v: mix(x.v, y.v),
    dealt: y.dealt,
    ...(x.heat !== undefined && y.heat !== undefined ? { heat: mix(x.heat, y.heat) } : {}),
    // Discrete module states hold until the next sample. Drones fly in between.
    ...(x.on ? { on: x.on } : {}),
    ...(x.jammed ? { jammed: true } : {}),
    ...(x.droneEffects ? { droneEffects: x.droneEffects } : {}),
    ...(x.droneHp ? { droneHp: x.droneHp } : {}),
    ...(x.hot ? { hot: x.hot } : {}),
    ...(y.out ? { out: x.out ?? [] } : x.out ? { out: x.out } : {}),
    ...(x.dronePos ? { dronePos: x.dronePos.map((p, i) => {
      const q = y.dronePos?.[i]
      return p && q ? { x: mix(p.x, q.x), y: mix(p.y, q.y) } : p
    }) } : {}),
    ...(x.dr ? { dr: x.dr.map((d, i) => { const e = y.dr?.[i]; return e && d[2] >= 0 && e[2] >= 0 ? [d[0], d[1], mix(d[2], e[2]), d[3]] : d }) } : {})
  })
  return {
    t,
    distance: Math.hypot(mix(p.pos.bx, q.pos.bx) - mix(p.pos.ax, q.pos.ax), mix(p.pos.by, q.pos.by) - mix(p.pos.ay, q.pos.ay)),
    transversal: mix(p.transversal, q.transversal),
    pos: { ax: mix(p.pos.ax, q.pos.ax), ay: mix(p.pos.ay, q.pos.ay), bx: mix(p.pos.bx, q.pos.bx), by: mix(p.pos.by, q.pos.by) },
    a: side(p.a, q.a),
    b: side(p.b, q.b)
  }
}
