import type { RequestOptions } from '../shared/types'
import { getAccessToken } from './auth'
import { BoundedCache, mapLimit, RETRY_STATUS, withRetry } from '../shared/fetchPolicy'

export const USER_AGENT = 'Canopus/0.1.0 (EVE Online desktop companion)'

// The renderer may only reach these hosts through the main process.
const ALLOWED_HOSTS = new Set([
  'esi.evetech.net',
  'zkillboard.com',
  'market.fuzzwork.co.uk',
  'www.fuzzwork.co.uk',
  'api.eve-scout.com'
])

const DEFAULT_TTL_MS = 60_000
const cache = new BoundedCache<unknown>(2000)
/** A request that hangs this long is given up (and, for a GET, asked again). */
const TIMEOUT_MS = 30_000
/** Pages of one paged list fetched at once. */
const PAGE_CONCURRENCY = 6
const inflight = new Map<string, Promise<unknown>>()

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

function cacheTtl(res: Response): number {
  const expires = res.headers.get('expires')
  if (expires) {
    // Some servers send several comma-joined Expires values; the last one wins.
    const parsed = Date.parse(expires.split(/,(?=\s*[A-Z][a-z]{2},)/).pop() ?? '')
    if (!Number.isNaN(parsed) && parsed > Date.now()) return Math.min(parsed - Date.now(), 3_600_000)
  }
  return DEFAULT_TTL_MS
}

async function fetchOnce(url: string, options: RequestOptions): Promise<{ data: unknown; pages: number; ttl: number }> {
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.characterId) headers.Authorization = `Bearer ${await getAccessToken(options.characterId)}`
  if (options.compat) headers['X-Compatibility-Date'] = options.compat

  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const text = await res.text()
  if (!res.ok) {
    let message = text.slice(0, 300) || res.statusText
    try {
      message = JSON.parse(text).error ?? message
    } catch {
      // Non-JSON error body; keep the raw text.
    }
    // The wait goes with the message: the error reaches the page as text.
    const retry = res.headers.get('retry-after')
    throw new HttpError(res.status, `${res.status}: ${message}${retry ? ` retry-after=${retry}` : ''}`)
  }
  return {
    data: text ? JSON.parse(text) : null,
    pages: Number(res.headers.get('x-pages') ?? 1),
    ttl: cacheTtl(res)
  }
}

/** A server that stumbled, a dropped connection or a timeout: worth one more try. A real answer (404, 403, 420) is not. */
const stumbled = (err: unknown): boolean =>
  err instanceof HttpError ? RETRY_STATUS.has(err.status) : err instanceof Error && (err.name === 'TimeoutError' || err.name === 'TypeError')

/** A GET is asked again when the server stumbles; anything that changes something in the game is sent once. */
function fetchSafely(url: string, options: RequestOptions): ReturnType<typeof fetchOnce> {
  const method = options.method ?? 'GET'
  return method === 'GET' ? withRetry(() => fetchOnce(url, options), stumbled) : fetchOnce(url, options)
}

async function doRequest(url: string, options: RequestOptions): Promise<unknown> {
  const first = await fetchSafely(url, options)
  if (!options.allPages || first.pages <= 1 || !Array.isArray(first.data)) {
    return { data: first.data, ttl: first.ttl }
  }
  const sep = url.includes('?') ? '&' : '?'
  // A few pages at a time: a long list (assets, orders, contracts) must not hit ESI with dozens of requests at once.
  const rest = await mapLimit(
    Array.from({ length: first.pages - 1 }, (_, i) => i + 2),
    PAGE_CONCURRENCY,
    (page) => fetchSafely(`${url}${sep}page=${page}`, options)
  )
  return { data: first.data.concat(...rest.map((r) => r.data as unknown[])), ttl: first.ttl }
}

export async function request(url: string, options: RequestOptions = {}): Promise<unknown> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(`Host not allowed: ${parsed.hostname}`)
  }
  if (options.characterId && parsed.hostname !== 'esi.evetech.net') {
    throw new Error('Access tokens are only sent to ESI')
  }

  const method = options.method ?? 'GET'
  const cacheable = method === 'GET'
  const key = `${options.characterId ?? 0}|${options.allPages ? 'all' : 'one'}|${url}`

  // A change in the game makes this character's cached answers stale.
  if (!cacheable && options.characterId) {
    cache.dropPrefix(`${options.characterId}|`)
  }
  if (cacheable && !options.fresh) {
    const hit = cache.get(key)
    if (hit !== undefined) return hit
    const pending = inflight.get(key)
    if (pending) return pending
  }

  const promise = doRequest(url, options).then((result) => {
    const { data, ttl } = result as { data: unknown; ttl: number }
    if (cacheable) cache.set(key, data, ttl)
    return data
  })
  if (cacheable) {
    inflight.set(key, promise)
    promise.finally(() => inflight.delete(key)).catch(() => {})
  }
  return promise
}
