// Files the pilot would lose work with (settings, saved fits, login tokens) are written whole or not at all: the
// data goes to a temporary file next to the target, then a rename swaps it in. A crash or a full disk midway leaves
// the old file as it was instead of a half-written one. Main process only (Node's fs).

import { renameSync, rmSync, writeFileSync } from 'node:fs'

/** Windows refuses a rename while something (an antivirus, a backup tool) holds the target open for a moment. */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])

const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function writeFileAtomic(path: string, data: string | Uint8Array, mode?: number): void {
  const tmp = `${path}.${process.pid}.tmp`
  const options = mode === undefined ? undefined : { mode }
  try {
    writeFileSync(tmp, data, options)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, path)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (process.platform === 'win32' && BUSY.has(code)) {
        if (attempt < 4) {
          pause(50 * (attempt + 1))
          continue
        }
        // Still held: write in place, as before, rather than lose the save.
        rmSync(tmp, { force: true })
        writeFileSync(path, data, options)
        return
      }
      rmSync(tmp, { force: true })
      throw err
    }
  }
}
