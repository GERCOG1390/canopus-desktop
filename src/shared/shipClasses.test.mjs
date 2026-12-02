import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byShipClass } from './shipClasses.ts'

const names = { 25: 'Frigate', 26: 'Cruiser', 27: 'Battleship', 358: 'Heavy Assault Cruiser', 420: 'Destroyer', 831: 'Interceptor', 9999: 'New class' }

test('byShipClass: classes from small to big, hulls kept in their order', () => {
  const hulls = [
    { group: 27, mass: 100_000_000, item: 'Raven' },
    { group: 26, mass: 11_000_000, item: 'Caracal' },
    { group: 25, mass: 1_200_000, item: 'Condor' },
    { group: 358, mass: 12_000_000, item: 'Cerberus' },
    { group: 420, mass: 1_600_000, item: 'Catalyst' },
    { group: 25, mass: 1_100_000, item: 'Merlin' },
    { group: 26, mass: 12_500_000, item: 'Moa' },
    { group: 831, mass: 1_000_000, item: 'Crow' },
    { group: 9999, mass: 50_000, item: 'Mystery' }
  ]
  const out = byShipClass(hulls, (g) => names[g])
  assert.deepEqual(
    out.map((c) => [names[c.group], c.items]),
    [
      ['Frigate', ['Condor', 'Merlin']],
      ['Interceptor', ['Crow']], // lighter than frigates, still after them
      ['Destroyer', ['Catalyst']],
      ['Cruiser', ['Caracal', 'Moa']],
      ['Heavy Assault Cruiser', ['Cerberus']],
      ['Battleship', ['Raven']],
      ['New class', ['Mystery']] // not on the list: after the known ones
    ]
  )
})

test('byShipClass: classes off the list, equal weights go by class name; empty in, empty out', () => {
  assert.deepEqual(byShipClass([], () => ''), [])
  const out = byShipClass(
    [
      { group: 2, mass: 5, item: 'b' },
      { group: 1, mass: 5, item: 'a' }
    ],
    (g) => (g === 1 ? 'Alpha' : 'Beta')
  )
  assert.deepEqual(out.map((c) => c.group), [1, 2])
})
