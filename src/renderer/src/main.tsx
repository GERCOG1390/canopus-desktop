import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { WIDGET_VIEWS, type WidgetView } from '../../shared/widgets'
import '@fontsource/exo-2/500.css'
import '@fontsource/exo-2/600.css'
import '@fontsource/exo-2/700.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './styles.css'
import { applyAppearance } from './lib/appearance'

// Open plain <a target="_blank"> links in the system browser.
document.addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest('a[href^="https://"]') as HTMLAnchorElement | null
  if (link) {
    e.preventDefault()
    void window.api.openExternal(link.href)
  }
})

// The image server has no icon for some items (SKINs, for one): a quiet hexagon instead of a broken picture.
const NO_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#74767b" stroke-width="1.4" stroke-linejoin="round"><path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/></svg>')}`
document.addEventListener(
  'error',
  (e) => {
    const img = e.target
    if (img instanceof HTMLImageElement && img.src !== NO_ICON) img.src = NO_ICON
  },
  true
)

// Every window (main, overlay, combat simulator) takes the theme and density from the settings.
void window.api.settings.get().then(applyAppearance)
window.api.onSettingsChanged(() => void window.api.settings.get().then(applyAppearance))

// The overlay, its mini-windows and the combat simulator load the same page with #overlay,
// #widget-<view>, #combat and #fitshot. Each loads only its own code: a mini-window no longer
// parses the whole app, the 3D map and the simulator.
const widget = /^#widget-(\w+)$/.exec(location.hash)?.[1] as WidgetView | undefined
const root = createRoot(document.getElementById('root')!)
const show = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>)
if (location.hash === '#overlay') void import('./Overlay').then((m) => show(<m.default />))
else if (location.hash === '#previews') void import('./Previews').then((m) => show(<m.default />))
else if (widget && WIDGET_VIEWS.includes(widget)) void import('./Widget').then((m) => show(<m.default view={widget} />))
else if (location.hash === '#combat') void import('./CombatWindow').then((m) => show(<m.default />))
else if (location.hash === '#fitshot') void import('./FitShot').then((m) => show(<m.default />))
else void import('./App').then((m) => show(<m.default />))
