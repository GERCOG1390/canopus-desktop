// Which background work a settings change has to restart. Only what the patch really changes counts: a patch
// without the field leaves it as it was (comparing a missing field with the saved one would always "differ").

import type { Settings } from './types'

/** Game log readers (Local, combat log) follow the character and the log folder. */
export function restartsLogs(patch: Partial<Settings>, prev: Settings): boolean {
  if (patch.activeCharacterId !== undefined && patch.activeCharacterId !== prev.activeCharacterId) return true
  return patch.intel !== undefined && patch.intel.logDir !== prev.intel.logDir
}

/** Intel channel readers follow the log folder and the chosen channels. */
export function restartsChannels(patch: Partial<Settings>, prev: Settings): boolean {
  if (!patch.intel) return false
  return patch.intel.logDir !== prev.intel.logDir || patch.intel.channels.join('\n') !== prev.intel.channels.join('\n')
}
