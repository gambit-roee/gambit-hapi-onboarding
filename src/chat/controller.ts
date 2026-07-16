// The chat controller: takes a raw user message, runs it through the NLU, and either
// executes the matching action (via the shared Action Layer — never the API client
// directly) or answers with concrete clarification text. Anything uncertain becomes a
// question, never a guess (plan/notes.md Architecture #2, decision #8).

import type { Dispatch } from 'react'
import * as actions from '../actions/actionLayer'
import type { Player, Team, TradeDraft } from '../types/domain'
import type { AppEvent, AppState } from '../state/types'
import { buildGazetteer, type Resolution } from './gazetteer'
import { parseMessage, type PickPhrase } from './nlu'
import * as templates from './templates'

const HELP_TEXT = [
  'Here is what I can do:',
  '  "show teams" / "standings" — league overview',
  '  "Boston roster" / "show the Celtics" — a team\'s roster',
  '  "who is Jordan Poole" — player details',
  '  "show free agents" — available players',
  '  "salary cap" — the league cap sheet',
  '  "contract options for <player>" — what a free agent can be offered',
  '  "sign <player> to the minimum/MLE/max" — signing (asks for confirmation)',
  '  "start a trade between <team> and <team>"',
  '  "add <player> to the trade" / "add the 2027 first round pick"',
  '  "remove <player> from the trade"',
  '  "show the trade" / "validate the trade" / "clear the trade"',
  '  "commit the trade" — applies a legal trade to the site (asks for confirmation)',
].join('\n')

function bot(dispatch: Dispatch<AppEvent>, text: string, details?: string): void {
  dispatch({ type: 'BOT_MESSAGE', text, details })
}

// Turns an unresolved entity into a concrete clarification question. Returns the entity
// only on an exact, unique match.
function resolveOrClarify<T>(
  dispatch: Dispatch<AppEvent>,
  res: Resolution<T>,
  kind: 'player' | 'team',
  label: (entity: T) => string,
): T | null {
  if (res.status === 'found') return res.entity
  if (res.status === 'ambiguous') {
    const names = res.candidates.map(label).join(', ')
    bot(dispatch, `I found more than one ${kind} matching that — did you mean: ${names}? Please use the full name.`)
    return null
  }
  if (res.suggestions.length > 0) {
    const names = res.suggestions.map(label).join(' or ')
    bot(dispatch, `I couldn't confidently identify that ${kind} — did you mean ${names}?`)
    return null
  }
  bot(dispatch, `I couldn't find a ${kind} by that name. Try the full name as it appears on the roster.`)
  return null
}

function requireDraft(dispatch: Dispatch<AppEvent>, state: AppState): TradeDraft | null {
  if (state.tradeDraft) return state.tradeDraft
  bot(dispatch, 'There is no active trade. Start one first — e.g. "start a trade between the Celtics and the Lakers".')
  return null
}

function sideTeams(state: AppState, draft: TradeDraft): [Team, Team] {
  const find = (id: number) => state.teams.find((t) => t.id === id)!
  return [find(draft.sides[0].teamId), find(draft.sides[1].teamId)]
}

async function handleSign(
  dispatch: Dispatch<AppEvent>,
  player: Player,
  tierKeyword: string | null,
): Promise<void> {
  if (player.signingStatus !== 'free-agent') {
    bot(dispatch, `${player.name} is under contract with the ${player.teamName} — only free agents can be signed.`)
    return
  }
  const options = await actions.fetchContractOptions(dispatch, player)
  if (!options) return
  const eligible = options.tiers.filter((t) => t.eligible)
  if (eligible.length === 0) {
    bot(dispatch, `${player.name} has no eligible contract tiers right now.`)
    return
  }
  const tier = tierKeyword ? eligible.find((t) => t.id === tierKeyword) : undefined
  if (!tier) {
    const list = eligible
      .map((t) => `  ${t.label}: ${templates.fmtMoney(t.firstYearSalary)} first year, up to ${t.maxYears} yrs`)
      .join('\n')
    const intro = tierKeyword
      ? `${player.name} isn't eligible for that contract. Eligible options:`
      : `Which contract for ${player.name}? Eligible options:`
    bot(dispatch, `${intro}\n${list}\nSay e.g. "sign ${player.name} to the ${eligible[0].id}".`)
    return
  }
  actions.requestSignPlayer(dispatch, player, tier, 'chat')
}

function handleAddPick(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  draft: TradeDraft,
  pick: PickPhrase,
): void {
  const [teamA, teamB] = sideTeams(state, draft)
  const owner = pick.team.status === 'found' ? pick.team.entity : null
  const candidates = state.draftPicks.filter(
    (p) =>
      p.isTradable &&
      (p.currentTeamId === teamA.id || p.currentTeamId === teamB.id) &&
      (owner ? p.currentTeamId === owner.id : true) &&
      (pick.year ? p.year === pick.year : true) &&
      (pick.round ? p.round === pick.round : true),
  )
  if (candidates.length === 0) {
    bot(dispatch, 'Neither trade team owns a tradable pick matching that description.')
    return
  }
  if (candidates.length > 1) {
    const list = candidates
      .slice(0, 6)
      .map((p) => `  ${p.currentTeamName} ${templates.pickLabel(p)}`)
      .join('\n')
    bot(dispatch, `Which pick exactly? Matching picks:\n${list}\nInclude the team, year and round — e.g. "add the Celtics 2027 first round pick".`)
    return
  }
  const chosen = candidates[0]
  const from = chosen.currentTeamId === teamA.id ? teamA : teamB
  const to = from.id === teamA.id ? teamB : teamA
  actions.addPickToTrade(dispatch, chosen, from, to, 'chat')
}

function findAssetInDraft(
  draft: TradeDraft,
  playerId: number,
): { fromTeamId: number } | null {
  for (const side of draft.sides) {
    if (side.playersOut.includes(playerId)) return { fromTeamId: side.teamId }
  }
  return null
}

function pickNameLookup(state: AppState): (id: number) => string {
  return (id) => {
    const pick = state.draftPicks.find((p) => p.id === id)
    return pick ? `${pick.currentTeamName} ${templates.pickLabel(pick)}` : `pick #${id}`
  }
}

export async function handleUserMessage(
  text: string,
  state: AppState,
  dispatch: Dispatch<AppEvent>,
): Promise<void> {
  dispatch({ type: 'USER_MESSAGE', text })
  const gazetteer = buildGazetteer(state.players, state.teams)
  const parsed = parseMessage(text, gazetteer)

  switch (parsed.intent) {
    case 'help':
      bot(dispatch, HELP_TEXT)
      return

    case 'show_teams':
      bot(dispatch, templates.teamsList(state.teams))
      return

    case 'show_team': {
      const team = resolveOrClarify(dispatch, parsed.team, 'team', templates.teamLabel)
      if (!team) return
      actions.selectTeam(dispatch, team, 'chat') // syncs the main UI to the same team
      bot(dispatch, templates.roster(team, state.players.filter((p) => p.teamId === team.id)))
      return
    }

    case 'show_players':
      if (parsed.freeAgentsOnly) {
        bot(dispatch, templates.freeAgents(state.players))
      } else {
        bot(
          dispatch,
          `There are ${state.players.length} players in the league — too many to list here. ` +
            'Ask for a team\'s roster (e.g. "Boston roster") or "show free agents".',
        )
      }
      return

    case 'show_player': {
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (player) bot(dispatch, templates.playerCard(player))
      return
    }

    case 'show_salary_cap':
      if (state.salaryCap) bot(dispatch, templates.salaryCap(state.salaryCap))
      else bot(dispatch, "The cap sheet hasn't loaded yet — try again in a moment.")
      return

    case 'show_contract_options': {
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      const options = await actions.fetchContractOptions(dispatch, player)
      if (options) bot(dispatch, templates.contractOptions(options))
      return
    }

    case 'sign_player': {
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (player) await handleSign(dispatch, player, parsed.tier)
      return
    }

    case 'start_trade': {
      if (state.tradeDraft) {
        bot(dispatch, 'A trade is already in progress — "clear the trade" first to start a new one.')
        return
      }
      if (parsed.teams.length !== 2) {
        bot(
          dispatch,
          parsed.teams.length < 2
            ? 'Which two teams? E.g. "start a trade between the Celtics and the Lakers".'
            : 'I can only build two-team trades for now — which two teams?',
        )
        return
      }
      actions.startTrade(dispatch, parsed.teams[0], parsed.teams[1], 'chat')
      return
    }

    case 'add_asset': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      if (parsed.pick) {
        handleAddPick(dispatch, state, draft, parsed.pick)
        return
      }
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      const [teamA, teamB] = sideTeams(state, draft)
      if (player.teamId !== teamA.id && player.teamId !== teamB.id) {
        bot(
          dispatch,
          `${player.name} plays for the ${player.teamName}, which isn't part of this trade ` +
            `(${templates.teamLabel(teamA)} ↔ ${templates.teamLabel(teamB)}).`,
        )
        return
      }
      const from = player.teamId === teamA.id ? teamA : teamB
      const to = from.id === teamA.id ? teamB : teamA
      actions.addPlayerToTrade(dispatch, player, from, to, 'chat')
      return
    }

    case 'remove_asset': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      const location = findAssetInDraft(draft, player.id)
      if (!location) {
        bot(dispatch, `${player.name} isn't in the current trade.`)
        return
      }
      actions.removeAssetFromTrade(
        dispatch,
        location.fromTeamId,
        { type: 'player', id: player.id, label: player.name },
        'chat',
      )
      return
    }

    case 'show_trade': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      bot(
        dispatch,
        templates.tradeSummary(
          draft,
          (id) => templates.teamLabel(state.teams.find((t) => t.id === id)!),
          (id) => state.players.find((p) => p.id === id)?.name ?? `player #${id}`,
          pickNameLookup(state),
        ),
      )
      return
    }

    case 'validate_trade': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      await actions.validateTradeDraft(dispatch, draft, 'chat')
      return
    }

    case 'commit_trade': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      const hasAssets = draft.sides.some((s) => s.playersOut.length + s.picksOut.length > 0)
      if (!hasAssets) {
        bot(dispatch, 'The trade is empty — add at least one player or pick before committing.')
        return
      }
      if (!draft.lastValidation) {
        bot(dispatch, 'Validate the trade first — say "validate the trade". I only commit trades the CBA engine has approved.')
        return
      }
      if (!draft.lastValidation.isValid) {
        bot(dispatch, "This trade isn't legal, so I can't commit it. Fix the violations and validate again.")
        return
      }
      const [teamA, teamB] = sideTeams(state, draft)
      const describeSide = (side: TradeDraft['sides'][number], team: Team) => {
        const names = [
          ...side.playersOut.map((id) => state.players.find((p) => p.id === id)?.name ?? `player #${id}`),
          ...side.picksOut.map(pickNameLookup(state)),
        ]
        return `${templates.teamLabel(team)} send ${names.join(', ')}`
      }
      const summary = [describeSide(draft.sides[0], teamA), describeSide(draft.sides[1], teamB)]
        .filter((s) => !s.endsWith('send '))
        .join('; ')
      actions.requestCommitTrade(dispatch, draft, summary, 'chat')
      return
    }

    case 'clear_trade': {
      if (!state.tradeDraft) {
        bot(dispatch, 'There is no active trade to clear.')
        return
      }
      actions.clearTrade(dispatch, 'chat')
      return
    }

    case 'unknown':
      bot(dispatch, 'I didn\'t understand that. Type "help" to see what I can do.')
      return
  }
}
