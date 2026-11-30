import assert from 'node:assert/strict'
import { test } from 'node:test'
import { multibuyText } from './multibuy.ts'

const names = { 1: 'Caracal', 2: 'Rapid Light Missile Launcher II', 3: 'Caldari Navy Scourge Light Missile' }
const name = (id) => names[id]

test('one line per item, in the game’s "Name quantity" form, duplicates added up', () => {
  assert.equal(
    multibuyText([[1, 1], [2, 1], [2, 1], [3, 400], [2, 3]], name),
    'Caracal 1\nRapid Light Missile Launcher II 5\nCaldari Navy Scourge Light Missile 400'
  )
})

test('items without a name or quantity are left out', () => {
  assert.equal(multibuyText([[1, 1], [99, 2], [3, 0]], name), 'Caracal 1')
})
