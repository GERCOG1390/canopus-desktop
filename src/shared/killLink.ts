// A killmail as players paste it: a zKillboard link, an ESI killmail link (with its hash) or the bare kill ID.

export interface KillRef {
  id: number
  /** From an ESI link: enough to fetch the killmail from ESI without zKillboard */
  hash?: string
}

export function parseKillRef(text: string): KillRef | null {
  const t = text.trim()
  const esi = t.match(/killmails\/(\d+)\/([0-9a-f]{40})/i)
  if (esi) return { id: Number(esi[1]), hash: esi[2].toLowerCase() }
  const zkb = t.match(/zkillboard\.com\/kill\/(\d+)/i)
  if (zkb) return { id: Number(zkb[1]) }
  if (/^\d{5,12}$/.test(t)) return { id: Number(t) }
  return null
}
