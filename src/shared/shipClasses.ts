// Hulls sorted into their classes, as the game groups them (Frigate, Heavy Assault Cruiser, Dreadnought…), in the
// order players know: by size, each base class before its specialised ones. A class not on the list (a new one CCP
// adds) comes after them, the lighter first.

/** Ship inventory groups, small to big; each size's base class first. Checked against the SDE. */
export const SHIP_CLASS_ORDER = [
  31, 237, // Shuttle, Corvette
  25, 324, 831, 830, 834, 893, 1527, 1283, 1022, // Frigate, Assault Frigate, Interceptor, Covert Ops, Stealth Bomber, Electronic Attack Ship, Logistics Frigate, Expedition Frigate, Prototype Exploration Ship
  420, 541, 1305, 1534, // Destroyer, Interdictor, Tactical Destroyer, Command Destroyer
  26, 358, 832, 833, 906, 894, 963, 1972, // Cruiser, Heavy Assault Cruiser, Logistics, Force Recon, Combat Recon, Heavy Interdiction Cruiser, Strategic Cruiser, Flag Cruiser
  419, 1201, 540, // Combat Battlecruiser, Attack Battlecruiser, Command Ship
  27, 898, 900, // Battleship, Black Ops, Marauder
  485, 4594, 1538, 547, 659, 30, // Dreadnought, Lancer Dreadnought, Force Auxiliary, Carrier, Supercarrier, Titan
  463, 543, 28, 1202, 380, 941, 883, 513, 902 // Mining Barge, Exhumer, Hauler, Blockade Runner, Deep Space Transport, Industrial Command Ship, Capital Industrial Ship, Freighter, Jump Freighter
]

export interface ClassedHull<T> {
  /** The hull's inventory group (its class) */
  group: number
  mass: number
  item: T
}

export interface ShipClass<T> {
  group: number
  items: T[]
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Classes in SHIP_CLASS_ORDER, then any other by the median mass of its hulls (equal ones by name); a class keeps the order its hulls came in. */
export function byShipClass<T>(hulls: ClassedHull<T>[], className: (group: number) => string, order: number[] = SHIP_CLASS_ORDER): ShipClass<T>[] {
  const rank = (g: number): number => {
    const i = order.indexOf(g)
    return i < 0 ? order.length : i
  }
  const groups = new Map<number, ClassedHull<T>[]>()
  for (const h of hulls) {
    const list = groups.get(h.group)
    if (list) list.push(h)
    else groups.set(h.group, [h])
  }
  return [...groups.entries()]
    .map(([group, list]) => ({ group, weight: median(list.map((h) => h.mass)), items: list.map((h) => h.item) }))
    .sort((a, b) => rank(a.group) - rank(b.group) || a.weight - b.weight || className(a.group).localeCompare(className(b.group)))
    .map(({ group, items }) => ({ group, items }))
}
