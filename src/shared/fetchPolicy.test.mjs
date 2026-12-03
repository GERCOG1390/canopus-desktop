import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BoundedCache, mapLimit, withRetry } from './fetchPolicy.ts'

test('mapLimit: never more than the limit at once, results in order', async () => {
  let running = 0
  let peak = 0
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3, async (n) => {
    running++
    peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, 5 + ((n * 7) % 5)))
    running--
    return n * 10
  })
  assert.equal(peak, 3)
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
  assert.deepEqual(await mapLimit([], 4, async () => 1), [])
})

test('mapLimit: one failure fails the whole list', async () => {
  await assert.rejects(mapLimit([1, 2, 3], 2, async (n) => {
    if (n === 2) throw new Error('page 2')
    return n
  }), /page 2/)
})

test('withRetry: a stumble is asked again, with growing pauses', async () => {
  const pauses = []
  let calls = 0
  const out = await withRetry(
    async () => {
      calls++
      if (calls < 3) throw Object.assign(new Error('502'), { status: 502 })
      return 'ok'
    },
    (e) => e.status === 502,
    { tries: 3, baseMs: 100, wait: async (ms) => void pauses.push(ms) }
  )
  assert.equal(out, 'ok')
  assert.equal(calls, 3)
  assert.deepEqual(pauses, [100, 200])
})

test('withRetry: a real error (404, bad token) is not asked again; tries run out', async () => {
  let calls = 0
  await assert.rejects(withRetry(async () => { calls++; throw Object.assign(new Error('404'), { status: 404 }) }, (e) => e.status === 502, { wait: async () => {} }), /404/)
  assert.equal(calls, 1)
  calls = 0
  await assert.rejects(withRetry(async () => { calls++; throw Object.assign(new Error('503'), { status: 503 }) }, () => true, { tries: 3, wait: async () => {} }), /503/)
  assert.equal(calls, 3)
})

test('BoundedCache: expired entries miss and go; past the limit the oldest go', () => {
  const c = new BoundedCache(3)
  c.set('a', 1, 1000, 0)
  c.set('b', 2, 10, 0)
  c.set('c', 3, 1000, 0)
  assert.equal(c.get('b', 5), 2)
  assert.equal(c.get('b', 20), undefined)
  assert.equal(c.size, 2)
  c.set('d', 4, 1000, 20)
  c.set('e', 5, 1000, 20)
  assert.equal(c.size, 3)
  assert.equal(c.get('a', 21), undefined) // the oldest
  assert.equal(c.get('e', 21), 5)
  c.dropPrefix('d')
  assert.equal(c.get('d', 21), undefined)
})
