import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clock, eventStop, volleyAt } from './combatReplay.ts'

test('replay clock carries a rounded second into the next minute', () => {
  assert.equal(clock(0), '00:00.0')
  assert.equal(clock(59.98), '01:00.0')
  assert.equal(clock(900), '15:00.0')
})

test('navigation groups simultaneous events, including the very first and last tick', () => {
  const events = [0, 0, 1.4, 1.4, 8, 8].map(t => ({ t }))
  assert.equal(eventStop(events, null, 1), 0)
  assert.equal(eventStop(events, null, -1), undefined)
  assert.equal(eventStop(events, 1.40000000001, -1), 0)
  assert.equal(eventStop(events, 1.39999999999, 1), 8)
  assert.equal(eventStop(events, 8, 1), undefined)
  assert.equal(eventStop([], 2, -1), undefined)
})

test('world positions interpolate each turn, never displaying before launch or after expiry', () => {
  const track = { start: 1, xy: [10, 20, 20, 20, 20, 40] }
  assert.equal(volleyAt(track, 0.9, 0.2), null)
  assert.equal(volleyAt(track, 1, 0.2).x, 10)
  assert.ok(Math.abs(volleyAt(track, 1.1, 0.2).x - 15) < 1e-6)
  assert.ok(Math.abs(volleyAt(track, 1.3, 0.2).y - 30) < 1e-6)
  assert.equal(volleyAt(track, 1.4, 0.2), null)
  assert.equal(volleyAt({ start: 0, xy: [0, 0] }, 0, 0.2), null)
})
