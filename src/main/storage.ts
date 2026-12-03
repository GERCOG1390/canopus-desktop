import { langFor } from '../shared/characterRules'
import { DEFAULT_RADAR } from '../shared/radar'
import { app, safeStorage } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { writeFileAtomic } from './atomicWrite'
import { join } from 'node:path'
import { DEFAULT_INTEL } from '../shared/intel'
import { DEFAULT_NOTIFY } from '../shared/notify'
import { DEFAULT_STREAM } from '../shared/stream'
import { DEFAULT_FREELANCE } from '../shared/freelance'
import { DEFAULT_WIDGETS } from '../shared/widgets'
import { DEFAULT_PREVIEWS } from '../shared/previews'
import type { Settings } from '../shared/types'

const settingsPath = (): string => join(app.getPath('userData'), 'settings.json')
const tokensPath = (): string => join(app.getPath('userData'), 'tokens.bin')

/**
 * Client ID of the Canopus application registered on developers.eveonline.com
 * (callback eveauthcanopus://callback). Public by design: EVE SSO with PKCE needs no secret.
 */
export const DEFAULT_CLIENT_ID = 'a3159d301b8d450a86f4a95f26e55fd9'

const DEFAULT_SETTINGS: Settings = { clientId: DEFAULT_CLIENT_ID, activeCharacterId: null, alwaysOnTop: false, lang: 'ru', intel: DEFAULT_INTEL, notify: DEFAULT_NOTIFY, autoUpdate: true, theme: 'canopus', density: 'comfortable', stream: DEFAULT_STREAM, freelance: DEFAULT_FREELANCE, widgets: DEFAULT_WIDGETS, previews: DEFAULT_PREVIEWS, assistant: { model: '', auth: 'chatgpt', web: true }, radar: DEFAULT_RADAR }

export function loadSettings(): Settings {
  try {
    if (existsSync(settingsPath())) {
      const saved = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<Settings>
      const intel = {
        ...DEFAULT_INTEL,
        ...saved.intel,
        discord: { ...DEFAULT_INTEL.discord, ...saved.intel?.discord },
        overlay: { ...DEFAULT_INTEL.overlay, ...saved.intel?.overlay }
      }
      return { ...DEFAULT_SETTINGS, ...saved, clientId: DEFAULT_CLIENT_ID, intel, notify: { ...DEFAULT_NOTIFY, ...saved.notify }, stream: { ...DEFAULT_STREAM, ...saved.stream }, freelance: { ...DEFAULT_FREELANCE, ...saved.freelance }, widgets: { ...DEFAULT_WIDGETS, ...saved.widgets, views: { ...saved.widgets?.views } }, previews: { ...DEFAULT_PREVIEWS, ...saved.previews }, assistant: { model: '', auth: 'chatgpt', web: true, ...saved.assistant }, radar: { ...DEFAULT_RADAR, ...saved.radar } }
    }
  } catch (err) {
    console.error('Failed to read settings, using defaults', err)
  }
  // First start: the system's language, once Electron knows it.
  return { ...DEFAULT_SETTINGS, lang: app.isReady() ? langFor(app.getPreferredSystemLanguages()[0]) : DEFAULT_SETTINGS.lang }
}

export function saveSettings(settings: Settings): void {
  writeFileAtomic(settingsPath(), JSON.stringify(settings, null, 2))
}

export interface StoredToken {
  characterId: number
  characterName: string
  scopes: string[]
  accessToken: string
  refreshToken: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** Tokens are encrypted with the OS keychain (DPAPI on Windows) when available. */
export function loadTokens(): StoredToken[] {
  try {
    if (!existsSync(tokensPath())) return []
    const raw = readFileSync(tokensPath())
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8')
    return JSON.parse(json)
  } catch (err) {
    console.error('Failed to read tokens', err)
    return []
  }
}

export function saveTokens(tokens: StoredToken[]): void {
  const json = JSON.stringify(tokens)
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json, 'utf8')
  // Readable by the owner only: without the system's encryption (some Linux setups) this is the tokens in clear.
  writeFileAtomic(tokensPath(), data, 0o600)
}
