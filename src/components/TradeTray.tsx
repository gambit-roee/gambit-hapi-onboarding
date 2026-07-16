import { fmtMoney, pickLabel, teamLabel } from '../chat/templates'
import { useAppState } from '../state/appReducer'
import type { TradeSide } from '../types/domain'

// Live view of the in-progress trade draft, floated OVER the real site (parent-side
// overlay — depends on none of the site's DOM). The draft only exists on the site once
// committed; until then this tray is its visible face.
function SideSummary({ side }: { side: TradeSide }) {
  const state = useAppState()
  const team = state.teams.find((t) => t.id === side.teamId)
  const playerItems = side.playersOut.map((id) => state.players.find((p) => p.id === id))
  const pickItems = side.picksOut.map((id) => state.draftPicks.find((p) => p.id === id))
  const salaryOut = playerItems.reduce((sum, p) => sum + (p?.salary ?? 0), 0)
  return (
    <div className="tray-side">
      <h4>
        {team ? teamLabel(team) : `Team #${side.teamId}`} send{' '}
        <span className="muted">({fmtMoney(salaryOut)})</span>
      </h4>
      <ul>
        {playerItems.map((p, i) =>
          p ? (
            <li key={`p${p.id}`}>
              {p.name} <span className="muted">{fmtMoney(p.salary)}</span>
            </li>
          ) : (
            <li key={`p?${i}`}>player #{side.playersOut[i]}</li>
          ),
        )}
        {pickItems.map((pick, i) =>
          pick ? (
            <li key={`k${pick.id}`}>{pick.currentTeamName} {pickLabel(pick)}</li>
          ) : (
            <li key={`k?${i}`}>pick #{side.picksOut[i]}</li>
          ),
        )}
        {side.playersOut.length + side.picksOut.length === 0 && (
          <li className="muted">nothing yet</li>
        )}
      </ul>
    </div>
  )
}

export function TradeTray() {
  const state = useAppState()
  const draft = state.tradeDraft
  if (!draft) return null

  const validation = draft.lastValidation
  return (
    <div className="trade-tray">
      <div className="tray-header">
        <strong>Trade in progress</strong>
        {validation ? (
          <span className={`tray-badge ${validation.isValid ? 'ok' : 'bad'}`}>
            {validation.isValid ? 'legal — say "commit the trade"' : 'not legal'}
          </span>
        ) : (
          <span className="tray-badge">not validated — say "validate the trade"</span>
        )}
      </div>
      <div className="tray-sides">
        <SideSummary side={draft.sides[0]} />
        <SideSummary side={draft.sides[1]} />
      </div>
    </div>
  )
}
