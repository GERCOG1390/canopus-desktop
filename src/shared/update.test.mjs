import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions, sha256Of } from './update.ts'

test('sha256Of: the hex of a GitHub digest, or nothing to check against', () => {
  const hex = '2ad4a36510c3007d0d8a32865f6efd14e5522392e6e107eb61e8681e4fdacc38'
  assert.equal(sha256Of(`sha256:${hex}`), hex)
  assert.equal(sha256Of(`sha256:${hex.toUpperCase()}`), hex)
  // No digest, another algorithm or a cut-off value: no installing by itself.
  assert.equal(sha256Of(undefined), null)
  assert.equal(sha256Of(null), null)
  assert.equal(sha256Of(''), null)
  assert.equal(sha256Of(`sha512:${hex}`), null)
  assert.equal(sha256Of('sha256:abc'), null)
})

test('compareVersions', () => {
  assert.equal(compareVersions('1.6.2', '1.6.10'), -1)
  assert.equal(compareVersions('v1.6.2', '1.6.2'), 0)
  assert.equal(compareVersions('1.7', '1.6.9'), 1)
})
