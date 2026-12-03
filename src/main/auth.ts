// EVE SSO (OAuth 2.0 authorization code + PKCE) for a native desktop client.
// No client secret is needed. Canopus uses its own application registered at
// https://developers.eveonline.com with the callback URL below; its Client ID is built in.
// The login page opens in the user's own browser, where the address and the certificate of
// login.eveonline.com can be checked and Canopus can't see the page (RFC 8252); the browser hands
// the result back through the eveauthcanopus:// scheme registered with the OS (see index.ts).
// When that hand-off doesn't work on a machine, the login can run in a Canopus window instead,
// which catches the redirect itself. No local port is opened.

import { keepRefreshed } from '../shared/tokenRefresh'
import { app, BrowserWindow, shell } from 'electron'
import appIconPath from '../../build/icon.png?asset'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import type { CharacterAuth } from '../shared/types'
import { DEFAULT_CLIENT_ID, loadTokens, saveTokens, type StoredToken } from './storage'

const AUTHORIZE_URL = 'https://login.eveonline.com/v2/oauth/authorize'
const TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token'
export const PROTOCOL = 'eveauthcanopus'
export const CALLBACK_URL = `${PROTOCOL}://callback`
const LOGIN_TIMEOUT_MS = 5 * 60_000

export const SCOPES = [
  'publicData',
  'esi-skills.read_skills.v1',
  'esi-skills.read_skillqueue.v1',
  'esi-wallet.read_character_wallet.v1',
  'esi-location.read_location.v1',
  'esi-location.read_ship_type.v1',
  'esi-location.read_online.v1',
  'esi-assets.read_assets.v1',
  'esi-planets.manage_planets.v1',
  'esi-industry.read_character_jobs.v1',
  'esi-search.search_structures.v1',
  'esi-universe.read_structures.v1',
  'esi-killmails.read_killmails.v1',
  'esi-markets.read_character_orders.v1',
  'esi-ui.write_waypoint.v1',
  'esi-clones.read_clones.v1',
  'esi-clones.read_implants.v1',
  'esi-fittings.read_fittings.v1',
  'esi-characters.read_blueprints.v1',
  'esi-characters.read_loyalty.v1',
  'esi-characters.read_standings.v1',
  'esi-characters.read_fatigue.v1',
  'esi-contracts.read_character_contracts.v1',
  'esi-industry.read_character_mining.v1',
  'esi-wallet.read_character_wallet.v1',
  'esi-characters.read_contacts.v1',
  'esi-corporations.read_contacts.v1',
  'esi-alliances.read_contacts.v1',
  // Military Campaigns: the character's objectives and contributions
  'esi.activity.char:read',
  // Freelance Jobs the character takes part in
  'esi-characters.read_freelance_jobs.v1'
].filter((s, i, all) => all.indexOf(s) === i)

/**
 * Permissions to act in the game, asked for only on request: the EVE application must list them on
 * developers.eveonline.com, otherwise the SSO would refuse the whole login.
 */
/**
 * Corporation permissions, opt-in: structures (fuel, state, services; Station Manager role), the
 * character's game notifications (structure attacks, moon extractions) and the corporation's moon
 * mining (extractions: Station Manager; observer ledgers: Accountant).
 */
export const CORP_SCOPES = ['esi-corporations.read_structures.v1', 'esi-characters.read_notifications.v1', 'esi-industry.read_corporation_mining.v1', 'esi-corporations.read_projects.v1']

export const EXTRA_SCOPES = [
  'esi-ui.open_window.v1',
  'esi-fittings.write_fittings.v1',
  'esi-mail.read_mail.v1',
  'esi-mail.send_mail.v1',
  'esi-mail.organize_mail.v1',
  'esi-characters.write_contacts.v1',
  'esi-fleets.read_fleet.v1',
  'esi-fleets.write_fleet.v1',
  'esi-calendar.read_calendar_events.v1',
  'esi-calendar.respond_calendar_events.v1'
]

let tokens: StoredToken[] = []
const refreshing = new Map<number, Promise<string>>()

export function initAuth(): void {
  tokens = loadTokens()
}

const base64url = (buf: Buffer): string => buf.toString('base64url')

/** Canopus' own EVE application: built in, not user-configurable. */
const clientId = (): string => DEFAULT_CLIENT_ID

interface TokenResponse {
  access_token: string
  expires_in: number
  refresh_token: string
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Host: 'login.eveonline.com' },
    body: new URLSearchParams(params).toString()
  })
  if (!res.ok) throw new Error(`EVE SSO: ${res.status} ${await res.text()}`)
  return (await res.json()) as TokenResponse
}

// The token arrives directly from the SSO over TLS, so we read its claims
// without verifying the JWT signature.
function decodeJwt(token: string): { sub: string; name: string; scp?: string | string[] } {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
}

function storeToken(res: TokenResponse): StoredToken {
  const claims = decodeJwt(res.access_token)
  const characterId = Number(claims.sub.split(':').pop())
  const scopes = claims.scp === undefined ? [] : Array.isArray(claims.scp) ? claims.scp : [claims.scp]
  const token: StoredToken = {
    characterId,
    characterName: claims.name,
    scopes,
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    expiresAt: Date.now() + res.expires_in * 1000
  }
  tokens = tokens.filter((t) => t.characterId !== characterId).concat(token)
  saveTokens(tokens)
  return token
}

let pendingLogin: { state: string; finish: (err: Error | null, code: string) => void } | null = null

function waitForCallback(state: string): Promise<string> {
  pendingLogin?.finish(new Error('Вход отменён: начат новый'), '')
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Время ожидания входа истекло'), ''), LOGIN_TIMEOUT_MS)
    function finish(err: Error | null, code: string): void {
      clearTimeout(timer)
      pendingLogin = null
      if (err) reject(err)
      else resolve(code)
    }
    pendingLogin = { state, finish }
  })
}

/** Called by the main process when Windows opens an eveauthcanopus:// link. Returns true if it was ours. */
export function handleCallbackUrl(raw: string): boolean {
  if (!raw.toLowerCase().startsWith(`${PROTOCOL}://`)) return false
  if (!pendingLogin) return true
  const url = new URL(raw)
  const code = url.searchParams.get('code')
  if (url.searchParams.get('state') !== pendingLogin.state || !code) {
    pendingLogin.finish(new Error(url.searchParams.get('error_description') ?? 'EVE SSO вернул неверный ответ'), '')
  } else {
    pendingLogin.finish(null, code)
  }
  return true
}

/** Where the EVE login page opens: the default browser, or a Canopus window as a fallback. */
export type LoginMode = 'browser' | 'window'

/** Gives up the login in progress (the "Cancel" button while waiting for the browser). */
export function cancelLogin(): void {
  pendingLogin?.finish(new Error('Вход отменён'), '')
}

export async function login(extended = false, corp = false, mode: LoginMode = 'browser'): Promise<CharacterAuth> {
  const id = clientId()
  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  const state = base64url(randomBytes(16))

  const authUrl = new URL(AUTHORIZE_URL)
  authUrl.search = new URLSearchParams({
    response_type: 'code',
    redirect_uri: CALLBACK_URL,
    client_id: id,
    scope: [...SCOPES, ...(extended ? EXTRA_SCOPES : []), ...(corp ? CORP_SCOPES : [])].join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state
  }).toString()

  const codePromise = waitForCallback(state)
  let win: BrowserWindow | null = null
  if (mode === 'window') win = openLoginWindow(authUrl.toString())
  else {
    log(`open in browser ${redact(authUrl.toString())}`)
    await shell.openExternal(authUrl.toString())
  }
  let code: string
  try {
    code = await codePromise
  } catch (err) {
    log(`login failed: ${(err as Error).message}`)
    throw err
  } finally {
    if (win && !win.isDestroyed()) win.close()
  }

  try {
    const token = storeToken(
      await tokenRequest({ grant_type: 'authorization_code', code, client_id: id, code_verifier: verifier })
    )
    log(`logged in: ${token.characterName}`)
    return { id: token.characterId, name: token.characterName, scopes: token.scopes }
  } catch (err) {
    log(`token exchange failed: ${(err as Error).message}`)
    throw err
  }
}

/** Login trace in %APPDATA%\canopus\auth.log (no codes or tokens), for diagnosing SSO problems. */
function log(line: string): void {
  try {
    appendFileSync(join(app.getPath('userData'), 'auth.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    // logging is best effort
  }
}

const redact = (url: string): string =>
  url.replace(/((?:code|state|code_challenge)(?:=|%3D))[^&%]+/gi, '$1…').replace(/(scope(?:=|%3D)).+?(?=&|%26|$)/i, '$1…')

function openLoginWindow(url: string): BrowserWindow {
  const win = new BrowserWindow({
    icon: appIconPath,
    width: 520,
    height: 760,
    title: 'EVE Online — login',
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    // A persistent session keeps "remember me" between logins; it is separate from the app's own.
    webPreferences: { partition: 'persist:eve-sso', contextIsolation: true, sandbox: true }
  })
  const catchCallback = (e: Electron.Event, target: string): void => {
    log(`navigate ${redact(target)}`)
    if (target.toLowerCase().startsWith(`${PROTOCOL}:`)) {
      e.preventDefault()
      handleCallbackUrl(target)
    }
  }
  win.webContents.on('will-navigate', catchCallback)
  win.webContents.on('will-redirect', catchCallback)
  win.webContents.on('did-fail-load', (_e, errorCode, desc, failedUrl) => {
    log(`load failed ${errorCode} ${desc} ${redact(failedUrl)}`)
    if (failedUrl.toLowerCase().startsWith(`${PROTOCOL}:`)) handleCallbackUrl(failedUrl)
  })
  win.webContents.on('console-message', (details) => {
    // The SSO page's own errors, minus its analytics blocked by CCP's content security policy.
    if (details.level === 'error' && !/Content Security Policy/.test(details.message)) log(`page error: ${details.message.slice(0, 300)}`)
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('closed', () => pendingLogin?.finish(new Error('Вход отменён'), ''))
  log(`open ${redact(url)}`)
  void win.loadURL(url)
  return win
}

export function characters(): CharacterAuth[] {
  return tokens.map((t) => ({ id: t.characterId, name: t.characterName, scopes: t.scopes }))
}

export function logout(characterId: number): void {
  tokens = tokens.filter((t) => t.characterId !== characterId)
  refreshing.delete(characterId)
  saveTokens(tokens)
}

export async function getAccessToken(characterId: number): Promise<string> {
  const token = tokens.find((t) => t.characterId === characterId)
  if (!token) throw new Error('Персонаж не авторизован')
  if (token.expiresAt - 60_000 > Date.now()) return token.accessToken

  let pending = refreshing.get(characterId)
  if (!pending) {
    const used = token.refreshToken
    pending = tokenRequest({ grant_type: 'refresh_token', refresh_token: used, client_id: clientId() })
      .then((res) => {
        // Logged out (or in again) while the refresh was on its way: saving it would bring the character back.
        if (!keepRefreshed(tokens.find((t) => t.characterId === characterId), used)) throw new Error('Персонаж не авторизован')
        return storeToken(res).accessToken
      })
      .finally(() => refreshing.delete(characterId))
    refreshing.set(characterId, pending)
  }
  return pending
}
