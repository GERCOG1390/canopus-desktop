// EVE client window icons (tools/icons/fetch_window_icons.py) as masks, coloured by the theme like the line glyphs:
// the text colour, the accent on the active page.

const files = import.meta.glob('../assets/gameicons/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

export type GameIconName =
  | 'charactersheet'
  | 'evemail'
  | 'fleet'
  | 'shipscan'
  | 'fitting'
  | 'killreport'
  | 'provinggrounds'
  | 'market'
  | 'industry'
  | 'map'
  | 'theagency'
  | 'settings'
  | 'loudspeaker_icon'

export function GameIcon({ name, size = 18 }: { name: GameIconName; size?: number }) {
  const url = files[`../assets/gameicons/${name}.png`]
  return <span className="game-icon" style={{ width: size, height: size, WebkitMaskImage: `url(${url})`, maskImage: `url(${url})` }} aria-hidden />
}
