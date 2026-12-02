// Hulls under the sections of the market's Ships group, as in the fitting tool's ship browser and the game's market:
// Frigates, Destroyers, Cruisers… Capital Ships, Haulers, Special Edition Ships, smallest first.

import { useEffect, useState } from 'react'
import type { MarketNode } from '../../../shared/sde'

/** The market group "Ships" */
export const SHIPS_MARKET_GROUP = 4

export interface ShipSection<T> {
  /** Market group id; 0 for hulls outside the market */
  id: number
  node?: MarketNode
  items: T[]
}

/** Each hull's section of the Ships market group, and the sections in the market's order (by ship size). */
export function useShipSections(shipTypeIds: number[], lang: 0 | 1): { sections: MarketNode[]; sectionOf: Record<number, number> } {
  const key = [...new Set(shipTypeIds)].sort((a, b) => a - b).join(',')
  const [sections, setSections] = useState<MarketNode[]>([])
  const [sectionOf, setSectionOf] = useState<Record<number, number>>({})
  useEffect(() => {
    void window.api.sde.marketChildren(SHIPS_MARKET_GROUP, 'size', lang).then((level) => setSections(level.groups))
  }, [lang])
  useEffect(() => {
    if (!key) return
    let live = true
    const ids = key.split(',').map(Number)
    void Promise.all(ids.map((id) => window.api.sde.marketPath(id))).then((paths) => {
      if (!live) return
      const out: Record<number, number> = {}
      ids.forEach((id, i) => {
        const p = paths[i]
        const at = p.indexOf(SHIPS_MARKET_GROUP)
        out[id] = at >= 0 && p[at + 1] !== undefined ? p[at + 1] : 0
      })
      setSectionOf(out)
    })
    return () => {
      live = false
    }
  }, [key])
  return { sections, sectionOf }
}

/** Items put under their hull's section, in the market's order; hulls outside the market last. Items keep their order. */
export function bySection<T>(items: T[], shipOf: (item: T) => number, sections: MarketNode[], sectionOf: Record<number, number>): ShipSection<T>[] {
  const out = new Map<number, T[]>()
  for (const item of items) {
    const id = sectionOf[shipOf(item)] ?? 0
    const list = out.get(id)
    if (list) list.push(item)
    else out.set(id, [item])
  }
  const rank = (id: number): number => {
    const i = sections.findIndex((s) => s.id === id)
    return i < 0 ? sections.length : i
  }
  return [...out.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([id, list]) => ({ id, node: sections.find((s) => s.id === id), items: list }))
}
