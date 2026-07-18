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
    case 'TRADE_MACHINE_OPENED':
      return 'Opened the trade machine.'
    case 'TRADE_STARTED':
      return `Trade started between the ${event.teamA.label} and the ${event.teamB.label}.`
    case 'TRADE_PROPOSED':
      return `Trade proposed (${event.teamA.label} ↔ ${event.teamB.label}): ${event.summary}.`
    case 'TRADE_ASSET_ADDED':
      return `Added to the trade: ${event.asset.label}, ${event.fromTeamLabel} → ${event.toTeamLabel}.`
    case 'TRADE_ASSET_REMOVED':
      return `Removed from the trade: ${event.asset.label}.`
    case 'TRADE_VALIDATED':
      return validationResult(event.result)
    case 'TRADE_CLEARED':
      return 'Trade draft cleared.'
    case 'TRADE_SEED_STARTED':
      return (
        `Opened the trade machine with the ${event.seed.player.teamName} ` +
        `(via ${event.seed.player.name}) — who's on the other side?`
      )
    case 'PENDING_COMMIT_CREATED':
      return (
        `Confirmation needed: commit this trade to the site — ${event.pending.summary}. ` +
        `Use the Confirm button on the card to execute.`
      )
    case 'PENDING_COMMIT_CANCELLED':
      if (event.reason === 'state_changed') {
        return 'Cancelled the pending trade commit: the trade changed since the request. Please re-request if you still want it.'
      }
      return 'Cancelled the pending trade commit.'
    case 'TRADE_COMMITTED':
      return `Trade committed on the site: ${event.summary}. The site view has been refreshed.`
    case 'SITE_CHANGED':
      return `On the site: ${event.descriptions.join('; ')}.`
    default:
      return null
  }
}
