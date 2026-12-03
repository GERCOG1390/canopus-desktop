import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepRefreshed } from './tokenRefresh.ts'

test('keepRefreshed: logged out while the refresh was on its way, the answer is dropped', () => {
  assert.equal(keepRefreshed(undefined, 'r1'), false)
})

test('keepRefreshed: logged in again meanwhile, the newer login wins', () => {
  assert.equal(keepRefreshed({ refreshToken: 'r2' }, 'r1'), false)
})

test('keepRefreshed: still the same login, the refresh is saved', () => {
  assert.equal(keepRefreshed({ refreshToken: 'r1' }, 'r1'), true)
})
