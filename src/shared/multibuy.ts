// A list for the in-game market's Multibuy window: one "Name quantity" line per item, English names (what the game
// reads whatever the client language), the same item added up.

export function multibuyText(items: [number, number][], name: (typeId: number) => string | undefined): string {
  const qty = new Map<number, number>()
  for (const [id, n] of items) if (n > 0) qty.set(id, (qty.get(id) ?? 0) + n)
  return [...qty]
    .map(([id, n]) => {
      const nm = name(id)
      return nm ? `${nm} ${n}` : null
    })
    .filter((l): l is string => !!l)
    .join('\n')
}
