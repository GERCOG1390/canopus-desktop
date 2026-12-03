import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restartsChannels, restartsLogs } from './settingsChange.ts'

const prev = { activeCharacterId: 1, intel: { logDir: '', channels: ['Delve Intel'] } }

test('restartsLogs: a theme, language or notice change leaves the log readers alone', () => {
  // The bug: undefined (no intel in the patch) !== '' (the default folder) restarted them on every save.
  assert.equal(restartsLogs({ theme: 'amarr' }, prev), false)
  assert.equal(restartsLogs({ lang: 'en' }, prev), false)
  assert.equal(restartsLogs({ combatNoticeHidden: true }, prev), false)
  assert.equal(restartsLogs({ intel: { ...prev.intel, sound: false } }, prev), false)
})

test('restartsLogs: another character or another log folder restarts them', () => {
  assert.equal(restartsLogs({ activeCharacterId: 2 }, prev), true)
  assert.equal(restartsLogs({ activeCharacterId: 1 }, prev), false)
  assert.equal(restartsLogs({ intel: { ...prev.intel, logDir: 'D:/EVE/logs' } }, prev), true)
})

test('restartsChannels: only the folder or the channel list', () => {
  assert.equal(restartsChannels({ theme: 'amarr' }, prev), false)
  assert.equal(restartsChannels({ intel: { ...prev.intel } }, prev), false)
  assert.equal(restartsChannels({ intel: { ...prev.intel, channels: ['Delve Intel', 'Querious Intel'] } }, prev), true)
  assert.equal(restartsChannels({ intel: { ...prev.intel, logDir: 'X' } }, prev), true)
})
