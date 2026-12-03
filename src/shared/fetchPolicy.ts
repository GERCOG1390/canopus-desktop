// How the main process talks to ESI and the other sites: a few requests at a time, a retry when the server stumbles
// (ESI answers 502/503/504 now and then, and one bad page used to fail a whole paged list), and a cache that can't
// grow without end in an app that runs for hours in the tray.

/** Runs `fn` over the items with at most `limit` running at once; results keep the items' order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  return out
}

/** HTTP statuses worth asking again: the server or a proxy in front of it stumbled. */
export const RETRY_STATUS = new Set([502, 503, 504])

/**
 * Calls `fn` again after a pause when `retryable(err)` says so, up to `tries` times in all. The pause grows with each
 * try (`baseMs`, then twice that…); `wait` is there for the tests.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  retryable: (err: unknown) => boolean,
  { tries = 3, baseMs = 500, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { tries?: number; baseMs?: number; wait?: (ms: number) => Promise<void> } = {}
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (attempt >= tries || !retryable(err)) throw err
      await wait(baseMs * 2 ** (attempt - 1))
    }
  }
}

/** A cache with a size limit: expired entries go first, then the oldest. */
export class BoundedCache<V> {
  private readonly map = new Map<string, { expires: number; data: V }>()
  private readonly max: number
  constructor(max = 2000) {
    this.max = max
  }

  get(key: string, now = Date.now()): V | undefined {
    const hit = this.map.get(key)
    if (!hit) return undefined
    if (hit.expires <= now) {
      this.map.delete(key)
      return undefined
    }
    return hit.data
  }

  set(key: string, data: V, ttl: number, now = Date.now()): void {
    this.map.delete(key)
    this.map.set(key, { expires: now + ttl, data })
    if (this.map.size <= this.max) return
    for (const [k, v] of this.map) if (v.expires <= now) this.map.delete(k)
    // Still too many: the oldest written go (a Map keeps insertion order).
    for (const k of this.map.keys()) {
      if (this.map.size <= this.max) break
      this.map.delete(k)
    }
  }

  /** Drops every entry whose key starts with `prefix`. */
  dropPrefix(prefix: string): void {
    for (const k of [...this.map.keys()]) if (k.startsWith(prefix)) this.map.delete(k)
  }

  get size(): number {
    return this.map.size
  }
}
