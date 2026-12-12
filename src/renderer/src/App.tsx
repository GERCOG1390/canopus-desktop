import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { AppProvider, useApp, type PageId } from './AppContext'
import { CharacterProvider } from './CharacterContext'
import { CommandPalette, type NavPage } from './components/CommandPalette'
import { BrandMark, Glyph, type GlyphName } from './components/Glyph'
import { GameIcon } from './components/GameIcon'
import { InfoProvider } from './components/InfoContext'
import { InfoPanel } from './components/InfoPanel'
import { ReloginGate } from './components/ReloginGate'
import { LoginWaiting } from './components/LoginWaiting'
import { ErrorBoundary } from './components/ErrorBoundary'
import { AssistantPanel } from './components/AssistantPanel'
import { imageUrl } from './lib/esi'
import { fmtNum } from './lib/format'
import { FittingProvider } from './lib/fitting'
import { useUpdate } from './lib/update'
import { Loading } from './components/ui'
import CharacterPage from './pages/character'
import { translate } from './i18n'
import { SupportDialog } from './components/Support'
import { IntelProvider, useIntel } from './IntelContext'

// Pages other than the character (the first screen) load when first opened, and in the background a
// moment after start, so the window appears sooner and a click later doesn't wait.
const LOADERS = {
  FittingPage: () => import('./pages/FittingPage'),
  IntelPage: () => import('./pages/IntelPage'),
  IndustryPage: () => import('./pages/IndustryPage'),
  MapPage: () => import('./pages/MapPage'),
  MarketPage: () => import('./pages/MarketPage'),
  PvpPage: () => import('./pages/PvpPage'),
  ActivitiesPage: () => import('./pages/ActivitiesPage'),
  MailPage: () => import('./pages/MailPage'),
  FleetPage: () => import('./pages/FleetPage'),
  SettingsPage: () => import('./pages/SettingsPage'),
  StreamPage: () => import('./pages/StreamPage'),
}
const FittingPage = lazy(LOADERS.FittingPage)
const IntelPage = lazy(LOADERS.IntelPage)
const IndustryPage = lazy(LOADERS.IndustryPage)
const MapPage = lazy(LOADERS.MapPage)
const MarketPage = lazy(LOADERS.MarketPage)
const PvpPage = lazy(LOADERS.PvpPage)
const ActivitiesPage = lazy(LOADERS.ActivitiesPage)
const MailPage = lazy(LOADERS.MailPage)
const FleetPage = lazy(LOADERS.FleetPage)
const SettingsPage = lazy(LOADERS.SettingsPage)
const StreamPage = lazy(LOADERS.StreamPage)
const preloadPages = (): void => {
  const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 1500))
  setTimeout(() => idle(() => Object.values(LOADERS).forEach((load) => void load())), 1500)
}

const PAGES: (NavPage & { render: () => ReactNode })[] = [
  { id: 'character', label: 'Персонаж', group: 'Пилот', icon: 'character', game: 'charactersheet', hint: 'Навыки и план, импланты и клоны, корабль и фиты, ассеты, чертежи, кошелёк, контракты, контакты, репутация, календарь', render: () => <CharacterPage /> },
  { id: 'mail', label: 'Почта', group: 'Пилот', icon: 'mail', game: 'evemail', hint: 'Письма персонажей, новое письмо', render: () => <MailPage /> },
  { id: 'fleet', label: 'Флот', group: 'Пилот', icon: 'fleet', game: 'fleet', hint: 'Состав флота, доктрины', render: () => <FleetPage /> },
  { id: 'intel', label: 'Разведка', group: 'Бой', icon: 'intel', game: 'shipscan', hint: 'Local, D-scan, состав флота противника, каналы разведки, радар убийств', render: () => <IntelPage /> },
  { id: 'fitting', label: 'Фитинг', group: 'Бой', icon: 'fitting', game: 'fitting', hint: 'Фиты и характеристики как в Pyfa, инструменты, сохранение в игру, EFT, мультипокупка', render: () => <FittingPage /> },
  { id: 'pvp', label: 'PvP', group: 'Бой', icon: 'pvp', game: 'killreport', hint: 'Киллборд пилота, разбор боя и логов, войны', render: () => <PvpPage /> },
  { id: 'market', label: 'Рынок', group: 'Экономика', icon: 'market', game: 'market', hint: 'Цены, мои ордера, оценка лута, оповещения, арбитраж, LP-магазин, контракты, инжекторы', render: () => <MarketPage /> },
  { id: 'industry', label: 'Индустрия', group: 'Экономика', icon: 'industry', game: 'industry', hint: 'Калькулятор производства, цепочки, инвенция, работы, планетарка, структуры, луны', render: () => <IndustryPage /> },
  { id: 'map', label: 'Карта', group: 'Космос', icon: 'map', game: 'map', hint: 'Галактика в 3D, маршрут, перевозка, прыжки капиталов, Thera и Turnur, вормхолы', render: () => <MapPage /> },
  { id: 'activities', label: 'PvE', group: 'Космос', icon: 'activities', game: 'theagency', hint: 'Агенты, миссии, сигнатуры, крабинг, добыча, абиссы, мутаплазмиды, кампании, фриланс', render: () => <ActivitiesPage /> },
  { id: 'stream', label: 'Стрим', group: '', icon: 'stream', game: 'loudspeaker_icon', render: () => <StreamPage /> },
  { id: 'settings', label: 'Настройки', group: '', icon: 'settings', game: 'settings', render: () => <SettingsPage /> }
]
const GROUPS = ['Пилот', 'Бой', 'Экономика', 'Космос']

function SdeBanner() {
  const { sde } = useApp()
  if (sde.state === 'ready' || sde.state === 'idle') return null
  const label =
    sde.state === 'downloading'
      ? `Скачиваю базу данных EVE (SDE)… ${Math.round((sde.progress ?? 0) * 100)}%`
      : sde.state === 'building'
        ? `Обрабатываю SDE: ${sde.message ?? ''}`
        : sde.state === 'checking'
          ? 'Проверяю обновления SDE…'
          : `Ошибка SDE: ${sde.message}`
  return (
    <div className={`sde-banner ${sde.state === 'error' ? 'error' : ''}`}>
      {label}
      {(sde.state === 'downloading' || sde.state === 'building') && (
        <div className="progress">
          <div style={{ width: `${(sde.progress ?? 0) * 100}%` }} />
        </div>
      )}
    </div>
  )
}

/** A newer version: downloading, ready to install, or (for builds that can't update themselves) a link. */
function UpdateBanner() {
  const u = useUpdate()
  const { navigate } = useApp()
  if (!u || !u.version || (u.state !== 'available' && u.state !== 'downloading' && u.state !== 'ready')) return null
  return (
    <div className="sde-banner update-banner">
      <div className="row">
        <span className="grow">
          {u.state === 'ready'
            ? `Canopus ${u.version} загружен — установится при перезапуске.`
            : u.state === 'downloading'
              ? `Загружаю Canopus ${u.version}… ${Math.round((u.progress ?? 0) * 100)}%`
              : `Вышла новая версия Canopus ${u.version}.`}
        </span>
        {u.state === 'ready' && <button onClick={() => void window.api.update.installAndRestart()}>Перезапустить и обновить</button>}
        {u.state === 'available' && u.kind !== 'manual' && <button onClick={() => void window.api.update.download()}>Скачать</button>}
        {u.state === 'available' && u.kind === 'manual' && u.page && <button onClick={() => void window.api.openExternal(u.page!)}>Открыть страницу загрузки</button>}
        <button className="ghost" onClick={() => navigate('settings')}>
          Что нового
        </button>
      </div>
      {u.state === 'downloading' && (
        <div className="progress">
          <div style={{ width: `${(u.progress ?? 0) * 100}%` }} />
        </div>
      )}
    </div>
  )
}

/** Tranquility status from ESI: player count, or offline. */
function ServerStatus() {
  const [players, setPlayers] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    const load = () =>
      window.api
        .request<{ players: number }>('https://esi.evetech.net/latest/status/?datasource=tranquility', { fresh: true })
        .then((r) => setPlayers(r.players))
        .catch(() => setPlayers(null))
    void load()
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [])
  if (players === undefined) return null
  return (
    <div className="status-chip" title="Сервер Tranquility">
      <span className={players === null ? 'led off' : 'led'} />
      {players === null ? 'Tranquility · нет связи' : `Tranquility · ${fmtNum(players)}`}
    </div>
  )
}

/** EVE time is UTC. */
function EveClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(t)
  }, [])
  return (
    <span className="eve-clock" title={translate('Время EVE (UTC)')} translate="no">
      EVE {now.toISOString().slice(11, 16)}
    </span>
  )
}

/**
 * In-app alert when a dangerous pilot shows up in Local (the Windows notification may be off or
 * missed while the game has focus). Threats arrive a few at a time, so each pilot is shown once.
 */
function DangerToast() {
  const { scan } = useIntel()
  const { navigate } = useApp()
  const seen = useRef(new Set<number>())
  const [shown, setShown] = useState<string[]>([])
  useEffect(() => {
    if (!scan) return
    const fresh = scan.pilots.filter((p) => scan.arrived.has(p.id) && (p.threat === 'hostile' || p.threat === 'high') && !seen.current.has(p.id))
    if (!fresh.length) return
    for (const p of fresh) seen.current.add(p.id)
    setShown(fresh.map((p) => p.name))
    const t = setTimeout(() => setShown([]), 12_000)
    return () => clearTimeout(t)
  }, [scan])
  if (!shown.length) return null
  return (
    <div className="danger-toast" role="alert">
      <Glyph name="alert" size={20} className="danger-toast-icon" />
      <div className="grow">
        <b>{shown.length > 1 ? `Опасные пилоты в локале: ${shown.length}` : 'Опасный пилот вошёл в локал'}</b>
        <div className="muted" translate="no">
          {shown.slice(0, 3).join(', ')}
          {shown.length > 3 ? '…' : ''}
        </div>
        <div className="row">
          <button
            className="danger-fill"
            onClick={() => {
              navigate('intel')
              setShown([])
            }}
          >
            Показать
          </button>
          <button className="ghost" onClick={() => setShown([])}>
            Скрыть
          </button>
        </div>
      </div>
    </div>
  )
}

function NavButton({ p, badge, danger }: { p: NavPage; badge?: ReactNode; danger?: boolean }) {
  const { page, navigate } = useApp()
  return (
    <button
      className={p.id === page ? 'nav active' : 'nav'}
      data-page={p.id}
      aria-current={p.id === page ? 'page' : undefined}
      title={p.hint ? translate(p.hint) : undefined}
      onClick={() => navigate(p.id)}
    >
      <span className="nav-icon">{p.game ? <GameIcon name={p.game} /> : <Glyph name={p.icon as GlyphName} />}</span>
      {p.label}
      {badge !== undefined && badge !== null && badge !== 0 && <span className={danger ? 'nav-badge danger' : 'nav-badge'}>{badge}</span>}
    </button>
  )
}

/** Remounts the UI when the language changes so every text node is re-rendered. */
function LanguageScope({ children }: { children: ReactNode }) {
  const { settings } = useApp()
  return <Fragment key={settings?.lang ?? 'ru'}>{children}</Fragment>
}

function Shell() {
  const { active, characters, settings, page, navigate } = useApp()
  const { scan } = useIntel()
  const [palette, setPalette] = useState(false)
  const [assistant, setAssistant] = useState(false)
  const [support, setSupport] = useState(false)
  const needsSetup = settings !== null && characters.length === 0
  const current = PAGES.find((p) => p.id === page)!
  const dangerous = scan?.pilots.filter((p) => p.threat === 'hostile' || p.threat === 'high').length ?? 0

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') {
        e.preventDefault()
        setPalette((v) => !v)
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyJ') {
        e.preventDefault()
        setAssistant((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className={assistant ? 'app with-assistant' : 'app'}>
      <nav className="sidebar" aria-label="Разделы">
        <div className="brand">
          <span className="brand-star">
            <BrandMark size={26} animated />
          </span>
          <span translate="no">CANOPUS</span>
        </div>
        {GROUPS.map((g) => (
          <Fragment key={g}>
            <div className="nav-group">{g}</div>
            {PAGES.filter((p) => p.group === g).map((p) => (
              <NavButton key={p.id} p={p} badge={p.id === 'intel' ? dangerous : undefined} danger />
            ))}
            {g === 'Бой' && (
              <button
                className="nav"
                title={translate('Бой по секундам: ваш фит против любого — из игры, EFT, киллмейла или пилота. Открывается отдельным окном')}
                onClick={() => void window.api.combat.open()}
              >
                <span className="nav-icon">
                  <GameIcon name="provinggrounds" />
                </span>
                Симуляция боя
              </button>
            )}
          </Fragment>
        ))}
        <div className="grow" />
        <button className="nav nav-support" onClick={() => setSupport(true)} title="Добровольное пожертвование ISK автору">
          <span className="nav-icon">
            <Glyph name="heart" />
          </span>
          Поддержать
        </button>
        <NavButton p={PAGES.find((p) => p.id === 'stream')!} />
        <NavButton p={PAGES.find((p) => p.id === 'settings')!} badge={needsSetup ? '●' : undefined} />
        {active ? (
          <button className="sidebar-char" onClick={() => navigate('settings')} title="Персонажи и вход">
            <img src={imageUrl.portrait(active.id, 64)} width={34} height={34} alt="" />
            <span className="sidebar-char-name">
              <span translate="no">{active.name}</span>
              <span className="muted small">{characters.length > 1 ? `персонажей: ${characters.length}` : 'сменить персонажа'}</span>
            </span>
          </button>
        ) : (
          <button className="sidebar-char" onClick={() => navigate('settings')}>
            Войти через EVE SSO
          </button>
        )}
      </nav>
      <div className="main">
        <header className="topbar">
          <div className="crumbs">
            {current.group && (
              <>
                <span>{current.group}</span>
                <Glyph name="chevron" size={14} />
              </>
            )}
            <h1>{current.label}</h1>
          </div>
          <button className="palette-trigger" onClick={() => setPalette(true)}>
            <Glyph name="search" size={16} />
            <span className="grow">Найти предмет, раздел или команду…</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="topbar-right">
            <ServerStatus />
            <EveClock />
            <button className={`assistant-toggle ${assistant ? 'active' : ''}`} title="Помощник (Ctrl+J)" onClick={() => setAssistant((v) => !v)}>
              <Glyph name="assistant" size={16} />
              Помощник
            </button>
          </div>
        </header>
        <main className="content">
          <SdeBanner />
          <UpdateBanner />
          {/* A new boundary per section: switching sections clears a previous error. */}
          <ErrorBoundary key={page}>
            <Suspense fallback={<Loading />}>{current.render()}</Suspense>
          </ErrorBoundary>
        </main>
      </div>
      {assistant && <AssistantPanel onClose={() => setAssistant(false)} />}
      {support && <SupportDialog onClose={() => setSupport(false)} />}
      <InfoPanel />
      <CommandPalette pages={PAGES} open={palette} onClose={() => setPalette(false)} />
      <ReloginGate />
      <LoginWaiting />
      <DangerToast />
    </div>
  )
}

export default function App() {
  useEffect(preloadPages, [])
  return (
    <AppProvider>
      <CharacterProvider>
        <FittingProvider>
          <IntelProvider>
            <InfoProvider>
              <LanguageScope>
                <Shell />
              </LanguageScope>
            </InfoProvider>
          </IntelProvider>
        </FittingProvider>
      </CharacterProvider>
    </AppProvider>
  )
}
