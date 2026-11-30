// Fits from killmails, for the combat simulator: what a killed ship carried is a fit someone really flew. From a
// pasted kill (zKillboard or ESI link) or from a pilot's recent losses on zKillboard (how they fit the ships they fly).

import type { FitSpec } from '../../../shared/fit'
import type { KillRef } from '../../../shared/killLink.ts'
import { esi } from './esi'
import { fromEsiItems } from './fitting'

export interface KillVictim {
  character_id?: number
  ship_type_id: number
  items?: { flag: number; item_type_id: number; quantity_dropped?: number; quantity_destroyed?: number }[]
}

export interface ZkbKill {
  killmail_id: number
  killmail_time?: string
  victim?: KillVictim
  zkb: { hash: string; totalValue?: number }
}

export type FullKill = ZkbKill & { victim: KillVictim; killmail_time: string }

/** Inventory category of ships */
const SHIP_CATEGORY = 6

/** Capsules carry nothing to fight with. */
const CAPSULES = new Set([670, 33328])

/** The killmail itself: zKillboard sends it whole these days; when it doesn't, ESI does, with the hash. */
async function withVictim(k: ZkbKill): Promise<FullKill> {
  if (k.victim && k.killmail_time) return k as FullKill
  const full = await esi<{ victim: KillVictim; killmail_time: string }>(`/killmails/${k.killmail_id}/${k.zkb.hash}/`)
  return { ...k, ...full }
}

export async function killFit(k: ZkbKill, name: string): Promise<FitSpec> {
  const v = (await withVictim(k)).victim
  const items = (v.items ?? []).map((i) => ({ typeId: i.item_type_id, flag: i.flag, qty: (i.quantity_dropped ?? 0) + (i.quantity_destroyed ?? 0) }))
  return fromEsiItems(v.ship_type_id, name, items)
}

/** A pasted kill: its victim's ship and fit, and who flew it. */
export async function fitFromKill(ref: KillRef): Promise<{ fit: FitSpec; victimId?: number; time: string }> {
  let k: ZkbKill
  if (ref.hash) k = { killmail_id: ref.id, zkb: { hash: ref.hash } }
  else {
    const list = await window.api.request<ZkbKill[]>(`https://zkillboard.com/api/killID/${ref.id}/`)
    if (!list?.length) throw new Error('zKillboard не знает такого килла')
    k = list[0]
  }
  const full = await withVictim(k)
  if (CAPSULES.has(full.victim.ship_type_id)) throw new Error('Это капсула: в ней нечем воевать')
  const fit = await killFit(full, `Килл ${ref.id}`)
  return { fit, victimId: full.victim.character_id, time: full.killmail_time }
}

/** A pilot's recent ship losses, newest first (capsules left out). */
export async function pilotLosses(characterId: number): Promise<FullKill[]> {
  const list = await window.api.request<ZkbKill[]>(`https://zkillboard.com/api/losses/characterID/${characterId}/`)
  const full = (await Promise.all((list ?? []).slice(0, 30).map((k) => withVictim(k).catch(() => null)))).filter((k): k is FullKill => !!k)
  // Ships only: a lost mobile tractor unit or depot is a killmail too.
  const basics = await window.api.sde.basics([...new Set(full.map((k) => k.victim.ship_type_id))])
  return full
    .filter((k) => basics[k.victim.ship_type_id]?.c === SHIP_CATEGORY && !CAPSULES.has(k.victim.ship_type_id))
    .sort((a, b) => b.killmail_time.localeCompare(a.killmail_time))
}

/**
 * The fit a pilot most likely flies now: their latest loss in the ship they fly most (by zKillboard's recent ships),
 * else their latest loss in anything.
 */
export async function likelyFit(characterId: number, name: string, ships: number[] = []): Promise<FitSpec | null> {
  const losses = await pilotLosses(characterId)
  const pick = ships.map((s) => losses.find((k) => k.victim.ship_type_id === s)).find(Boolean) ?? losses[0]
  if (!pick) return null
  return killFit(pick, `${name} · ${pick.killmail_time.slice(0, 10)}`)
}
