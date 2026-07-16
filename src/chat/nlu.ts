// Rule-based NLU: keyword intent matching + gazetteer entity resolution. Deterministic,
// no ML anywhere (plan/notes.md Architecture #2). One message = one intent; anything
// uncertain is surfaced so the controller can ask for clarification instead of guessing.

import type { Player, Team } from '../types/domain'
import {
  normalize,
  resolvePlayer,
  resolveTeam,
  resolveTeams,
  type Gazetteer,
  type Resolution,
} from './gazetteer'

export type TierKeyword = 'minimum' | 'biannual' | 'room-mle' | 'mle' | 'max'

export interface PickPhrase {
  team: Resolution<Team>
  year: number | null
  round: 1 | 2 | null
}

export type ParsedIntent =
  | { intent: 'help' }
  | { intent: 'show_teams' }
  | { intent: 'show_team'; team: Resolution<Team> }
  | { intent: 'show_players'; freeAgentsOnly: boolean }
  | { intent: 'show_player'; player: Resolution<Player> }
  | { intent: 'show_salary_cap' }
  | { intent: 'show_contract_options'; player: Resolution<Player> }
  | { intent: 'sign_player'; player: Resolution<Player>; tier: TierKeyword | null }
  | { intent: 'start_trade'; teams: Team[] }
  | { intent: 'add_asset'; player: Resolution<Player>; pick: PickPhrase | null }
  | { intent: 'remove_asset'; player: Resolution<Player>; pick: PickPhrase | null }
  | { intent: 'show_trade' }
  | { intent: 'validate_trade' }
  | { intent: 'commit_trade' }
  | { intent: 'clear_trade' }
  | { intent: 'unknown' }

function hasToken(norm: string, ...words: string[]): boolean {
  const toks = norm.split(' ')
  return words.some((w) => toks.includes(w))
}

function hasPhrase(norm: string, ...phrases: string[]): boolean {
  return phrases.some((p) => ` ${norm} `.includes(` ${p} `))
}

function detectTier(norm: string, player: Resolution<Player>): TierKeyword | null {
  // Ignore the player's own name tokens so "sign Max Strus" doesn't read as a max contract.
  let searchable = norm
  if (player.status === 'found') {
    for (const nameToken of normalize(player.entity.name).split(' ')) {
      searchable = searchable.replace(new RegExp(`\\b${nameToken}\\b`, 'g'), ' ')
    }
  }
  if (hasPhrase(searchable, 'room exception', 'room mle') || hasToken(searchable, 'room'))
    return 'room-mle'
  if (hasToken(searchable, 'biannual', 'bae') || hasPhrase(searchable, 'bi annual')) return 'biannual'
  if (hasToken(searchable, 'mle') || hasPhrase(searchable, 'mid level')) return 'mle'
  if (hasToken(searchable, 'minimum', 'min')) return 'minimum'
  if (hasToken(searchable, 'max', 'maximum')) return 'max'
  return null
}

function detectPick(norm: string, gazetteer: Gazetteer): PickPhrase | null {
  if (!hasToken(norm, 'pick', 'picks')) return null
  const yearMatch = norm.match(/\b(20\d\d)\b/)
  const round = hasToken(norm, 'first', '1st') ? 1 : hasToken(norm, 'second', '2nd') ? 2 : null
  return {
    team: resolveTeam(gazetteer, norm),
    year: yearMatch ? Number(yearMatch[1]) : null,
    round,
  }
}

export function parseMessage(text: string, gazetteer: Gazetteer): ParsedIntent {
  const norm = normalize(text)
  if (!norm) return { intent: 'unknown' }

  if (hasToken(norm, 'help') || hasPhrase(norm, 'what can you do')) return { intent: 'help' }

  // Trade-flow intents (checked before generic "show" so "show the trade" wins over rosters)
  if (hasToken(norm, 'trade', 'trading')) {
    if (hasToken(norm, 'clear', 'cancel', 'reset')) return { intent: 'clear_trade' }
    if (hasToken(norm, 'commit', 'execute', 'finalize', 'apply'))
      return { intent: 'commit_trade' }
    if (hasToken(norm, 'validate', 'legal', 'legality', 'check', 'valid'))
      return { intent: 'validate_trade' }
    if (hasToken(norm, 'start', 'begin', 'between', 'with', 'new'))
      return { intent: 'start_trade', teams: resolveTeams(gazetteer, norm) }
    if (hasToken(norm, 'add', 'send', 'include', 'put')) {
      return {
        intent: 'add_asset',
        player: resolvePlayer(gazetteer, norm),
        pick: detectPick(norm, gazetteer),
      }
    }
    if (hasToken(norm, 'remove', 'drop', 'pull'))
      return {
        intent: 'remove_asset',
        player: resolvePlayer(gazetteer, norm),
        pick: detectPick(norm, gazetteer),
      }
    if (hasToken(norm, 'show', 'summary', 'status', 'current')) return { intent: 'show_trade' }
    // "trade" plus exactly two recognizable teams reads as starting a trade
    const teams = resolveTeams(gazetteer, norm)
    if (teams.length >= 2) return { intent: 'start_trade', teams }
    return { intent: 'show_trade' }
  }

  if (hasToken(norm, 'commit')) return { intent: 'commit_trade' }

  if (hasToken(norm, 'add', 'send', 'include'))
    return {
      intent: 'add_asset',
      player: resolvePlayer(gazetteer, norm),
      pick: detectPick(norm, gazetteer),
    }
  if (hasToken(norm, 'remove', 'drop'))
    return {
      intent: 'remove_asset',
      player: resolvePlayer(gazetteer, norm),
      pick: detectPick(norm, gazetteer),
    }

  if (hasPhrase(norm, 'salary cap', 'cap sheet', 'cap info', 'luxury tax') || hasToken(norm, 'apron'))
    return { intent: 'show_salary_cap' }

  if (hasPhrase(norm, 'contract options', 'contract option') || hasToken(norm, 'offer'))
    return { intent: 'show_contract_options', player: resolvePlayer(gazetteer, norm) }

  if (hasToken(norm, 'sign')) {
    const player = resolvePlayer(gazetteer, norm)
    return { intent: 'sign_player', player, tier: detectTier(norm, player) }
  }

  if (hasPhrase(norm, 'free agents', 'free agent'))
    return { intent: 'show_players', freeAgentsOnly: true }

  if (hasToken(norm, 'teams', 'standings')) return { intent: 'show_teams' }

  if (hasToken(norm, 'players')) return { intent: 'show_players', freeAgentsOnly: false }

  if (hasToken(norm, 'roster')) {
    return { intent: 'show_team', team: resolveTeam(gazetteer, norm) }
  }

  // Generic "show X" / "who is X": prefer a team match, then a player match.
  if (hasToken(norm, 'show', 'who', 'whos', 'view', 'about')) {
    const team = resolveTeam(gazetteer, norm)
    if (team.status === 'found' || team.status === 'ambiguous')
      return { intent: 'show_team', team }
    const player = resolvePlayer(gazetteer, norm)
    if (player.status === 'found' || player.status === 'ambiguous' || player.suggestions.length > 0)
      return { intent: 'show_player', player }
    return { intent: 'show_team', team }
  }

  return { intent: 'unknown' }
}
