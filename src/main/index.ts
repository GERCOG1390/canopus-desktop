import { restartsChannels, restartsLogs } from '../shared/settingsChange'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { FitShotData, RequestOptions, Settings } from '../shared/types'
import * as auth from './auth'
import { request } from './http'
import * as sde from './sde'
import * as dogma from './dogma'
import * as combat from './dogma/combat'
import * as npc from './dogma/npc'
import * as abyss from './dogma/abyss'
import * as fleet from './dogma/fleet'
import * as projected from './dogma/projected'
import { NPC_FACTIONS, type NpcFaction } from '../shared/npc'
import type { AbyssFaction, AbyssWeather } from '../shared/abyss'
import type { CombatPilot, CombatScenario } from '../shared/combat'
import { handleIconScheme, registerIconScheme } from './icons'
import type { AgentQuery } from '../shared/agents'
import type { FitSpec, FleetBoost, SkillSource } from '../shared/fit'
import type { IntelSettings, OverlaySummary } from '../shared/intel'
import * as intel from './intel'
import { loadSettings, saveSettings } from './storage'
import * as notifier from './notifier'
import * as combatlog from './combatlog'
import { runSmoke } from './smoke'
import * as updater from './updater'
import * as stream from './stream'
import * as widgets from './widgets'
import * as previews from './previews'
import * as assistant from './assistant'
import * as knowledge from './knowledge'
import * as radar from './radar'
import type { RadarKill, RadarSettings } from '../shared/radar'
import type { AssistantAuth, ResponseItem, ToolDef } from '../shared/assistant'
import type { ClientWindow, PreviewSettings } from '../shared/previews'
import type { WidgetView } from '../shared/widgets'
import { storeGet, storeSet } from './userstore'
import appIconPath from '../../build/icon.png?asset'

// A separate profile (settings, tokens, SDE cache) — handy for testing and screenshots.
if (process.env.CANOPUS_USER_DATA) app.setPath('userData', process.env.CANOPUS_USER_DATA)

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
/** Set when the app really quits (tray menu, update): closing the window then doesn't just hide it. */
let quitting = false

function openExternal(url: string): void {
  if (/^https:\/\//i.test(url)) void shell.openExternal(url)
}

function createWindow(): void {
  const settings = loadSettings()
  mainWindow = new BrowserWindow({
    icon: appIconPath,
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    title: 'Canopus',
    backgroundColor: '#131416',
    autoHideMenuBar: true,
    alwaysOnTop: settings.alwaysOnTop,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      // Keep scanning clipboard/log events while the window sits behind the game.
      backgroundThrottling: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })

  loadRenderer(mainWindow)
  // With the tray enabled, closing the window hides Canopus; notifications keep running.
  mainWindow.on('close', (e) => {
    if (quitting || !loadSettings().notify.tray || !tray) return
    e.preventDefault()
    mainWindow?.hide()
  })
  // The overlay is a secondary window: closing the main window quits the app.
  mainWindow.on('closed', () => {
    mainWindow = null
    app.quit()
  })
}

function showMain(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  // The macOS menu bar is taller than the Windows tray.
  const size = process.platform === 'darwin' ? 18 : 16
  const icon = nativeImage.createFromPath(appIconPath).resize({ width: size, height: size })
  tray = new Tray(icon)
  tray.setToolTip('Canopus')
  const en = () => loadSettings().lang === 'en'
  const menu = () =>
    Menu.buildFromTemplate([
      { label: en() ? 'Open Canopus' : 'Открыть Canopus', click: showMain },
      {
        label: en() ? 'Intel overlay' : 'Оверлей разведки',
        type: 'checkbox',
        checked: loadSettings().intel.overlay.enabled,
        click: (item) => {
          intel.setOverlay({ enabled: item.checked }, loadRenderer, PRELOAD)
          sendToMain('intel:settingsChanged', null)
        }
      },
      { label: en() ? 'Check notifications now' : 'Проверить уведомления', click: () => void notifier.checkNow() },
      { type: 'separator' },
      {
        label: en() ? 'Quit' : 'Выход',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  tray.on('click', showMain)
  // Rebuilt on every open so the labels follow the language and the overlay state.
  tray.on('right-click', () => tray?.popUpContextMenu(menu()))
}

const PRELOAD = join(__dirname, '../preload/index.js')

function loadRenderer(win: BrowserWindow, hash = ''): void {
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? `#${hash}` : ''))
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

// ---------- Combat simulator window ----------

let combatWindow: BrowserWindow | null = null
/** "Your" side: the fit open in the fitting tool, kept in sync while the simulator is open. */
let combatAttacker: CombatPilot | null = null
/** An opponent sent to the simulator before its window was ready to take it */
let combatDefender: CombatPilot | null = null

function openCombatWindow(): void {
  if (combatWindow && !combatWindow.isDestroyed()) {
    if (combatWindow.isMinimized()) combatWindow.restore()
    combatWindow.focus()
    return
  }
  combatWindow = new BrowserWindow({
    icon: appIconPath,
    width: 1280,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'Canopus — симуляция боя',
    backgroundColor: '#131416',
    autoHideMenuBar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true }
  })
  combatWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  combatWindow.on('closed', () => (combatWindow = null))
  loadRenderer(combatWindow, 'combat')
}

// ---------- Fit snapshot window ----------

/** The fit shown in the snapshot window: one picture with every module and the resulting stats. */
let fitShot: FitShotData | null = null
let fitShotWindow: BrowserWindow | null = null

function openFitShot(pilot: FitShotData): void {
  fitShot = pilot
  if (fitShotWindow && !fitShotWindow.isDestroyed()) {
    fitShotWindow.webContents.send('fitshot:fit', pilot)
    if (fitShotWindow.isMinimized()) fitShotWindow.restore()
    fitShotWindow.focus()
    return
  }
  fitShotWindow = new BrowserWindow({
    icon: appIconPath,
    width: 980,
    height: 720,
    title: 'Canopus — снимок фита',
    backgroundColor: '#131416',
    autoHideMenuBar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true }
  })
  fitShotWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  fitShotWindow.on('closed', () => (fitShotWindow = null))
  loadRenderer(fitShotWindow, 'fitshot')
}

// ---------- Kill radar ----------

const isk = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : `${Math.round(v / 1e6)}M`)

/** Desktop and Discord alert for a radar kill, as the settings ask. */
function radarAlert(k: RadarKill): void {
  const s = loadSettings()
  const danger = k.camp || k.bubbles || k.smartbombs
  if (s.radar.notify === 'off' || (s.radar.notify === 'danger' && !danger)) return
  // Older kills (from the feed's backlog when the radar starts) are listed, not announced.
  if (Date.now() - Date.parse(k.time) > 10 * 60_000) return
  const ru = s.lang !== 'en'
  const where = `${k.system}${k.gate ? ` → ${k.gate.toName}` : ''}`
  const dist = k.jumps !== undefined ? (ru ? ` (${k.jumps} пр.)` : ` (${k.jumps} j)`) : ru ? ' (на маршруте)' : ' (on route)'
  const kind = k.camp ? (ru ? 'Кемп' : 'Gate camp') : k.smartbombs ? (ru ? 'Смартбомбы' : 'Smartbombs') : k.bubbles ? (ru ? 'Бубли' : 'Bubbles') : ru ? 'Убийство' : 'Kill'
  const title = `${kind}: ${where}${dist}`
  const body = `${k.victimShipName} · ${isk(k.value)} ISK · ${k.attackers} ${ru ? 'атак.' : 'attackers'}${k.attackerShips.length ? `\n${k.attackerShips.join(', ')}` : ''}\nhttps://zkillboard.com/kill/${k.id}/`
  if (Notification.isSupported()) new Notification({ title, body, silent: true }).show()
  if (s.radar.discord && s.intel.discord.webhook) intel.postDiscord(s.intel.discord.webhook, title, body, 'channel')
}

function startRadar(): void {
  radar.apply({
    // Every window: the main one, the intel overlay and the radar mini-window.
    kill: (k) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('radar:kill', k)
      radarAlert(k)
    },
    status: (st) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('radar:status', st)
    }
  })
}

const sendToMain = (channel: string, payload: unknown): void => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

function registerIpc(): void {
  ipcMain.handle('http:request', (_e, url: string, options?: RequestOptions) => request(url, options))

  ipcMain.handle('auth:login', (_e, extended?: boolean, corp?: boolean, mode?: auth.LoginMode) => auth.login(!!extended, !!corp, mode))
  ipcMain.handle('auth:cancel', () => auth.cancelLogin())
  ipcMain.handle('auth:extraScopes', () => [...auth.EXTRA_SCOPES, ...auth.CORP_SCOPES])
  ipcMain.handle('auth:characters', () => auth.characters())
  ipcMain.handle('auth:logout', (_e, characterId: number) => auth.logout(characterId))
  ipcMain.handle('auth:callbackUrl', () => auth.CALLBACK_URL)
  ipcMain.handle('auth:scopes', () => auth.SCOPES)
  ipcMain.handle('auth:scopeTiers', () => ({ base: auth.SCOPES, extra: auth.EXTRA_SCOPES, corp: auth.CORP_SCOPES }))

  ipcMain.handle('settings:get', () => loadSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => {
    const prev = loadSettings()
    const next = { ...prev, ...patch }
    saveSettings(next)
    mainWindow?.setAlwaysOnTop(next.alwaysOnTop)
    if (patch.stream || (patch.activeCharacterId !== undefined && !next.stream.characterId)) stream.apply()
    if (patch.intel) {
      intel.applyClipboardSetting()
      intel.applyOverlay(loadRenderer, PRELOAD)
    }
    // Only a real change of character or log folder restarts the log readers (and drops the combat log read so far).
    if (restartsLogs(patch, prev)) {
      intel.restartLog()
      combatlog.restartCombatLog()
    }
    if (restartsChannels(patch, prev)) intel.restartChannels()
    return next
  })

  ipcMain.handle('intel:restartLog', () => intel.restartLog())
  ipcMain.handle('intel:publish', (_e, summary: OverlaySummary) => intel.publish(summary))
  ipcMain.handle('intel:lastSummary', () => intel.getLastSummary())
  ipcMain.handle('intel:notify', (_e, title: string, body: string, kind?: 'local' | 'channel') => intel.notify(title, body, kind))
  ipcMain.handle('intel:testDiscord', (_e, url: string) => intel.testDiscord(url))
  ipcMain.handle('intel:setOverlay', (_e, patch: Partial<IntelSettings['overlay']>) => {
    intel.setOverlay(patch, loadRenderer, PRELOAD)
    sendToMain('intel:settingsChanged', null)
  })
  ipcMain.handle('intel:resolveTypeNames', (_e, names: string[]) => sde.resolveTypeNames(names))
  ipcMain.handle('intel:listChannels', () => intel.listChannels())
  ipcMain.handle('intel:channelStatus', () => intel.channelStatus())
  ipcMain.handle('intel:recentReports', () => intel.recentReports())
  ipcMain.handle('intel:jumpsFrom', (_e, fromId: number, ids: number[]) => sde.jumpsFrom(fromId, ids))
  ipcMain.handle('intel:systemId', (_e, name: string) => sde.systemIdByName(name))

  ipcMain.handle('shell:openExternal', (_e, url: string) => openExternal(url))
  ipcMain.handle('notify:history', () => notifier.notifyHistory())
  ipcMain.handle('ratting:events', () => combatlog.combatLogEvents())
  ipcMain.handle('combatReport:logs', () => combatlog.combatLogs())
  ipcMain.handle('combatReport:fights', (_e, file: string) => combatlog.combatFights(file))
  ipcMain.handle('store:get', (_e, key: string) => storeGet(key))
  ipcMain.handle('store:set', (_e, key: string, value: unknown) => storeSet(key, value))
  ipcMain.handle('notify:checkNow', () => notifier.checkNow())
  ipcMain.handle('update:status', () => updater.updateStatus())
  ipcMain.handle('update:check', () => updater.checkForUpdate(true))
  ipcMain.handle('update:download', () => updater.downloadUpdate())
  ipcMain.handle('update:install', () =>
    updater.installAndRestart(() => {
      quitting = true
      app.quit()
    })
  )

  ipcMain.handle('sde:status', () => sde.getStatus())
  ipcMain.handle('sde:update', () => sde.initSde())
  ipcMain.handle('sde:basics', (_e, ids: number[]) => sde.basics(ids))
  ipcMain.handle('sde:search', (_e, q: string, opts) => sde.search(q, opts))
  ipcMain.handle('sde:searchSystems', async (_e, q: string, limit?: number) => (await sde.whenLoaded(), sde.searchSystems(q, limit)))
  ipcMain.handle('sde:system', (_e, id: number) => sde.system(id))
  ipcMain.handle('sde:wormholeTypes', () => sde.wormholeTypes())
  ipcMain.handle('sde:piSchematics', () => sde.piSchematics())
  ipcMain.handle('sde:productionRecipes', (_e, root: number) => sde.productionRecipes(root))
  ipcMain.handle('sde:regions', () => sde.regionList())
  ipcMain.handle('sde:haulVolumes', (_e, ids: number[]) => sde.haulVolumes(ids))
  ipcMain.handle('sde:compressedOres', () => sde.compressedOres())
  ipcMain.handle('sde:reprocessYields', (_e, ids: number[]) => sde.reprocessYields(ids))
  ipcMain.handle('sde:inventableTypes', () => sde.inventableTypes())
  ipcMain.handle('sde:inventionFor', (_e, id: number) => sde.inventionFor(id))
  ipcMain.handle('sde:agents', (_e, q: AgentQuery) => sde.agents(q))
  ipcMain.handle('sde:mutableTypes', () => sde.mutableTypes())
  ipcMain.handle('sde:mutaplasmidsFor', (_e, typeId: number) => sde.mutaplasmidsFor(typeId))
  ipcMain.handle('sde:systemPlanets', (_e, ids: number[]) => sde.systemPlanets(ids))
  ipcMain.handle('sde:colonySites', (_e, from: number, radius: number, needs: number[][]) => sde.colonySites(from, radius, needs))
  ipcMain.handle('sde:jumpRoute', (_e, from: number, to: number, range: number) => sde.jumpRoute(from, to, range))
  ipcMain.handle('sde:lightYears', (_e, from: number, to: number) => sde.lightYears(from, to))
  ipcMain.handle('sde:galaxy', () => sde.galaxy())
  ipcMain.handle('sde:campaigns', () => sde.campaigns())
  ipcMain.handle('sde:jobTypes', () => sde.jobTypes())
  ipcMain.handle('widgets:set', (_e, view: WidgetView, enabled: boolean) => {
    const w = widgets.setWidget(view, enabled, loadRenderer, PRELOAD)
    // A mini-window closed by its own ✕: the settings in the main window follow.
    sendToMain('intel:settingsChanged', null)
    return w
  })
  ipcMain.handle('widgets:opacity', (_e, opacity: number) => widgets.setWidgetOpacity(opacity, loadRenderer, PRELOAD))
  ipcMain.handle('previews:list', () => previews.listClients())
  ipcMain.handle('previews:activate', async (_e, client: ClientWindow) => {
    previews.activate(client)
    previews.setActiveIndex(client.id, await previews.listClients())
  })
  ipcMain.handle('previews:set', (_e, patch: Partial<PreviewSettings>) => {
    const p = previews.setPreviews(patch, loadRenderer, PRELOAD)
    sendToMain('intel:settingsChanged', null)
    return p
  })
  ipcMain.handle('previews:permissions', () => previews.permissions())
  ipcMain.handle('stream:status', () => stream.streamStatus())
  ipcMain.handle('stream:state', () => stream.streamState())
  ipcMain.handle('stream:reset', () => stream.resetSession())
  ipcMain.handle('sde:blueprintProducts', (_e, ids: number[]) => sde.blueprintProducts(ids))
  ipcMain.handle('sde:parseBridges', (_e, text: string) => sde.parseBridges(text))
  ipcMain.handle('sde:routeLocal', (_e, from: number, to: number, flag: 'secure' | 'shortest' | 'insecure', bridges: [number, number][], avoid?: number[]) =>
    sde.routeLocal(from, to, flag, bridges, avoid)
  )
  ipcMain.handle('sde:info', (_e, id: number) => sde.info(id))
  ipcMain.handle('sde:skillCatalog', () => sde.skillCatalog())
  ipcMain.handle('sde:attributeIcons', () => sde.attributeIcons())
  ipcMain.handle('sde:groupNames', (_e, ids: number[]) => sde.groupNames(ids))
  ipcMain.handle('sde:marketChildren', (_e, parent: number | null, order: 'name' | 'size', lang: 0 | 1, filterKey?: string) =>
    sde.marketChildren(parent, order, lang, filterKey)
  )
  ipcMain.handle('sde:setMarketFilter', (_e, key: string, ids: number[]) => sde.setMarketFilter(key, ids))
  ipcMain.handle('sde:marketPath', (_e, typeId: number) => sde.marketPath(typeId))
  ipcMain.handle('sde:marketTypesIn', (_e, groupId: number) => sde.marketTypesIn(groupId))
  ipcMain.handle('sde:requiredSkills', (_e, ids: number[]) => sde.requiredSkills(ids))
  ipcMain.handle('sde:skillPlan', (_e, goals: { typeId: number; level?: number }[]) => sde.skillPlan(goals))
  ipcMain.handle('sde:attributeIds', (_e, names: string[]) => sde.attributeIds(names))
  ipcMain.handle('sde:attributeNames', (_e, ids: number[]) => sde.attributeNames(ids))
  ipcMain.handle('sde:dogmaAttrs', (_e, ids: number[], attrIds: number[]) => sde.dogmaAttrs(ids, attrIds))
  ipcMain.handle('sde:blueprintForProduct', (_e, id: number) => sde.blueprintForProduct(id))

  ipcMain.handle('fit:calculate', (_e, spec: FitSpec, skills: SkillSource) => dogma.calculateFit(spec, skills))
  ipcMain.handle('fit:fleetOptions', () => {
    const db = sde.sdeForDogma()
    const charges = fleet.burstCharges(db)
    const ships = fleet.boosterShips(db)
    return {
      ships,
      charges,
      mindlinks: fleet.mindlinks(db),
      family: Object.fromEntries(charges.map((c) => [c, db.types[fleet.burstModuleFor(db, c) ?? 0]?.n ?? ['', '']])),
      highSlots: Object.fromEntries(ships.map((s) => [s, db.dogma[s]?.a[14] ?? 0]))
    }
  })
  ipcMain.handle('fit:fleetDetails', (_e, boost: FleetBoost) => fleet.burstDetails(sde.sdeForDogma(), boost))
  ipcMain.handle('fit:projectedOptions', () => projected.projectedOptions(sde.sdeForDogma()))
  ipcMain.handle('fit:projectedHulls', (_e, typeId: number) => projected.carrierHulls(sde.sdeForDogma(), typeId))
  ipcMain.handle('fit:npcProfiles', () => Object.fromEntries(NPC_FACTIONS.map((f) => [f, npc.npcDamageProfile(f)]).filter(([, w]) => w)))
  ipcMain.handle('fit:npcDamage', (_e, spec: FitSpec, skills: SkillSource, faction: NpcFaction, distance?: number) => npc.npcDamage(spec, skills, faction, distance))
  ipcMain.handle('fit:abyss', (_e, spec: FitSpec, skills: SkillSource, weather: AbyssWeather, strength: number, faction?: AbyssFaction) => abyss.abyssPlan(spec, skills, weather, strength, faction))
  ipcMain.handle('fit:modes', (_e, shipTypeId: number) => dogma.modesOf(shipTypeId))
  ipcMain.handle('fit:variants', (_e, spec: FitSpec, skills: SkillSource) => dogma.fitVariants(spec, skills))
  ipcMain.handle('fit:metrics', (_e, spec: FitSpec, skills: SkillSource) => dogma.fitMetrics(dogma.calculateFit(spec, skills)))
  ipcMain.handle('fit:skillGains', (_e, spec: FitSpec, levels: Record<number, number>) => dogma.skillGains(spec, levels))

  ipcMain.handle('combat:open', (_e, attacker?: CombatPilot, defender?: CombatPilot) => {
    const live = combatWindow && !combatWindow.isDestroyed()
    if (attacker) {
      combatAttacker = attacker
      if (live) combatWindow!.webContents.send('combat:attacker', attacker)
    }
    // An open window takes the opponent at once; a new one asks for it when it loads.
    if (defender) {
      if (live) combatWindow!.webContents.send('combat:defender', defender)
      else combatDefender = defender
    }
    openCombatWindow()
  })
  ipcMain.handle('combat:takeDefender', () => {
    const d = combatDefender
    combatDefender = null
    return d
  })
  ipcMain.handle('combat:setAttacker', (_e, attacker: CombatPilot) => {
    combatAttacker = attacker
    if (combatWindow && !combatWindow.isDestroyed()) combatWindow.webContents.send('combat:attacker', attacker)
  })
  ipcMain.handle('radar:status', () => radar.status())
  ipcMain.handle('radar:set', (_e, patch: Partial<RadarSettings>) => {
    const s = loadSettings()
    s.radar = { ...s.radar, ...patch }
    saveSettings(s)
    startRadar()
    sendToMain('intel:settingsChanged', null)
    return s.radar
  })
  ipcMain.handle('radar:setHere', (_e, id: number | null) => radar.setHere(id))
  ipcMain.handle('radar:setRoute', (_e, ids: number[]) => radar.setRoute(ids))
  ipcMain.handle('knowledge:status', () => knowledge.status())
  ipcMain.handle('knowledge:update', (e) => knowledge.update(e.sender))
  ipcMain.handle('knowledge:refreshIfStale', (e) => knowledge.refreshIfStale(e.sender))
  ipcMain.handle('knowledge:search', (_e, query: string, limit?: number, source?: 'uni' | 'ccp' | 'notes') => knowledge.search(query, limit, source))
  ipcMain.handle('assistant:account', () => assistant.account())
  ipcMain.handle('assistant:setKey', (_e, key: string) => assistant.setKey(key))
  ipcMain.handle('assistant:clearKey', () => assistant.clearKey())
  ipcMain.handle('assistant:chatgptLogin', () => assistant.chatGptLogin())
  ipcMain.handle('assistant:chatgptCancel', () => assistant.cancelChatGptLogin())
  ipcMain.handle('assistant:chatgptLogout', () => assistant.chatGptLogout())
  ipcMain.handle('assistant:models', (_e, mode: AssistantAuth) => assistant.listModels(mode))
  ipcMain.handle('assistant:respond', (e, requestId: string, mode: AssistantAuth, model: string, instructions: string, input: ResponseItem[], tools: ToolDef[], web: boolean) =>
    assistant.respond(e.sender, requestId, mode, model, instructions, input, tools, web)
  )
  ipcMain.handle('fitshot:open', (_e, pilot: FitShotData) => openFitShot(pilot))
  ipcMain.handle('fitshot:get', () => fitShot)
  // The window fits itself around the card, so the picture has no empty margins or scrollbars.
  ipcMain.handle('fitshot:resize', (e, width: number, height: number) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    const area = screen.getDisplayMatching(win.getBounds()).workAreaSize
    win.setContentSize(Math.min(Math.ceil(width), area.width - 40), Math.min(Math.ceil(height), area.height - 40))
  })
  // A picture of the card (the rectangle the renderer passes), to the clipboard or a PNG file.
  ipcMain.handle('fitshot:capture', async (e, rect: { x: number; y: number; width: number; height: number }, to: 'clipboard' | 'file', name: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    const r = { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.ceil(rect.width), height: Math.ceil(rect.height) }
    const img = await e.sender.capturePage(r)
    if (to === 'clipboard') {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })])
      return true
    }
    const safe = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'fit'
    const res = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('pictures'), `${safe}.png`), filters: [{ name: 'PNG', extensions: ['png'] }] })
    if (res.canceled || !res.filePath) return false
    writeFileSync(res.filePath, img.toPNG())
    return true
  })
  ipcMain.handle('file:saveCsv', async (e, name: string, text: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    const safe = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'export'
    const res = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('documents'), `${safe}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (res.canceled || !res.filePath) return false
    // A BOM so Excel reads the Cyrillic right.
    writeFileSync(res.filePath, '\ufeff' + text)
    return true
  })
  ipcMain.handle('combat:isOpen', () => !!combatWindow && !combatWindow.isDestroyed())
  ipcMain.handle('combat:getAttacker', () => combatAttacker)
  ipcMain.handle('combat:simulate', (_e, a: CombatPilot, b: CombatPilot, scenario: CombatScenario) => combat.simulate(a, b, scenario))
  ipcMain.handle('combat:advise', (_e, a: CombatPilot, b: CombatPilot, scenario: CombatScenario) => combat.advise(a, b, scenario))
  ipcMain.handle('combat:explore', (_e, a: CombatPilot, b: CombatPilot, scenario: CombatScenario) => combat.explore(a, b, scenario))
  ipcMain.handle('combat:defaults', (_e, a: CombatPilot, b: CombatPilot) => combat.defaults(a, b))
  ipcMain.handle('fit:catalog', () => sde.fittingCatalog())
  ipcMain.handle('fit:boosters', () => sde.boosterCatalog())
  ipcMain.handle('fit:fittableFor', (_e, shipTypeId: number) => sde.fittableFor(shipTypeId))
  ipcMain.handle('fit:explain', (_e, spec: FitSpec, skills: SkillSource, target: string, attr: number) => dogma.explainAttr(spec, skills, target, attr))
  ipcMain.handle('fit:charges', (_e, id: number) => sde.chargesFor(id))
  ipcMain.handle('fit:list', () => dogma.listFits())
  ipcMain.handle('fit:save', (_e, fit: FitSpec & { id?: string }) => dogma.saveFit(fit))
  ipcMain.handle('fit:delete', (_e, id: string) => dogma.deleteFit(id))
}

// On Windows the callback link launches a second instance; forward its URL to the first one.
const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) {
  app.quit()
} else {
  // Register Canopus as the handler for eveauthcanopus:// links (the EVE SSO callback).
  // In development electron.exe needs the app path as an extra argument. The portable build
  // registers its unpacked exe, not the launcher: the callback only matters while Canopus runs,
  // and starting the running copy directly skips re-extracting the whole app.
  if (process.defaultApp && process.argv[1]) {
    app.setAsDefaultProtocolClient(auth.PROTOCOL, process.execPath, [resolve(process.argv[1])])
  } else {
    app.setAsDefaultProtocolClient(auth.PROTOCOL, process.execPath)
  }

  app.on('second-instance', (_e, argv) => {
    const url = argv.find((a) => a.toLowerCase().startsWith(`${auth.PROTOCOL}://`))
    if (url) auth.handleCallbackUrl(url)
    showMain()
  })

  // On macOS the callback link comes to the running app as an open-url event instead.
  app.on('open-url', (e, url) => {
    e.preventDefault()
    if (auth.handleCallbackUrl(url) && app.isReady()) showMain()
  })
}

registerIconScheme()

app.whenReady().then(() => {
  if (!primaryInstance) return
  handleIconScheme()
  auth.initAuth()
  registerIpc()
  createWindow()
  void sde.initSde()
  intel.initIntel(sendToMain)
  intel.applyOverlay(loadRenderer, PRELOAD)
  widgets.applyWidgets(loadRenderer, PRELOAD)
  previews.applyPreviews(loadRenderer, PRELOAD)
  intel.registerShortcuts(loadRenderer, PRELOAD, () => sendToMain('intel:settingsChanged', null))
  createTray()
  notifier.initNotifier(showMain)
  combatlog.initCombatLog(sendToMain)
  // The smoke run of `npm run check` (tools/check): only with CANOPUS_SMOKE set, on a test profile.
  if (process.env.CANOPUS_SMOKE) {
    void runSmoke(process.env.CANOPUS_SMOKE, {
      main: () => mainWindow,
      combat: (attacker) => {
        combatAttacker = attacker
        openCombatWindow()
        return combatWindow
      }
    })
  }
  updater.initUpdater((status) => sendToMain('update:status', status))
  stream.initStream((s) => sendToMain('stream:status', s))
  startRadar()
  // macOS: clicking the Dock icon brings back a window hidden to the tray (menu bar).
  app.on('activate', showMain)
})

app.on('before-quit', () => (quitting = true))
app.on('will-quit', () => updater.applyOnQuit())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
