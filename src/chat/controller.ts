// The chat controller: takes a raw user message, runs it through the NLU, and either
// executes the matching action (via the shared Action Layer — never the API client
// directly) or answers with concrete clarification text. Anything uncertain becomes a
// question, never a guess (plan/notes.md Architecture #2, decision #8).

import type { Dispatch } from 'react'
import * as actions from '../actions/actionLayer'
import type { Player, Team, TradeDraft } from '../types/domain'
import type { AppEvent, AppState, LastAddedAsset, PendingTradeSeed } from '../state/types'
import { buildGazetteer, normalize, resolvePlayer, type Resolution } from './gazetteer'
import {
  parseMessage,
  type AssetPhrase,
  type MentionPhrase,
  type ParsedIntent,
  type PickPhrase,
} from './nlu'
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
  '  just type a player or team name — e.g. "jordan poole" or "celtics" — to view it',
  '  "trade" — opens the trade machine; then "<player> and <player>" builds the trade',
  '  "trade <player> and a 2027 first to <team> for <player>" — a whole trade in one message',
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

// After a view navigates the real site away from the trade builder, remind the user the
// draft is safe (the builder rebuilds from the chat draft on the next trade action).
function noteBuilderLeft(dispatch: Dispatch<AppEvent>, state: AppState, navigated: boolean): void {
  if (navigated && state.tradeDraft) {
    bot(dispatch, 'Note: the site left the trade builder — it rebuilds on your next trade action.')
  }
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

// All tradable picks owned by either trade team that match a pick phrase (owner/year/round).
function filterPickCandidates(
  state: AppState,
  teamA: Team,
  teamB: Team,
  pick: PickPhrase,
): AppState['draftPicks'] {
  const owner = pick.team.status === 'found' ? pick.team.entity : null
  return state.draftPicks.filter(
    (p) =>
      p.isTradable &&
      (p.currentTeamId === teamA.id || p.currentTeamId === teamB.id) &&
      (owner ? p.currentTeamId === owner.id : true) &&
      (pick.year ? p.year === pick.year : true) &&
      (pick.round ? p.round === pick.round : true),
  )
}

async function handleAddPick(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  draft: TradeDraft,
  pick: PickPhrase,
): Promise<void> {
  const [teamA, teamB] = sideTeams(state, draft)
  const candidates = filterPickCandidates(state, teamA, teamB, pick)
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
  await revalidate(dispatch, withAssetAdded(draft, from.id, 'pick', chosen.id))
}

// Removal counterpart of handleAddPick — remove_asset never had a pick path before (only
// findAssetInDraft/players), so this mirrors the same candidate-filtering shape, restricted
// to picks that are actually IN the draft (not just tradable/owned).
async function handleRemovePick(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  draft: TradeDraft,
  pick: PickPhrase,
): Promise<void> {
  const [teamA, teamB] = sideTeams(state, draft)
  const inDraft = new Set([...draft.sides[0].picksOut, ...draft.sides[1].picksOut])
  const candidates = filterPickCandidates(state, teamA, teamB, pick).filter((p) => inDraft.has(p.id))
  if (candidates.length === 0) {
    bot(dispatch, 'No pick matching that description is currently in the trade.')
    return
  }
  if (candidates.length > 1) {
    const list = candidates
      .slice(0, 6)
      .map((p) => `  ${p.currentTeamName} ${templates.pickLabel(p)}`)
      .join('\n')
    bot(dispatch, `Which pick exactly? Matching picks in the trade:\n${list}\nInclude the team, year and round.`)
    return
  }
  const chosen = candidates[0]
  const fromTeamId = draft.sides[0].picksOut.includes(chosen.id) ? draft.sides[0].teamId : draft.sides[1].teamId
  actions.removeAssetFromTrade(
    dispatch,
    fromTeamId,
    { type: 'pick', id: chosen.id, label: `${chosen.currentTeamName} ${templates.pickLabel(chosen)}` },
    'chat',
  )
  await revalidate(dispatch, withAssetRemoved(draft, fromTeamId, 'pick', chosen.id))
}

// One-message full-trade proposal. Resolution is ALL-OR-NOTHING: if any team, player, or
// pick fails to resolve uniquely, nothing is dispatched and ONE clarification message lists
// every failing phrase — a half-understood trade is never applied (never guess, decision #8).
// Routing is fact-based: each asset lands on the side of the team that actually owns it.
async function handleProposeTrade(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  parsed: Extract<ParsedIntent, { intent: 'propose_trade' }>,
  text: string,
): Promise<void> {
  if (state.tradeDraft) {
    bot(dispatch, 'A trade is already in progress — "clear the trade" first to start a new one.')
    return
  }
  const report = newReport()
  const namedTeams = resolveNamedTeams([parsed.teamA, parsed.teamB], report)
  const { players, pickPhrases } = resolveAssetPhrases(
    [...parsed.outAssets, ...parsed.inAssets],
    report,
  )

  // Side A is the named sending team when given, else the first out-asset's owner.
  const firstOut = parsed.outAssets
    .map((a) => (a.kind === 'player' && a.player.status === 'found' ? a.player.entity : null))
    .find((p): p is Player => p !== null)
  const sideATeamId =
    parsed.teamA?.status === 'found' ? parsed.teamA.entity.id : (firstOut?.teamId ?? null)
  const sideBTeamId = parsed.teamB?.status === 'found' ? parsed.teamB.entity.id : null

  const pair = inferTeamPair(state, namedTeams, players, sideATeamId, sideBTeamId, report)
  const picks = pair ? resolvePickAssets(state, pair, pickPhrases, report) : []

  if (report.problems.length > 0 || !pair) {
    reportOrSuggest(
      dispatch,
      report,
      () => {
        let corrected = normalize(text.replace(/,/g, ' and '))
        for (const fix of report.fixes) corrected = corrected.replace(fix.raw, fix.full)
        return corrected
      },
      'Nothing was applied — adjust and resend the whole trade.',
    )
    return
  }

  const { sides, summary } = buildSidesAndSummary(state, pair, players, picks)
  await dispatchProposal(dispatch, pair, sides, summary)
}

// --- Shared resolution core: used by propose_trade sentences AND bare entity mentions. ---

// Phrases with exactly ONE plausible candidate are auto-correctable: if every problem is
// like that, we offer one combined "did you mean …?" instead of a per-phrase list.
interface ResolutionReport {
  problems: string[]
  fixes: { raw: string; full: string }[]
  unfixable: boolean
}

function newReport(): ResolutionReport {
  return { problems: [], fixes: [], unfixable: false }
}

// Named teams (either may be absent — then inferred from asset ownership).
function resolveNamedTeams(
  resolutions: (Resolution<Team> | null)[],
  report: ResolutionReport,
): Team[] {
  const teams: Team[] = []
  for (const res of resolutions) {
    if (!res) continue
    if (res.status === 'found') teams.push(res.entity)
    else if (res.status === 'ambiguous') {
      report.problems.push(
        `more than one team matches — did you mean: ${res.candidates.map(templates.teamLabel).join(', ')}?`,
      )
      report.unfixable = true
    } else if (res.suggestions.length > 0) {
      report.problems.push(
        `I couldn't identify one of the teams — did you mean ${res.suggestions.map(templates.teamLabel).join(' or ')}?`,
      )
      report.unfixable = true
    } else {
      report.problems.push("I couldn't identify one of the teams.")
      report.unfixable = true
    }
  }
  return teams
}

// Players/picks: every phrase must resolve uniquely to a tradable (non-free-agent) player
// or be a pick phrase (resolved later against the team pair).
function resolveAssetPhrases(
  assets: AssetPhrase[],
  report: ResolutionReport,
): { players: Player[]; pickPhrases: { raw: string; pick: PickPhrase }[] } {
  const players: Player[] = []
  const pickPhrases: { raw: string; pick: PickPhrase }[] = []
  for (const asset of assets) {
    if (asset.kind === 'pick') {
      pickPhrases.push(asset)
      continue
    }
    const r = asset.player
    if (r.status === 'found') {
      if (r.entity.signingStatus === 'free-agent') {
        report.problems.push(`${r.entity.name} is a free agent — free agents can't be traded.`)
        report.unfixable = true
      } else players.push(r.entity)
    } else if (r.status === 'ambiguous') {
      report.problems.push(
        `"${asset.raw}" matches several players: ${r.candidates.map((p) => p.name).join(', ')} — use the full name.`,
      )
      report.unfixable = true
    } else if (r.suggestions.length === 1) {
      report.problems.push(`"${asset.raw}" — did you mean ${r.suggestions[0].name}?`)
      report.fixes.push({ raw: asset.raw, full: r.suggestions[0].name })
    } else if (r.suggestions.length > 1) {
      report.problems.push(
        `"${asset.raw}" — did you mean ${r.suggestions.map((p) => p.name).join(' or ')}?`,
      )
      report.unfixable = true
    } else {
      report.problems.push(`"${asset.raw}" — I couldn't find a player by that name.`)
      report.unfixable = true
    }
  }
  return { players, pickPhrases }
}

// The named teams plus the resolved players' owners must come out to exactly two teams.
// Skipped entirely (returns null, no extra problems) when resolution already failed.
function inferTeamPair(
  state: AppState,
  namedTeams: Team[],
  players: Player[],
  sideATeamId: number | null,
  sideBTeamId: number | null,
  report: ResolutionReport,
): [Team, Team] | null {
  const involved = new Map<number, Team>()
  for (const t of namedTeams) involved.set(t.id, t)
  for (const player of players) {
    const owner = state.teams.find((t) => t.id === player.teamId)
    if (owner) involved.set(owner.id, owner)
  }
  if (report.problems.length > 0) return null
  if (involved.size === 2) {
    const [x, y] = [...involved.values()]
    const aId = sideATeamId ?? (sideBTeamId === x.id ? y.id : x.id)
    return aId === x.id ? [x, y] : [y, x]
  }
  if (involved.size < 2) {
    report.problems.push(
      "I couldn't tell which two teams are trading — name both teams, or include a player from each side.",
    )
  } else {
    report.problems.push(
      `that involves ${involved.size} teams (${[...involved.values()].map(templates.teamLabel).join(', ')}) — I can only build two-team trades.`,
    )
  }
  return null
}

// Picks resolve against the two teams' owned tradable picks (same rules as handleAddPick).
function resolvePickAssets(
  state: AppState,
  pair: [Team, Team],
  pickPhrases: { raw: string; pick: PickPhrase }[],
  report: ResolutionReport,
): { id: number; currentTeamId: number }[] {
  const resolved: { id: number; currentTeamId: number }[] = []
  for (const { raw, pick } of pickPhrases) {
    const candidates = filterPickCandidates(state, pair[0], pair[1], pick)
    if (candidates.length === 1) resolved.push(candidates[0])
    else if (candidates.length === 0)
      report.problems.push(`"${raw}" — neither team owns a tradable pick matching that description.`)
    else
      report.problems.push(
        `"${raw}" matches several picks: ${candidates
          .slice(0, 6)
          .map((p) => `${p.currentTeamName} ${templates.pickLabel(p)}`)
          .join(', ')} — include the team, year and round.`,
      )
  }
  return resolved
}

function buildSidesAndSummary(
  state: AppState,
  pair: [Team, Team],
  players: Player[],
  picks: { id: number; currentTeamId: number }[],
): { sides: TradeDraft['sides']; summary: string } {
  const [a, b] = pair
  const sides: TradeDraft['sides'] = [
    { teamId: a.id, playersOut: [], picksOut: [] },
    { teamId: b.id, playersOut: [], picksOut: [] },
  ]
  for (const player of players) {
    const side = sides[player.teamId === a.id ? 0 : 1]
    if (!side.playersOut.includes(player.id)) side.playersOut.push(player.id)
  }
  for (const pick of picks) {
    const side = sides[pick.currentTeamId === a.id ? 0 : 1]
    if (!side.picksOut.includes(pick.id)) side.picksOut.push(pick.id)
  }
  const describeSide = (side: TradeDraft['sides'][number], team: Team) => {
    const names = [
      ...side.playersOut.map((id) => state.players.find((p) => p.id === id)?.name ?? `player #${id}`),
      ...side.picksOut.map(pickNameLookup(state)),
    ]
    return names.length > 0 ? `${templates.teamLabel(team)} send ${names.join(', ')}` : null
  }
  const summary = [describeSide(sides[0], a), describeSide(sides[1], b)]
    .filter((s): s is string => s !== null)
    .join('; ')
  return { sides, summary }
}

async function dispatchProposal(
  dispatch: Dispatch<AppEvent>,
  pair: [Team, Team],
  sides: TradeDraft['sides'],
  summary: string,
): Promise<void> {
  actions.proposeTrade(dispatch, { teamA: pair[0], teamB: pair[1], sides, summary }, 'chat')
  // Mirror the site's own auto-validate so the commit gate works without an extra turn.
  await actions.validateTradeDraft(dispatch, { sides, lastValidation: null }, 'chat')
}

// Locally-computed resulting sides after one asset change (mirrors updateSide's map +
// set-union/filter in appReducer.tsx) — lets every mutation revalidate immediately, the same
// recipe dispatchProposal already uses for full proposals (Req 3: live validity).
function withAssetAdded(
  draft: TradeDraft,
  fromTeamId: number,
  kind: 'player' | 'pick',
  id: number,
): TradeDraft['sides'] {
  return draft.sides.map((s) =>
    s.teamId !== fromTeamId
      ? s
      : kind === 'player'
        ? { ...s, playersOut: [...new Set([...s.playersOut, id])] }
        : { ...s, picksOut: [...new Set([...s.picksOut, id])] },
  ) as TradeDraft['sides']
}

function withAssetRemoved(
  draft: TradeDraft,
  fromTeamId: number,
  kind: 'player' | 'pick',
  id: number,
): TradeDraft['sides'] {
  return draft.sides.map((s) =>
    s.teamId !== fromTeamId
      ? s
      : kind === 'player'
        ? { ...s, playersOut: s.playersOut.filter((x) => x !== id) }
        : { ...s, picksOut: s.picksOut.filter((x) => x !== id) },
  ) as TradeDraft['sides']
}

async function revalidate(dispatch: Dispatch<AppEvent>, sides: TradeDraft['sides']): Promise<void> {
  await actions.validateTradeDraft(dispatch, { sides, lastValidation: null }, 'chat')
}

// Every problem has exactly one plausible fix → offer the corrected sentence whole,
// acceptable with a plain "yes". Still a clarification, never an applied guess.
function reportOrSuggest(
  dispatch: Dispatch<AppEvent>,
  report: ResolutionReport,
  buildCorrected: () => string | null,
  closing: string,
): void {
  if (!report.unfixable && report.fixes.length > 0) {
    const corrected = buildCorrected()
    if (corrected) {
      bot(dispatch, `Did you mean: "${corrected}"? Reply "yes" to use it, or resend with full names.`)
      dispatch({ type: 'SUGGESTION_OFFERED', corrected })
      return
    }
  }
  bot(
    dispatch,
    ["I couldn't build that trade:", ...report.problems.map((p) => `  • ${p}`), closing].join('\n'),
  )
}

// The chat is "in a trade conversation" — bare names then mean trade assets, not views.
function tradeContextActive(state: AppState): boolean {
  return state.chatFocus === 'trade' || state.tradeDraft !== null
}

// Bare "trade": open the site's trade machine and enter trade context.
async function handleOpenTrade(dispatch: Dispatch<AppEvent>, state: AppState): Promise<void> {
  if (state.chatFocus !== 'trade') actions.openTradeMachine(dispatch, 'chat')
  if (state.tradeDraft) {
    await showTradeDraft(dispatch, state, state.tradeDraft)
    return
  }
  await actions.viewTradeMachineOnSite(dispatch)
  bot(
    dispatch,
    'The trade machine is open — name two teams ("Celtics and Lakers") or players ' +
      '("Poole and Jokic") to start building. "who is <player>" still shows player info.',
  )
}

// Renders a resolved two-sided trade as a canonical sentence that re-parses deterministically
// through the propose_trade grammar — used for "did you mean …?" offers, never applied.
function renderTradeSentence(state: AppState, sides: TradeDraft['sides']): string {
  const part = (side: TradeDraft['sides'][number]) =>
    [
      ...side.playersOut.map((id) => state.players.find((p) => p.id === id)?.name ?? `player #${id}`),
      ...side.picksOut.map((id) => {
        const pick = state.draftPicks.find((p) => p.id === id)!
        return `the ${pick.currentTeamName} ${pick.year} ${pick.round === 1 ? 'first' : 'second'} round pick`
      }),
    ].join(' and ')
  return `trade ${part(sides[0])} for ${part(sides[1])}`
}

// Bare entity mention — meaning follows the conversation:
//   no trade context → view request (player card / team roster), suggestions for near-misses;
//   trade context, no draft → the named assets BECOME the trade (teams inferred, atomic);
//   trade context, draft open → add each named asset to it (multi-turn add semantics).
async function handleEntityMention(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  phrases: MentionPhrase[],
): Promise<void> {
  const teamPhrases = phrases.filter(
    (p): p is Extract<MentionPhrase, { kind: 'team' }> => p.kind === 'team',
  )
  const assetPhrases = phrases.filter((p): p is AssetPhrase => p.kind !== 'team')

  if (tradeContextActive(state)) {
    // Req 1: a single, cleanly-resolved bare player name is ambiguous ("add to the trade" vs.
    // "just show me their info") — ask explicitly instead of guessing or silently adding.
    // Takes priority even over a pending trade seed: naming a different single player before
    // finishing re-runs this same ask, replacing (not layering on) the old seed.
    if (
      teamPhrases.length === 0 &&
      assetPhrases.length === 1 &&
      assetPhrases[0].kind === 'player' &&
      assetPhrases[0].player.status === 'found'
    ) {
      const player = assetPhrases[0].player.entity
      if (state.pendingTradeSeed) dispatch({ type: 'TRADE_SEED_CLEARED' })
      dispatch({ type: 'PLAYER_MENTIONED', player })
      dispatch({ type: 'INTENT_CHOICE_OFFERED', choice: { player, raw: assetPhrases[0].raw } })
      bot(
        dispatch,
        `Did you want to trade for/add ${player.name}, or see their info? Reply "trade" or "info".`,
      )
      return
    }

    if (state.pendingTradeSeed) {
      await handleTradeSeedFollowUp(dispatch, state, state.pendingTradeSeed, teamPhrases, assetPhrases)
      return
    }

    if (teamPhrases.length > 0 && assetPhrases.length > 0) {
      bot(
        dispatch,
        'I see both teams and players in that — name two teams to set up the trade, or just the players/picks.',
      )
      return
    }
    if (teamPhrases.length > 0) {
      if (state.tradeDraft) {
        const [a, b] = sideTeams(state, state.tradeDraft)
        bot(
          dispatch,
          `This trade is between the ${templates.teamLabel(a)} and the ${templates.teamLabel(b)} — name players or picks to add, or "clear the trade" to switch teams.`,
        )
        return
      }
      const report = newReport()
      const named = resolveNamedTeams(teamPhrases.map((t) => t.team), report)
      const distinct = [...new Map(named.map((t) => [t.id, t])).values()]
      if (report.problems.length === 0 && distinct.length === 2) {
        actions.startTrade(dispatch, distinct[0], distinct[1], 'chat')
        return
      }
      bot(
        dispatch,
        report.problems.length > 0
          ? `I couldn't read the teams: ${report.problems.join(' ')}`
          : 'Which two teams? E.g. "Celtics and Lakers".',
      )
      return
    }

    if (state.tradeDraft) {
      // Req 2: two-or-more players that all resolve cleanly and belong to NEITHER current
      // side read as "actually, new trade" — clear and rebuild instead of just adding. If
      // even one named player already belongs to a current side, this falls through to the
      // ordinary per-asset add loop below (that reads as "add to the current trade").
      const currentTeamIds = new Set(state.tradeDraft.sides.map((s) => s.teamId))
      const playerAssetPhrases = assetPhrases.filter((a) => a.kind === 'player')
      const cleanForeignPlayers = playerAssetPhrases
        .map((a) => (a.kind === 'player' && a.player.status === 'found' ? a.player.entity : null))
        .filter((p): p is Player => p !== null && !currentTeamIds.has(p.teamId))
      if (playerAssetPhrases.length >= 2 && cleanForeignPlayers.length === playerAssetPhrases.length) {
        actions.clearTrade(dispatch, 'chat')
        bot(dispatch, 'Starting a new trade — the previous one is cleared.')
        await proposeFromAssetPhrases(dispatch, state, assetPhrases, phrases)
        return
      }

      // Appending to a visible draft: per-asset, like the multi-turn add flow (each add is
      // narrated and reversible; failures clarify without blocking the other assets).
      for (const asset of assetPhrases) {
        if (asset.kind === 'pick') {
          await handleAddPick(dispatch, state, state.tradeDraft, asset.pick)
          continue
        }
        const player = resolveOrClarify(dispatch, asset.player, 'player', (p) => p.name)
        if (player) await addPlayerToDraft(dispatch, state, state.tradeDraft, player)
      }
      return
    }

    // No draft yet: the named assets become the trade — all-or-nothing, teams inferred.
    await proposeFromAssetPhrases(dispatch, state, assetPhrases, phrases)
    return
  }

  // --- No trade context: views ---
  if (phrases.length === 1) {
    const only = phrases[0]
    if (only.kind === 'team') {
      const team = resolveOrClarify(dispatch, only.team, 'team', templates.teamLabel)
      if (team) await showTeamResolved(dispatch, state, team)
      return
    }
    if (only.kind === 'pick') {
      bot(dispatch, 'Picks are trade assets — say "trade" to open the trade machine first.')
      return
    }
    const r = only.player
    if (r.status === 'found') {
      await showPlayerResolved(dispatch, state, r.entity)
      return
    }
    if (r.status === 'none' && r.suggestions.length === 1) {
      const name = r.suggestions[0].name
      bot(dispatch, `I couldn't confidently identify that player — did you mean ${name}? Reply "yes" to view them.`)
      dispatch({ type: 'SUGGESTION_OFFERED', corrected: name })
      return
    }
    resolveOrClarify(dispatch, r, 'player', (p) => p.name) // ambiguous / multi-suggestion paths
    return
  }

  if (assetPhrases.length === 0) {
    // Teams only: exactly two → offer to start the trade (a suggestion, never applied).
    const found = teamPhrases
      .map((t) => t.team)
      .filter((t): t is Extract<Resolution<Team>, { status: 'found' }> => t.status === 'found')
      .map((t) => t.entity)
    if (teamPhrases.length === 2 && found.length === 2 && found[0].id !== found[1].id) {
      const corrected = `start a trade between the ${templates.teamLabel(found[0])} and the ${templates.teamLabel(found[1])}`
      bot(dispatch, `Did you mean: "${corrected}"? Reply "yes" to start it.`)
      dispatch({ type: 'SUGGESTION_OFFERED', corrected })
      return
    }
    bot(dispatch, 'Which two teams? E.g. "start a trade between the Celtics and the Lakers".')
    return
  }
  if (teamPhrases.length > 0) {
    bot(
      dispatch,
      'I see both a team and players in that — say "start a trade between <team> and <team>", or name just the players/picks.',
    )
    return
  }

  // Several players/picks with no trade context: read it as a trade idea, but only OFFER it.
  // Single-candidate near-misses fold into the offered sentence (never applied directly).
  const forSentence: Player[] = []
  const pickList: { raw: string; pick: PickPhrase }[] = []
  const hardProblems: string[] = []
  for (const asset of assetPhrases) {
    if (asset.kind === 'pick') {
      pickList.push(asset)
      continue
    }
    const r = asset.player
    if (r.status === 'found') {
      if (r.entity.signingStatus === 'free-agent')
        hardProblems.push(`${r.entity.name} is a free agent — free agents can't be traded.`)
      else forSentence.push(r.entity)
    } else if (r.status === 'none' && r.suggestions.length === 1) forSentence.push(r.suggestions[0])
    else if (r.status === 'ambiguous')
      hardProblems.push(
        `"${asset.raw}" matches several players: ${r.candidates.map((p) => p.name).join(', ')} — use the full name.`,
      )
    else hardProblems.push(`"${asset.raw}" — I couldn't find a player by that name.`)
  }
  const report = newReport()
  const pair =
    hardProblems.length === 0
      ? inferTeamPair(state, [], forSentence, forSentence[0]?.teamId ?? null, null, report)
      : null
  const picks = pair ? resolvePickAssets(state, pair, pickList, report) : []
  if (hardProblems.length > 0 || report.problems.length > 0 || !pair) {
    bot(
      dispatch,
      [
        "I couldn't read that as a trade:",
        ...[...hardProblems, ...report.problems].map((p) => `  • ${p}`),
        'Nothing was applied.',
      ].join('\n'),
    )
    return
  }
  const { sides } = buildSidesAndSummary(state, pair, forSentence, picks)
  const corrected = renderTradeSentence(state, sides)
  bot(dispatch, `Did you mean: "${corrected}"? Reply "yes" to build it in the trade machine.`)
  dispatch({ type: 'SUGGESTION_OFFERED', corrected })
}

// Builds a brand-new trade from a bare-mention asset list — same all-or-nothing, team-
// inference logic used whether there was no draft yet (Req 1's fallthrough) or a foreign
// pair of names just cleared one (Req 2). Shared so the resolution logic is never duplicated.
async function proposeFromAssetPhrases(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  assetPhrases: AssetPhrase[],
  rawPhrasesForCorrection: MentionPhrase[],
): Promise<void> {
  const report = newReport()
  const { players, pickPhrases } = resolveAssetPhrases(assetPhrases, report)
  const pair = inferTeamPair(state, [], players, players[0]?.teamId ?? null, null, report)
  const picks = pair ? resolvePickAssets(state, pair, pickPhrases, report) : []
  if (report.problems.length > 0 || !pair) {
    reportOrSuggest(
      dispatch,
      report,
      () => {
        // fixes are bare names — the corrected message is just the fixed name list
        let corrected = rawPhrasesForCorrection.map((p) => p.raw).join(' and ')
        for (const fix of report.fixes) corrected = corrected.replace(fix.raw, fix.full)
        return corrected
      },
      'Nothing was applied — adjust and resend the players/picks.',
    )
    return
  }
  const { sides, summary } = buildSidesAndSummary(state, pair, players, picks)
  await dispatchProposal(dispatch, pair, sides, summary)
}

// The next message after a trade seed narrates "who's on the other side?" — a resolvable
// team or player completes the real two-sided trade, side A pre-seeded with the seed's team
// and player already in playersOut.
async function handleTradeSeedFollowUp(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  seed: PendingTradeSeed,
  teamPhrases: Extract<MentionPhrase, { kind: 'team' }>[],
  assetPhrases: AssetPhrase[],
): Promise<void> {
  const report = newReport()
  const namedTeams = resolveNamedTeams(teamPhrases.map((t) => t.team), report)
  const { players, pickPhrases } = resolveAssetPhrases(assetPhrases, report)
  const pair = inferTeamPair(state, namedTeams, [...players, seed.player], seed.teamId, null, report)
  const picks = pair ? resolvePickAssets(state, pair, pickPhrases, report) : []
  if (report.problems.length > 0 || !pair) {
    bot(
      dispatch,
      report.problems.length > 0
        ? `I couldn't tell who's on the other side: ${report.problems.join(' ')}`
        : "Who's on the other side? Name a team or a player.",
    )
    return
  }
  const { sides, summary } = buildSidesAndSummary(state, pair, [...players, seed.player], picks)
  await dispatchProposal(dispatch, pair, sides, summary)
}

// --- Reusable intent bodies (shared by keyworded intents and bare entity mentions) ---

async function showTeamResolved(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  team: Team,
): Promise<void> {
  actions.selectTeam(dispatch, team, 'chat') // syncs the main UI to the same team
  const roster = state.players.filter((p) => p.teamId === team.id)
  bot(dispatch, templates.roster(team, roster))
  const probes = roster.slice(0, 3).map((p) => p.name)
  noteBuilderLeft(dispatch, state, await actions.viewTeamOnSite(dispatch, team, probes))
}

async function showPlayerResolved(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  player: Player,
): Promise<void> {
  bot(dispatch, templates.playerCard(player))
  dispatch({ type: 'PLAYER_MENTIONED', player })
  noteBuilderLeft(dispatch, state, await actions.viewPlayerOnSite(dispatch, player.name))
}

async function showTradeDraft(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  draft: TradeDraft,
): Promise<void> {
  bot(
    dispatch,
    templates.tradeSummary(
      draft,
      (id) => templates.teamLabel(state.teams.find((t) => t.id === id)!),
      (id) => state.players.find((p) => p.id === id)?.name ?? `player #${id}`,
      pickNameLookup(state),
    ),
  )
  // Also bring the real builder back on screen with this draft projected into it.
  await actions.viewTradeOnSite(dispatch, draft, {
    players: state.players,
    draftPicks: state.draftPicks,
    teams: state.teams,
  })
}

// Ownership-checked add of a resolved player into an existing draft.
async function addPlayerToDraft(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  draft: TradeDraft,
  player: Player,
): Promise<void> {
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
  dispatch({ type: 'PLAYER_MENTIONED', player })
  await revalidate(dispatch, withAssetAdded(draft, from.id, 'player', player.id))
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

// Removes a resolved player already confirmed to be in the draft, then revalidates (Req 3).
async function removePlayerFromDraft(
  dispatch: Dispatch<AppEvent>,
  draft: TradeDraft,
  fromTeamId: number,
  player: Player,
): Promise<void> {
  actions.removeAssetFromTrade(dispatch, fromTeamId, { type: 'player', id: player.id, label: player.name }, 'chat')
  await revalidate(dispatch, withAssetRemoved(draft, fromTeamId, 'player', player.id))
}

// Removes the exact LastAddedAsset (used by plain "undo"/"remove that" and by corrections),
// which may be a player or a pick.
async function removeLastAddedAsset(
  dispatch: Dispatch<AppEvent>,
  draft: TradeDraft,
  last: LastAddedAsset,
): Promise<void> {
  actions.removeAssetFromTrade(dispatch, last.fromTeamId, last.asset, 'chat')
  await revalidate(dispatch, withAssetRemoved(draft, last.fromTeamId, last.asset.type, last.asset.id))
}

function pickNameLookup(state: AppState): (id: number) => string {
  return (id) => {
    const pick = state.draftPicks.find((p) => p.id === id)
    return pick ? `${pick.currentTeamName} ${templates.pickLabel(pick)}` : `pick #${id}`
  }
}

// Resolution of Req 1's "trade or info?" ask when the reply picks "trade".
async function resolveIntentChoiceAsTrade(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  player: Player,
): Promise<void> {
  if (state.tradeDraft) {
    await addPlayerToDraft(dispatch, state, state.tradeDraft, player)
    return
  }
  const team = state.teams.find((t) => t.id === player.teamId)
  if (!team) {
    bot(dispatch, `I couldn't find ${player.name}'s team.`)
    return
  }
  actions.startTradeSeed(dispatch, team, player, 'chat')
}

// --- Req 4: bounded conversational memory (pronoun refs, plain undo, one-message corrections) ---

const PRONOUN_WORDS = ['him', 'her', 'them']
const DEICTIC_PLAYER_PHRASES = ['that player', 'the player']
const UNDO_PHRASES = ['undo', 'undo that', 'remove that', 'never mind', 'never mind that']
const CORRECTION_PREFIXES = [/^no,?\s+/i, /^actually,?\s+/i, /^wait,?\s+/i]

function mentionsPronoun(text: string): boolean {
  const norm = normalize(text)
  const tokens = norm.split(' ')
  return PRONOUN_WORDS.some((w) => tokens.includes(w)) || DEICTIC_PLAYER_PHRASES.some((p) => norm.includes(p))
}

function mentionsUndo(text: string): boolean {
  return UNDO_PHRASES.includes(normalize(text))
}

// Strips a leading "no,"/"actually"/"wait," — returns null if the text doesn't start with one.
function stripCorrectionPrefix(text: string): string | null {
  for (const re of CORRECTION_PREFIXES) {
    if (re.test(text)) return text.replace(re, '')
  }
  return null
}

// "remove him"/"add her" when the parsed player didn't resolve: falls back to the most
// recently mentioned player instead of asking, but only inside an active trade conversation
// and only when nothing else plausible was found (never overrides a real candidate/suggestion).
function resolvePronounFallback(
  state: AppState,
  playerRes: Resolution<Player>,
  text: string,
): Player | null {
  if (
    tradeContextActive(state) &&
    playerRes.status === 'none' &&
    playerRes.suggestions.length === 0 &&
    mentionsPronoun(text)
  ) {
    return state.lastMentionedPlayer
  }
  return null
}

// "no, I meant X" / "actually X": removes the most recently added player and adds the named
// replacement in its place — scoped to the single most recent add (not older turns, not picks).
async function applyCorrection(
  dispatch: Dispatch<AppEvent>,
  state: AppState,
  draft: TradeDraft,
  last: LastAddedAsset,
  replacement: Player,
): Promise<void> {
  const [teamA, teamB] = sideTeams(state, draft)
  if (replacement.teamId !== teamA.id && replacement.teamId !== teamB.id) {
    bot(
      dispatch,
      `${replacement.name} plays for the ${replacement.teamName}, which isn't part of this trade ` +
        `(${templates.teamLabel(teamA)} ↔ ${templates.teamLabel(teamB)}).`,
    )
    return
  }
  actions.removeAssetFromTrade(dispatch, last.fromTeamId, last.asset, 'chat')
  const from = replacement.teamId === teamA.id ? teamA : teamB
  const to = from.id === teamA.id ? teamB : teamA
  actions.addPlayerToTrade(dispatch, replacement, from, to, 'chat')
  dispatch({ type: 'PLAYER_MENTIONED', player: replacement })
  const afterRemoval = withAssetRemoved(draft, last.fromTeamId, last.asset.type, last.asset.id)
  const afterAdd = withAssetAdded({ ...draft, sides: afterRemoval }, from.id, 'player', replacement.id)
  await revalidate(dispatch, afterAdd)
  bot(dispatch, `Got it — swapped ${last.asset.label} for ${replacement.name}.`)
}

const AFFIRMATIONS = ['yes', 'yep', 'yeah', 'y', 'ok', 'okay', 'sure', 'correct', 'right']
const INFO_WORDS = ['info', 'view', 'card', 'who', 'about']
const TRADE_WORDS = ['trade', 'add']

export async function handleUserMessage(
  text: string,
  state: AppState,
  dispatch: Dispatch<AppEvent>,
): Promise<void> {
  dispatch({ type: 'USER_MESSAGE', text })

  // Req 1's "trade or info?" ask is consumed by exactly one reply — same "any other reply
  // discards it" convention as pendingSuggestion below.
  if (state.pendingIntentChoice) {
    const choice = state.pendingIntentChoice
    dispatch({ type: 'INTENT_CHOICE_CLEARED' })
    const reply = normalize(text)
    if (INFO_WORDS.includes(reply)) {
      await showPlayerResolved(dispatch, { ...state, pendingIntentChoice: null }, choice.player)
      return
    }
    if (TRADE_WORDS.includes(reply) || AFFIRMATIONS.includes(reply)) {
      await resolveIntentChoiceAsTrade(dispatch, { ...state, pendingIntentChoice: null }, choice.player)
      return
    }
    await processMessage(text, { ...state, pendingIntentChoice: null }, dispatch)
    return
  }

  // An outstanding "did you mean …?" is consumed by exactly one reply: "yes" runs the
  // corrected sentence; anything else discards the offer and is processed normally.
  if (state.pendingSuggestion) {
    const corrected = state.pendingSuggestion
    dispatch({ type: 'SUGGESTION_CLEARED' })
    if (AFFIRMATIONS.includes(normalize(text))) {
      bot(dispatch, `Okay — using: "${corrected}"`)
      await processMessage(corrected, { ...state, pendingSuggestion: null }, dispatch)
      return
    }
  }
  await processMessage(text, state, dispatch)
}

async function processMessage(
  text: string,
  state: AppState,
  dispatch: Dispatch<AppEvent>,
): Promise<void> {
  const gazetteer = buildGazetteer(state.players, state.teams)

  // Req 4(c): "no, I meant X" / "actually X" corrects the most recently added player —
  // detected before normal parsing since it isn't trade-verb grammar.
  if (state.tradeDraft && state.lastAddedAsset?.asset.type === 'player') {
    const remainder = stripCorrectionPrefix(text)
    if (remainder !== null) {
      const res = resolvePlayer(gazetteer, remainder)
      if (res.status === 'found') {
        await applyCorrection(dispatch, state, state.tradeDraft, state.lastAddedAsset, res.entity)
        return
      }
    }
  }

  // Req 4(b): a bare "undo"/"remove that"/"never mind" that has no trade verb of its own —
  // "remove him"/"remove that player" still go through the remove_asset case below, since
  // they carry the "remove" keyword nlu.ts already recognizes.
  if (state.tradeDraft && state.lastAddedAsset && mentionsUndo(text)) {
    await removeLastAddedAsset(dispatch, state.tradeDraft, state.lastAddedAsset)
    return
  }

  const parsed = parseMessage(text, gazetteer)

  switch (parsed.intent) {
    case 'help':
      bot(dispatch, HELP_TEXT)
      return

    case 'show_teams': {
      bot(dispatch, templates.teamsList(state.teams))
      noteBuilderLeft(dispatch, state, await actions.viewTeamsOnSite(dispatch))
      return
    }

    case 'show_team': {
      const team = resolveOrClarify(dispatch, parsed.team, 'team', templates.teamLabel)
      if (!team) return
      await showTeamResolved(dispatch, state, team)
      return
    }

    case 'show_players': {
      if (parsed.freeAgentsOnly) {
        bot(dispatch, templates.freeAgents(state.players))
      } else {
        bot(
          dispatch,
          `There are ${state.players.length} players in the league — too many to list here. ` +
            'Ask for a team\'s roster (e.g. "Boston roster") or "show free agents".',
        )
      }
      noteBuilderLeft(dispatch, state, await actions.viewPlayersOnSite(dispatch, parsed.freeAgentsOnly))
      return
    }

    case 'show_player': {
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      await showPlayerResolved(dispatch, state, player)
      return
    }

    case 'show_salary_cap': {
      if (state.salaryCap) bot(dispatch, templates.salaryCap(state.salaryCap))
      else bot(dispatch, "The cap sheet hasn't loaded yet — try again in a moment.")
      noteBuilderLeft(dispatch, state, await actions.viewSalaryCapOnSite(dispatch))
      return
    }

    case 'show_contract_options': {
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      const options = await actions.fetchContractOptions(dispatch, player)
      if (!options) return
      bot(dispatch, templates.contractOptions(options))
      // The site's player popup shows the live contract schedule too.
      noteBuilderLeft(dispatch, state, await actions.viewPlayerOnSite(dispatch, player.name))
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

    case 'propose_trade':
      await handleProposeTrade(dispatch, state, parsed, text)
      return

    case 'add_asset': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      if (parsed.pick) {
        await handleAddPick(dispatch, state, draft, parsed.pick)
        return
      }
      const pronoun = resolvePronounFallback(state, parsed.player, text)
      const player = pronoun ?? resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      await addPlayerToDraft(dispatch, state, draft, player)
      return
    }

    case 'remove_asset': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      if (parsed.pick) {
        await handleRemovePick(dispatch, state, draft, parsed.pick)
        return
      }
      // Req 4(a)/(b): "remove him"/"remove that player" fall back to the last-mentioned
      // player; a plain "remove that" (no name at all) falls back to the last added asset.
      if (parsed.player.status === 'none' && parsed.player.suggestions.length === 0) {
        const pronoun = resolvePronounFallback(state, parsed.player, text)
        if (pronoun) {
          const location = findAssetInDraft(draft, pronoun.id)
          if (!location) {
            bot(dispatch, `${pronoun.name} isn't in the current trade.`)
            return
          }
          await removePlayerFromDraft(dispatch, draft, location.fromTeamId, pronoun)
          return
        }
        if (mentionsUndo(text) && state.lastAddedAsset) {
          await removeLastAddedAsset(dispatch, draft, state.lastAddedAsset)
          return
        }
      }
      const player = resolveOrClarify(dispatch, parsed.player, 'player', (p) => p.name)
      if (!player) return
      const location = findAssetInDraft(draft, player.id)
      if (!location) {
        bot(dispatch, `${player.name} isn't in the current trade.`)
        return
      }
      await removePlayerFromDraft(dispatch, draft, location.fromTeamId, player)
      return
    }

    case 'show_trade': {
      const draft = requireDraft(dispatch, state)
      if (!draft) return
      await showTradeDraft(dispatch, state, draft)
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

    case 'open_trade':
      await handleOpenTrade(dispatch, state)
      return

    case 'entity_mention':
      await handleEntityMention(dispatch, state, parsed.phrases)
      return

    case 'unknown':
      bot(dispatch, 'I didn\'t understand that. Type "help" to see what I can do.')
      return
  }
}
