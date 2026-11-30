import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseKillRef } from './killLink.ts'

test('zKillboard links, with or without the trailing slash or www', () => {
  assert.deepEqual(parseKillRef('https://zkillboard.com/kill/131234567/'), { id: 131234567 })
  assert.deepEqual(parseKillRef('zkillboard.com/kill/131234567'), { id: 131234567 })
  assert.deepEqual(parseKillRef('  https://www.zkillboard.com/kill/42/  '), { id: 42 })
})

test('ESI links carry the hash, which needs no zKillboard', () => {
  assert.deepEqual(parseKillRef('https://esi.evetech.net/latest/killmails/131234567/0a1b2c3d4e5f60718293a4b5c6d7e8f901234567/'), {
    id: 131234567,
    hash: '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567'
  })
})

test('a bare kill ID', () => {
  assert.deepEqual(parseKillRef('131234567'), { id: 131234567 })
})

test('anything else is not a kill', () => {
  assert.equal(parseKillRef('https://zkillboard.com/character/123/'), null)
  assert.equal(parseKillRef('Hurricane'), null)
  assert.equal(parseKillRef(''), null)
})
