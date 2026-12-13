import type { TimelineEvent } from './combatTimeline'

export type ReplaySide = 'a' | 'b'
export interface Volley {
  side: ReplaySide
  start: number
  /** One pair at launch, then one per engine tick until impact, expiry or the end of the fight. */
  xy: number[]
  count: number
}
export interface ReplayTrace {
  dt: number
  volleys: Volley[]
  pulses: { side: ReplaySide; t: number; x: number; y: number; radius: number }[]
  impacts: { side: ReplaySide; t: number; damage: number; beam: boolean }[]
}

/** Each volley has one world-space path even if several launchers fired together. */
export function volleyAt(v: Volley, t: number, dt: number) {
  const step = (t - v.start) / dt
  const last = v.xy.length / 2 - 1
  if (step < -1e-8 || step >= last - 1e-8) return null
  const i = Math.max(0, Math.floor(step)) * 2
  const k = Math.max(0, step - i / 2)
  const dx = v.xy[i + 2] - v.xy[i]
  const dy = v.xy[i + 3] - v.xy[i + 1]
  return { x: v.xy[i] + dx * k, y: v.xy[i + 1] + dy * k, dx, dy }
}

/** Events on the same tick form one stop, including simultaneous deaths. */
export function eventStop(events: TimelineEvent[], t: number | null, direction: 1 | -1): number | undefined {
  if (t === null) return direction === 1 ? events[0]?.t : undefined
  if (direction === 1) return events.find(e => e.t > t + 1e-6)?.t
  for (let i = events.length - 1; i >= 0; i--) if (events[i].t < t - 1e-6) return events[i].t
  return undefined
}

export function clock(t: number): string {
  const tenths = Math.round(Math.max(0, t) * 10)
  const two = (n: number) => String(n).padStart(2, '0')
  return two(Math.floor(tenths / 600)) + ':' + two(Math.floor(tenths / 10) % 60) + '.' + tenths % 10
}
