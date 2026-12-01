// Shown when the combat simulator opens: a fight in the game is more than numbers, so the simulator is a guide,
// not a promise. Comes back every time the simulator is opened until the pilot ticks "Don't show again".

import { useState } from 'react'
import { useApp } from '../AppContext'

export function CombatNotice() {
  const { settings, updateSettings } = useApp()
  const [closed, setClosed] = useState(false)
  const [never, setNever] = useState(false)
  if (!settings || settings.combatNoticeHidden || closed) return null
  const ok = () => {
    setClosed(true)
    if (never) void updateSettings({ combatNoticeHidden: true })
  }
  return (
    <div className="palette-backdrop relogin-backdrop">
      <div className="palette relogin combat-notice" role="dialog" aria-modal="true" aria-labelledby="combat-notice-title">
        <h2 id="combat-notice-title">Симулятор оценивает бой, а не предсказывает его</h2>
        <p>
          Любой бой в EVE Online — это уникальное сочетание действий пилотов, удачи и случая: промахов и попаданий, срабатывания модулей вроде ECM и многого другого. Команда Canopus
          старается, чтобы симулятор как можно точнее показывал то, что произойдёт с вами в космосе, но стопроцентной точности он не гарантирует. Считайте его подсказкой — решение
          всегда за вами.
        </p>
        <div className="row combat-notice-actions">
          <label className="check">
            <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
            Больше не показывать
          </label>
          <button autoFocus onClick={ok}>
            ОК
          </button>
        </div>
      </div>
    </div>
  )
}
