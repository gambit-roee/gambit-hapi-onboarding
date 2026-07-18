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

// One comma/"and"-separated phrase inside a proposed trade's asset list.
export type AssetPhrase =
  | { raw: string; kind: 'player'; player: Resolution<Player> }
  | { raw: string; kind: 'pick'; pick: PickPhrase }

// A phrase in a bare entity mention ("poole and jokic", "boston"). Reuses AssetPhrase so
// the trade-context path converts by filtering, not mapping.
export type MentionPhrase = AssetPhrase | { raw: string; kind: 'team'; team: Resolution<Team> }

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
  | {
      intent: 'propose_trade'
      teamA: Resolution<Team> | null // null = infer from the outgoing assets' owners
      teamB: Resolution<Team> | null // null = infer from the incoming assets' owners
      outAssets: AssetPhrase[]
      inAssets: AssetPhrase[]
    }
  | { intent: 'add_asset'; player: Resolution<Player>; pick: PickPhrase | null }
  | { intent: 'remove_asset'; player: Resolution<Player>; pick: PickPhrase | null }
  | { intent: 'show_trade' }
  | { intent: 'validate_trade' }
  | { intent: 'commit_trade' }
  | { intent: 'clear_trade' }
  | { intent: 'open_trade' } // bare "trade" — open the trade machine / enter trade context
  | { intent: 'entity_mention'; phrases: MentionPhrase[] } // bare names; meaning is contextual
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

// A pick mention: the word "pick"/"rounder", or a round word ("first"/"1st"/"second"/"2nd")
// backed by a year or the word "round" — so "a 2027 first" counts but a lone "first" never does.
function detectPick(norm: string, gazetteer: Gazetteer): PickPhrase | null {
  const yearMatch = norm.match(/\b(20\d\d)\b/)
  const round = hasToken(norm, 'first', '1st') ? 1 : hasToken(norm, 'second', '2nd') ? 2 : null
  const pickWord = hasToken(norm, 'pick', 'picks', 'rounder')
  if (!pickWord && !(round !== null && (yearMatch !== null || hasToken(norm, 'round')))) return null
  return {
    team: resolveTeam(gazetteer, norm),
    year: yearMatch ? Number(yearMatch[1]) : null,
    round,
  }
}

const TRADE_VERBS = ['trade', 'trades', 'trading', 'send', 'sends', 'sending']

// Bare "trade" (and fluff around it) means "open the trade machine". Fires only when EVERY
// token is filler — any real word ("show", "start", a name, "for") routes elsewhere.
const OPEN_TRADE_FILLER = new Set([
  'trade', 'trades', 'trading', 'machine', 'the', 'a', 'an', 'open', 'new', 'up', 'window',
  'builder', 'please',
])

function parseAssetSegment(segment: string, gazetteer: Gazetteer): AssetPhrase[] {
  return segment
    .split(/\b(?:and|plus|with)\b/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw): AssetPhrase => {
      const pick = detectPick(raw, gazetteer)
      if (pick) return { raw, kind: 'pick', pick }
      return { raw, kind: 'player', player: resolvePlayer(gazetteer, raw) }
    })
}

// A side must contain at least one phrase that plausibly names an asset, so garbage like
// "between celtics" never reads as a proposal — it falls through to the narrower intents.
function sideLooksReal(assets: AssetPhrase[]): boolean {
  return assets.some(
    (a) =>
      a.kind === 'pick' ||
      a.player.status === 'found' ||
      a.player.status === 'ambiguous' ||
      a.player.suggestions.length > 0,
  )
}

// Full-trade sentence: "[TEAM] trades/sends ASSETS [to TEAM] for ASSETS". Returns null when the
// message doesn't structurally fit, so the caller falls through to the incremental intents.
function tryParsePropose(text: string, gazetteer: Gazetteer): ParsedIntent | null {
  // Commas are list separators here, but normalize() strips punctuation — convert them first.
  const norm = normalize(text.replace(/,/g, ' and '))
  const toks = norm ? norm.split(' ') : []
  const forIdx = toks.indexOf('for')
  if (forIdx <= 0 || forIdx === toks.length - 1) return null
  const verbIdx = toks.findIndex((t, i) => i < forIdx && TRADE_VERBS.includes(t))
  if (verbIdx < 0) return null

  const preTokens = toks.slice(0, verbIdx)
  let outTokens = toks.slice(verbIdx + 1, forIdx)
  const inTokens = toks.slice(forIdx + 1)
  if (outTokens.length === 0 || inTokens.length === 0) return null

  // teamA: whatever precedes the verb, when it names (or nearly names) a team.
  let teamA: Resolution<Team> | null = null
  if (preTokens.length > 0) {
    const r = resolveTeam(gazetteer, preTokens.join(' '))
    if (r.status !== 'none' || r.suggestions.length > 0) teamA = r
  }

  // teamB: a trailing "to <team>" inside the outgoing segment ("… to Boston for …").
  let teamB: Resolution<Team> | null = null
  const toIdx = outTokens.lastIndexOf('to')
  if (toIdx >= 0 && toIdx < outTokens.length - 1) {
    const r = resolveTeam(gazetteer, outTokens.slice(toIdx + 1).join(' '))
    if (r.status !== 'none' || r.suggestions.length > 0) {
      teamB = r
      outTokens = outTokens.slice(0, toIdx)
    }
  }
  if (outTokens.length === 0) return null

  const outAssets = parseAssetSegment(outTokens.join(' '), gazetteer)
  const inAssets = parseAssetSegment(inTokens.join(' '), gazetteer)
  if (outAssets.length === 0 || inAssets.length === 0) return null
  if (!sideLooksReal(outAssets) || !sideLooksReal(inAssets)) return null

  return { intent: 'propose_trade', teamA, teamB, outAssets, inAssets }
}

// Bare entity mention: "jordan poole", "boston", "poole and jokic", "brown, a 2027 first".
// The FINAL fallback before 'unknown' — every keyword branch has already declined. Returns
// null (→ unknown) unless the message splits into short, plausibly-resolving phrases.
function tryParseEntityMention(text: string, gazetteer: Gazetteer): ParsedIntent | null {
  const norm = normalize(text.replace(/,/g, ' and '))
  if (!norm) return null
  const rawPhrases = norm
    .split(/\b(?:and|plus|with)\b/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (rawPhrases.length === 0) return null

  const phrases: MentionPhrase[] = []
  let plausible = 0
  for (const raw of rawPhrases) {
    const tokenCount = raw.split(' ').length
    const pick = detectPick(raw, gazetteer)
    if (pick) {
      // Pick phrases carry qualifiers ("the celtics 2027 first round pick") — allow more.
      if (tokenCount > 6) return null
      phrases.push({ raw, kind: 'pick', pick })
      plausible += 1
      continue
    }
    // Names are short; one long non-pick phrase means this is prose, not a mention.
    if (tokenCount > 3) return null
    const team = resolveTeam(gazetteer, raw)
    if (team.status === 'found' || team.status === 'ambiguous') {
      phrases.push({ raw, kind: 'team', team })
      plausible += 1
      continue
    }
    const player = resolvePlayer(gazetteer, raw)
    if (player.status === 'found' || player.status === 'ambiguous') {
      phrases.push({ raw, kind: 'player', player })
      plausible += 1
      continue
    }
    // Fuzzy near-misses only count for very short phrases ("jordn pool"), so 3-token
    // garbage can't turn into a did-you-mean.
    if (tokenCount <= 2 && (player.suggestions.length > 0 || team.suggestions.length > 0)) {
      if (player.suggestions.length > 0) phrases.push({ raw, kind: 'player', player })
      else phrases.push({ raw, kind: 'team', team })
      plausible += 1
      continue
    }
    phrases.push({ raw, kind: 'player', player }) // unresolved carrier — reported by the controller
  }
  if (plausible === 0) return null
  return { intent: 'entity_mention', phrases }
}

export function parseMessage(text: string, gazetteer: Gazetteer): ParsedIntent {
  const norm = normalize(text)
  if (!norm) return { intent: 'unknown' }

  if (hasToken(norm, 'help') || hasPhrase(norm, 'what can you do')) return { intent: 'help' }

  // Trade-flow intents (checked before generic "show" so "show the trade" wins over rosters)
  if (hasToken(norm, 'trade', 'trading')) {
    // Bare "trade" (all filler tokens) = open the trade machine / enter trade context.
    if (norm.split(' ').every((t) => OPEN_TRADE_FILLER.has(t))) return { intent: 'open_trade' }
    if (hasToken(norm, 'clear', 'cancel', 'reset')) return { intent: 'clear_trade' }
    if (hasToken(norm, 'commit', 'execute', 'finalize', 'apply'))
      return { intent: 'commit_trade' }
    if (hasToken(norm, 'validate', 'legal', 'legality', 'check', 'valid'))
      return { intent: 'validate_trade' }
    // Full-trade sentence ("trade X and Y to Boston for Z") — must run before the
    // start/add fallbacks or the two-team start_trade branch would swallow it.
    const proposal = tryParsePropose(text, gazetteer)
    if (proposal) return proposal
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

  // Full-trade sentences whose verb form skips the trade block above ("Lakers trades …",
  // "send X to Boston for Y") — tryParsePropose requires a trade verb + "for", so plain
  // "add/send one asset" messages fall through to add_asset untouched.
  const proposal = tryParsePropose(text, gazetteer)
  if (proposal) return proposal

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

  // Final fallback: a bare entity mention — its meaning depends on the chat's context
  // (view request normally; trade assets while the trade machine is open).
  const mention = tryParseEntityMention(text, gazetteer)
  if (mention) return mention

  return { intent: 'unknown' }
}
