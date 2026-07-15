// Turns domain events into chat-feed narration lines. Every state-changing event —
// whether it came from a UI click or a chat command — gets exactly one line here,
// which is what makes the feed a complete activity log (plan/notes.md Architecture #3).

import type { AppEvent } from '../state/types'
import { fmtMoney, validationResult } from './templates'

export function narrate(event: AppEvent): string | null {
  switch (event.type) {
    case 'TEAM_SELECTED':
      return `Viewing the ${event.teamLabel}.`
    case 'PENDING_SIGN_CREATED': {
      const p = event.pending
      return (
        `Confirmation needed: sign ${p.playerName} with the ${p.teamName} — ` +
        `${p.years} yr${p.years === 1 ? '' : 's'}, ${fmtMoney(p.firstYearSalary)} first-year salary ` +
        `(${p.tierLabel}). Use the Confirm button on the card to execute.`
      )
    }
    case 'PENDING_SIGN_CANCELLED':
      if (event.reason === 'state_changed') {
        return (
          `Cancelled the pending signing of ${event.pending.playerName}: ` +
          `${event.explanation ?? 'their situation changed since the request.'} ` +
          `Please re-request if you still want it.`
        )
      }
      return `Cancelled the pending signing of ${event.pending.playerName}.`
    case 'PLAYER_SIGNED': {
      const p = event.pending
      return (
        `Signed ${p.playerName} with the ${p.teamName} — ${p.years} yr${p.years === 1 ? '' : 's'}, ` +
        `${fmtMoney(p.firstYearSalary)} first-year salary (${p.tierLabel}).`
      )
    }
    case 'TRADE_STARTED':
      return `Trade started between the ${event.teamA.label} and the ${event.teamB.label}.`
    case 'TRADE_ASSET_ADDED':
      return `Added to the trade: ${event.asset.label}, ${event.fromTeamLabel} → ${event.toTeamLabel}.`
    case 'TRADE_ASSET_REMOVED':
      return `Removed from the trade: ${event.asset.label}.`
    case 'TRADE_VALIDATED':
      return validationResult(event.result)
    case 'TRADE_CLEARED':
      return 'Trade draft cleared.'
    default:
      return null
  }
}
