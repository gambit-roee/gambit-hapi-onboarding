import { addPlayerToTrade, selectTeam } from '../actions/actionLayer'
import { fmtMoney, capStatus } from '../chat/templates'
import { useAppDispatch, useAppState } from '../state/appReducer'

export function Roster() {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const team = state.teams.find((t) => t.id === state.selectedTeamId) ?? null
  const roster = team
    ? state.players.filter((p) => p.teamId === team.id && p.signingStatus === 'active')
    : []

  // When a trade is active and the viewed team is one of its sides, every roster row
  // gets an "Add to trade" shortcut — the UI path into the same shared action.
  const draft = state.tradeDraft
  const sideIds = draft ? draft.sides.map((s) => s.teamId) : []
  const otherTeam =
    team && draft && sideIds.includes(team.id)
      ? state.teams.find((t) => t.id === sideIds.find((id) => id !== team.id)) ?? null
      : null

  return (
    <section className="panel">
      <h2>Roster</h2>
      <select
        value={state.selectedTeamId ?? ''}
        onChange={(e) => {
          const next = state.teams.find((t) => t.id === Number(e.target.value))
          if (next) selectTeam(dispatch, next, 'ui')
        }}
        aria-label="Select team"
      >
        {[...state.teams]
          .sort((a, b) => a.city.localeCompare(b.city))
          .map((t) => (
            <option key={t.id} value={t.id}>
              {t.city} {t.name}
            </option>
          ))}
      </select>
      {team && (
        <p className="muted">
          {team.wins}-{team.losses} · payroll {fmtMoney(team.totalSalary)} · {capStatus(team)}
        </p>
      )}
      <ul className="roster-list">
        {roster.map((p) => {
          const inTrade = draft?.sides.some((s) => s.playersOut.includes(p.id))
          return (
            <li key={p.id}>
              <span>
                {p.name} <span className="muted">({p.position}, {fmtMoney(p.salary)}/yr)</span>
              </span>
              {team && otherTeam && !inTrade && (
                <button onClick={() => addPlayerToTrade(dispatch, p, team, otherTeam, 'ui')}>
                  Add to trade
                </button>
              )}
              {inTrade && <span className="tag">in trade</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
