import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beatPrice, priceTick } from './marketTick.ts'

// Since 2023 an order price keeps at most four significant digits (the game rounds or refuses the rest).
test('the tick is the fourth significant digit, never under 0.01 ISK', () => {
  assert.equal(priceTick(446_900), 100)
  assert.equal(priceTick(1_234), 1)
  assert.equal(priceTick(999.9), 0.1)
  assert.equal(priceTick(12.34), 0.01)
  assert.equal(priceTick(1.5), 0.01)
})

test('a sell order beats the lowest sell by one tick, a buy order the highest buy', () => {
  // The order EVE Empire flagged: best sell 446,900 → 446,800.
  assert.equal(beatPrice(446_900, false), 446_800)
  assert.equal(beatPrice(1_234, true), 1_235)
  assert.equal(beatPrice(5_000_000, false), 4_999_000)
})

test('at a power of ten the tick below is ten times finer', () => {
  assert.equal(beatPrice(1_000, false), 999.9)
  assert.equal(beatPrice(999.9, true), 1_000)
  assert.equal(beatPrice(100_000, false), 99_990)
})

test('an old price with more digits than allowed: the next valid price past it', () => {
  assert.equal(beatPrice(449_999.99, false), 449_900)
  assert.equal(beatPrice(449_901.5, true), 450_000)
})

test('small prices stop at 0.01 ISK', () => {
  assert.equal(beatPrice(5, false), 4.99)
  assert.equal(beatPrice(0.01, false), null)
})
