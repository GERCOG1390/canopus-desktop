// Sends a fit someone really flew (a killmail, a pilot's latest loss) to the combat simulator as the opponent.

import { useState } from 'react'
import type { FitSpec } from '../../../shared/fit'
import { translate } from '../i18n'
import { Glyph } from './Glyph'

export function FightButton({ load, title, label, className = 'ghost small' }: { load: () => Promise<FitSpec | null>; title: string; label?: string; className?: string }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})
  return (
    <button
      className={className}
      title={state.error ?? title}
      disabled={state.busy}
      onClick={(e) => {
        e.stopPropagation()
        setState({ busy: true })
        load()
          .then((fit) => {
            if (!fit) return setState({ error: translate('У пилота нет недавних потерь на zKillboard') })
            setState({})
            void window.api.combat.open(undefined, { fit, skills: { mode: 'all5' } })
          })
          .catch((err: Error) => setState({ error: err.message }))
      }}
    >
      <Glyph name="swords" size={14} />
      {label ? ` ${translate(label)}` : ''}
      {state.busy ? ' …' : state.error ? ' !' : ''}
    </button>
  )
}
