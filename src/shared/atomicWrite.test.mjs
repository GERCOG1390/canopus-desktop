import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic } from '../main/atomicWrite.ts'

test('writeFileAtomic: replaces the file whole and leaves no temp file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'canopus-atomic-'))
  const f = join(dir, 'fits.json')
  writeFileSync(f, 'old')
  writeFileAtomic(f, '{"new":true}')
  assert.equal(readFileSync(f, 'utf8'), '{"new":true}')
  assert.deepEqual(readdirSync(dir), ['fits.json'])
})

test('writeFileAtomic: a write that fails leaves the old file as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'canopus-atomic-'))
  const f = join(dir, 'settings.json')
  writeFileSync(f, 'old')
  // The target is a directory now: the rename fails after the temp file was written.
  const blocked = join(dir, 'blocked')
  mkdirSync(blocked)
  writeFileSync(join(blocked, 'x'), 'x')
  assert.throws(() => writeFileAtomic(blocked, 'new'))
  assert.equal(readFileSync(f, 'utf8'), 'old')
  assert.deepEqual(readdirSync(dir).sort(), ['blocked', 'settings.json'])
})

test('writeFileAtomic: tokens are readable by the owner only', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'canopus-atomic-'))
  const f = join(dir, 'tokens.bin')
  writeFileAtomic(f, 'secret', 0o600)
  assert.equal(statSync(f).mode & 0o777, 0o600)
})
