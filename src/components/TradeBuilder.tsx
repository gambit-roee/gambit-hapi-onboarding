import { useState } from 'react'
import {
  clearTrade,
  removeAssetFromTrade,
  startTrade,
  validateTradeDraft,
} from '../actions/actionLayer'
import { fmtMoney, pickLabel, teamLabel } from '../chat/templates'
import { useAppDispatch, useAppState } from '../state/appReducer'
import type { TradeSide } from '../types/domain'

function SideColumn({ side }: { side: TradeSide }) {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const team = state.teams.find((t) => t.id === side.teamId)
  return (
    <div className="trade-side">
      <h3>{team ? teamLabel(team) : `Team #${side.teamId}`} send:</h3>
      <ul>
        {side.playersOut.map((id) => {
          const p = state.players.find((pl) => pl.id === id)
          const label = p ? `${p.name} (${fmtMoney(p.salary)}/yr)` : `player #${id}`
          return (
            <li key={`p${id}`}>
              {label}
              <button
                aria-label={`Remove ${label}`}
                onClick={() =>
                  removeAssetFromTrade(dispatch, side.teamId, { type: 'player', id, label: p?.name ?? label }, 'ui')
                }
              >
                ×
              </button>
            </li>
          )
        })}
        {side.picksOut.map((id) => {
          const pick = state.draftPicks.find((dp) => dp.id === id)
          const label = pick ? `${pick.currentTeamName} ${pickLabel(pick)}` : `pick #${id}`
          return (
            <li key={`k${id}`}>
              {label}
              <button
                aria-label={`Remove ${label}`}
                onClick={() =>
                  removeAssetFromTrade(dispatch, side.teamId, { type: 'pick', id, label }, 'ui')
                }
              >
                ×
              </button>
            </li>
          )
        })}
        {side.playersOut.length === 0 && side.picksOut.length === 0 && (
          <li className="muted">nothing yet</li>
        )}
      </ul>
    </div>
  )
}

export function TradeBuilder() {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const draft = state.tradeDraft
  const sorted = [...state.teams].sort((a, b) => a.city.localeCompare(b.city))
  const [teamAId, setTeamAId] = useState<number | ''>('')
  const [teamBId, setTeamBId] = useState<number | ''>('')

  if (!draft) {
    const teamA = state.teams.find((t) => t.id === teamAId)
    const teamB = state.teams.find((t) => t.id === teamBId)
    return (
      <section className="panel">
        <h2>Trade Machine</h2>
        <div className="trade-start">
          <select value={teamAId} onChange={(e) => setTeamAId(Number(e.target.value))} aria-label="First team">
            <option value="" disabled>First team…</option>
            {sorted.map((t) => (
              <option key={t.id} value={t.id}>{t.city} {t.name}</option>
            ))}
          </select>
          <select value={teamBId} onChange={(e) => setTeamBId(Number(e.target.value))} aria-label="Second team">
            <option value="" disabled>Second team…</option>
            {sorted.map((t) => (
              <option key={t.id} value={t.id}>{t.city} {t.name}</option>
            ))}
          </select>
          <button
            disabled={!teamA || !teamB || teamA.id === teamB.id}
            onClick={() => teamA && teamB && startTrade(dispatch, teamA, teamB, 'ui')}
          >
            Start trade
          </button>
        </div>
        <p className="muted">Or ask the chat: "start a trade between the Celtics and the Lakers".</p>
      </section>
    )
  }

  const validation = draft.lastValidation
  return (
    <section className="panel">
      <h2>Trade Machine</h2>
      <div className="trade-sides">
        <SideColumn side={draft.sides[0]} />
        <SideColumn side={draft.sides[1]} />
      </div>
      <div className="trade-actions">
        <button onClick={() => void validateTradeDraft(dispatch, draft, 'ui')}>Validate</button>
        <button onClick={() => clearTrade(dispatch, 'ui')}>Clear</button>
      </div>
      {validation && (
        <div className={`validation ${validation.isValid ? 'ok' : 'bad'}`}>
          <strong>{validation.isValid ? 'Legal trade.' : 'Not legal.'}</strong> {validation.summary}
          <ul>
            {validation.teams.flatMap((t) =>
              t.violations.map((v, i) => <li key={`${t.teamId}v${i}`}>{v}</li>),
            )}
          </ul>
        </div>
      )}
      {!validation && <p className="muted">Not validated yet.</p>}
    </section>
  )
}
