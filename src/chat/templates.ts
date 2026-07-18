// Deterministic text templates — the ONLY way API data reaches the user.
// Raw JSON is never rendered in the chat feed (plan/notes.md Architecture #3).

import type {
  ContractOptions,
  DraftPick,
  Player,
  SalaryCapInfo,
  Team,
  TradeDraft,
  TradeValidationResult,
} from '../types/domain'
import type { NormalizedError } from '../services/bballGmClient'

export function fmtMoney(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  const abs = Math.abs(amount)
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`
  return `${sign}$${abs}`
}

export function teamLabel(team: Pick<Team, 'city' | 'name'>): string {
  return `${team.city} ${team.name}`
}

export function capStatus(team: Team): string {
  if (team.isOverSecondApron) return 'over the second apron'
  if (team.isOverFirstApron) return 'over the first apron'
  if (team.isOverLuxuryTax) return 'over the luxury tax'
  if (team.isOverCap) return 'over the cap'
  return `under the cap (${fmtMoney(team.capSpace)} in space)`
}

export function teamsList(teams: Team[]): string {
  const byConf = (conf: Team['conference']) =>
    teams
      .filter((t) => t.conference === conf)
      .sort((a, b) => b.wins - a.wins)
      .map((t) => `  ${t.abbreviation} ${t.name} — ${t.wins}-${t.losses}, payroll ${fmtMoney(t.totalSalary)}`)
      .join('\n')
  return `Here are all ${teams.length} teams:\nEast:\n${byConf('East')}\nWest:\n${byConf('West')}`
}

export function playerLine(p: Player): string {
  const contract =
    p.signingStatus === 'free-agent'
      ? 'free agent'
      : `${fmtMoney(p.salary)}/yr, ${p.yearsRemaining} yr${p.yearsRemaining === 1 ? '' : 's'} left`
  return `${p.name} (${p.position}, ${p.age}) — ${contract}`
}

export function roster(team: Team, players: Player[]): string {
  const active = players.filter((p) => p.signingStatus === 'active')
  const lines = active.map((p) => `  ${playerLine(p)}`).join('\n')
  return (
    `${teamLabel(team)} (${team.wins}-${team.losses}) — payroll ${fmtMoney(team.totalSalary)}, ` +
    `${capStatus(team)}.\nRoster (${active.length}):\n${lines}`
  )
}

export function playerCard(p: Player): string {
  if (p.signingStatus === 'free-agent') {
    return (
      `${p.name} — ${p.position}, age ${p.age}, ${p.yearsExperience} yrs experience. ` +
      `Free agent (rights: ${p.teamName}).`
    )
  }
  return (
    `${p.name} — ${p.position}, age ${p.age}, ${p.yearsExperience} yrs experience. ` +
    `Under contract with the ${p.teamName}: ${fmtMoney(p.salary)}/yr, ` +
    `${p.yearsRemaining} yr${p.yearsRemaining === 1 ? '' : 's'} remaining` +
    `${p.noTradeClause ? ', no-trade clause' : ''}.`
  )
}

export function freeAgents(players: Player[], limit = 20): string {
  const fa = players.filter((p) => p.signingStatus === 'free-agent')
  const shown = fa.slice(0, limit)
  const lines = shown.map((p) => `  ${p.name} (${p.position}, ${p.age}) — rights: ${p.teamAbbreviation}`).join('\n')
  const more = fa.length > shown.length ? `\n…and ${fa.length - shown.length} more.` : ''
  return `${fa.length} free agents:\n${lines}${more}`
}

export function salaryCap(cap: SalaryCapInfo): string {
  return (
    `Season ${cap.season} cap sheet: salary cap ${fmtMoney(cap.salaryCap)} | ` +
    `luxury tax line ${fmtMoney(cap.luxuryTaxLine)} | first apron ${fmtMoney(cap.firstApron)} | ` +
    `second apron ${fmtMoney(cap.secondApron)}.\n` +
    `Exceptions: mid-level ${fmtMoney(cap.midLevelException)}, taxpayer MLE ${fmtMoney(cap.taxpayerMidLevel)}, ` +
    `bi-annual ${fmtMoney(cap.biannualException)}, room ${fmtMoney(cap.roomException)}.\n` +
    `Veteran minimum ${fmtMoney(cap.veteranMinimum)}; team salary floor ${fmtMoney(cap.minimumTeamSalary)}.`
  )
}

export function contractOptions(options: ContractOptions): string {
  const eligible = options.tiers.filter((t) => t.eligible)
  const lines = eligible
    .map((t) => `  ${t.label}: ${fmtMoney(t.firstYearSalary)} first year, up to ${t.maxYears} yrs`)
    .join('\n')
  return `Contract options for ${options.playerName}:\n${lines}`
}

export function pickLabel(pick: DraftPick): string {
  const round = pick.round === 1 ? '1st' : '2nd'
  const origin = pick.originalTeamId !== pick.currentTeamId ? ` (via ${pick.originalTeamName})` : ''
  return `${pick.year} ${round}-round pick${origin}`
}

export function tradeSummary(
  draft: TradeDraft,
  teamName: (id: number) => string,
  playerName: (id: number) => string,
  pickName: (id: number) => string,
): string {
  const sideLines = draft.sides.map((side) => {
    const items = [
      ...side.playersOut.map(playerName),
      ...side.picksOut.map(pickName),
    ]
    return `${teamName(side.teamId)} send${items.length ? ':' : ' nothing yet.'}\n${items
      .map((i) => `  ${i}`)
      .join('\n')}`
  })
  const validation = draft.lastValidation
    ? `\nLast validation: ${draft.lastValidation.summary}`
    : '\nNot validated yet — say "validate the trade" to check it.'
  return `Current trade draft:\n${sideLines.join('\n')}${validation}`
}

export function validationResult(result: TradeValidationResult): string {
  const header = result.isValid ? 'This trade is legal.' : 'This trade is NOT legal.'
  const teamBlocks = result.teams.map((t) => {
    const lines = [
      `${t.teamName}: ${t.isValid ? 'OK' : 'in violation'} — salary out ${fmtMoney(t.salaryOut)}, ` +
        `in ${fmtMoney(t.salaryIn)} (net ${fmtMoney(t.netSalaryChange)}), new payroll ` +
        `${fmtMoney(t.newTotalSalary)} (${t.newCapStatus}).`,
      ...t.violations.map((v) => `  • Violation: ${v}`),
      ...t.allowances.map((a) => `  • ${a}`),
    ]
    return lines.join('\n')
  })
  return `${header} ${result.summary}\n${teamBlocks.join('\n')}`
}

// Errors: known codes get a friendly phrasing; anything unrecognized falls back to showing
// the structured details as-is — never a guessed phrasing (plan/notes.md Architecture #7).
const FRIENDLY_ERROR: Record<string, string> = {
  network_error: "I couldn't reach bball-gm.com. Check your connection and try again.",
  validation_error: 'The trade machine rejected the request as malformed.',
  http_404: "The trade machine couldn't find what I asked for — it may have just changed.",
  http_500: 'The trade machine hit an internal error. Try again in a moment.',
}

export function apiError(err: NormalizedError): { text: string; details?: string } {
  const friendly = FRIENDLY_ERROR[err.code]
  const details =
    err.details === null || err.details === undefined
      ? undefined
      : typeof err.details === 'string'
        ? err.details
        : JSON.stringify(err.details, null, 2)
  if (friendly) return { text: friendly, details }
  // Unrecognized code — show the structured message we actually got, don't invent one.
  return {
    text: `Something went wrong (${err.code}): ${err.message}`,
    details,
  }
}
