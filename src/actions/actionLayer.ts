// The shared Action Layer (plan/notes.md Architecture #1). Both the UI components and the
// chat controller call these functions — never the API client directly — so validation,
// guardrails, and event dispatch exist in exactly one place.

import type { Dispatch } from 'react'
import { ApiError, bballGmClient } from '../services/bballGmClient'
import {
  acknowledgeExternalWrite,
  applySiteStateToPlayers,
  applyTradeToSite,
  readSiteState,
  recordSigningOnSite,
  reloadSiteFrame,
} from '../services/siteBridge'
import {
  applyPlanToBuilder,
  commitViaSiteButton,
  draftToPlan,
  DriverError,
  hasSiteWindow,
  markBuilderSynced,
  seedTradeSide,
  showPlayerOnSite,
  showPlayersOnSite,
  showSalaryCapOnSite,
  showTeamOnSite,
  showTeamsOnSite,
  showTradeMachineOnSite,
  syncBuilder,
} from '../services/siteDriver'
import * as templates from '../chat/templates'
import type {
  ContractTier,
  DraftPick,
  Player,
  Team,
  TradeDraft,
  TradeValidationRequest,
} from '../types/domain'
import type {
  ActionSource,
  AppEvent,
  PendingCommitTradeAction,
  PendingSignAction,
  TradeAssetRef,
} from '../state/types'

type AppDispatch = Dispatch<AppEvent>

function reportError(dispatch: AppDispatch, err: unknown): void {
  const normalized =
    err instanceof ApiError
      ? { code: err.code, message: err.message, details: err.details }
      : { code: 'unexpected', message: err instanceof Error ? err.message : String(err), details: null }
  const { text, details } = templates.apiError(normalized)
  dispatch({ type: 'BOT_MESSAGE', text, details, isError: true })
}

// Base players + the site's local mutations = what the real site actually displays.
// If the site's stored data is unreadable, fall back to base data and tell the user.
function effectiveView(dispatch: AppDispatch, players: Player[], teams: Team[]): Player[] {
  try {
    return applySiteStateToPlayers(players, teams, readSiteState())
  } catch (err) {
    reportError(dispatch, err)
    return players
  }
}

export async function loadInitialData(dispatch: AppDispatch): Promise<void> {
  try {
    const [teams, players, salaryCap, draftPicks] = await Promise.all([
      bballGmClient.getTeams(),
      bballGmClient.getPlayers(),
      bballGmClient.getSalaryCap(),
      bballGmClient.getDraftPicks(),
    ])
    dispatch({
      type: 'INIT_DATA_LOADED',
      teams,
      players,
      effectivePlayers: effectiveView(dispatch, players, teams),
      salaryCap,
      draftPicks,
    })
  } catch (err) {
    dispatch({
      type: 'INIT_FAILED',
      message: err instanceof ApiError ? err.message : 'Failed to load league data.',
    })
  }
}

export function selectTeam(dispatch: AppDispatch, team: Team, source: ActionSource): void {
  dispatch({ type: 'TEAM_SELECTED', teamId: team.id, teamLabel: templates.teamLabel(team), source })
}

// --- Signing (the one write action against the API — guarded by a confirmation card) ---

// Does NOT execute the signing. It resolves real numbers and creates a pending card;
// only an explicit UI confirmation click runs confirmPendingSign.
export function requestSignPlayer(
  dispatch: AppDispatch,
  player: Player,
  tier: ContractTier,
  source: ActionSource,
): void {
  const pending: PendingSignAction = {
    kind: 'sign_player',
    playerId: player.id,
    playerName: player.name,
    teamName: player.teamName,
    tierLabel: tier.label,
    years: tier.maxYears,
    firstYearSalary: tier.firstYearSalary,
    snapshot: { signingStatus: player.signingStatus, teamId: player.teamId },
  }
  dispatch({ type: 'PENDING_SIGN_CREATED', pending, source })
}

export async function confirmPendingSign(
  dispatch: AppDispatch,
  pending: PendingSignAction,
  source: ActionSource,
): Promise<void> {
  try {
    // Re-fetch before executing: if the player's situation changed while the card was
    // open, cancel and require a fresh request (plan/notes.md Architecture #6, step 4).
    const current = await bballGmClient.getPlayer(pending.playerId)
    if (
      current.signingStatus !== pending.snapshot.signingStatus ||
      current.teamId !== pending.snapshot.teamId
    ) {
      dispatch({
        type: 'PENDING_SIGN_CANCELLED',
        pending,
        reason: 'state_changed',
        explanation:
          current.signingStatus === 'active'
            ? `they are now under contract with the ${current.teamName}.`
            : 'their team or status changed since the request.',
        source,
      })
      return
    }
    const signed = await bballGmClient.signPlayer(pending.playerId, {
      years: pending.years,
      firstYearSalary: pending.firstYearSalary,
    })
    // Record the signing in the site's own localStorage (like the site does itself) so
    // its UI shows it after reload. A schema failure here must not undo the API signing.
    try {
      recordSigningOnSite({
        playerId: pending.playerId,
        playerName: pending.playerName,
        originalTeamId: pending.snapshot.teamId,
        signingTeamId: signed.teamId ?? pending.snapshot.teamId,
        salary: pending.firstYearSalary,
        contractYears: pending.years,
        contractType: pending.tierLabel,
      })
    } catch (err) {
      reportError(dispatch, err)
    }
    const [refreshedPlayers, refreshedTeams] = await Promise.all([
      bballGmClient.getPlayers(),
      bballGmClient.getTeams(),
    ])
    dispatch({
      type: 'PLAYER_SIGNED',
      pending,
      refreshedPlayers,
      effectivePlayers: effectiveView(dispatch, refreshedPlayers, refreshedTeams),
      refreshedTeams,
      source,
    })
    reloadSiteFrame()
  } catch (err) {
    dispatch({ type: 'PENDING_SIGN_CANCELLED', pending, reason: 'user', source })
    reportError(dispatch, err)
  }
}

export function cancelPendingSign(
  dispatch: AppDispatch,
  pending: PendingSignAction,
  source: ActionSource,
): void {
  dispatch({ type: 'PENDING_SIGN_CANCELLED', pending, reason: 'user', source })
}

export async function fetchContractOptions(dispatch: AppDispatch, player: Player) {
  try {
    return await bballGmClient.getContractOptions(player.id)
  } catch (err) {
    reportError(dispatch, err)
    return null
  }
}

// --- Site view projection: read queries navigate the REAL site to the matching page. ---
// Silent no-op when no site frame is registered (tests, boot); a registered-but-failing
// drive reports one loud error line. Returns whether the site was actually navigated.

async function runSiteView(dispatch: AppDispatch, run: () => Promise<void>): Promise<boolean> {
  if (!hasSiteWindow()) return false
  try {
    await run()
    return true
  } catch (err) {
    const detail = err instanceof DriverError ? ` (${err.message})` : ''
    dispatch({
      type: 'BOT_MESSAGE',
      text: `I couldn't show that on the site${detail} — the answer above is still correct.`,
      isError: true,
    })
    return false
  }
}

export function viewTeamsOnSite(dispatch: AppDispatch): Promise<boolean> {
  return runSiteView(dispatch, showTeamsOnSite)
}

export function viewTeamOnSite(
  dispatch: AppDispatch,
  team: Team,
  probePlayers: string[],
): Promise<boolean> {
  return runSiteView(dispatch, () =>
    showTeamOnSite({ id: team.id, abbreviation: team.abbreviation, name: team.name }, probePlayers),
  )
}

export function viewPlayerOnSite(dispatch: AppDispatch, playerName: string): Promise<boolean> {
  return runSiteView(dispatch, () => showPlayerOnSite(playerName))
}

export function viewPlayersOnSite(dispatch: AppDispatch, freeAgentsOnly: boolean): Promise<boolean> {
  return runSiteView(dispatch, () => showPlayersOnSite(freeAgentsOnly))
}

export function viewSalaryCapOnSite(dispatch: AppDispatch): Promise<boolean> {
  return runSiteView(dispatch, showSalaryCapOnSite)
}

export function viewTradeMachineOnSite(dispatch: AppDispatch): Promise<boolean> {
  return runSiteView(dispatch, showTradeMachineOnSite)
}

// Bare "trade": enter the chat's trade context (narrated once by the reducer).
export function openTradeMachine(dispatch: AppDispatch, source: ActionSource): void {
  dispatch({ type: 'TRADE_MACHINE_OPENED', source })
}

// A single bare player name starting a trade with no draft yet: side A is known (the
// player's own team), waiting for the other side. Sets the chat-side seed immediately and,
// best-effort, drives the real site to select team A + the player — a failure here is
// silent (nothing to narrate as an error over): the full applyPlanToBuilder replay fixes up
// the site view anyway once side B is named and the real TradeDraft is built.
export function startTradeSeed(
  dispatch: AppDispatch,
  team: Team,
  player: Player,
  source: ActionSource,
): void {
  dispatch({ type: 'TRADE_SEED_STARTED', seed: { teamId: team.id, player }, source })
  if (hasSiteWindow()) {
    seedTradeSide({ id: team.id, abbreviation: team.abbreviation, name: team.name }, player.name).catch(
      () => {
        // Best-effort only — the full applyPlanToBuilder replay fixes up the site view
        // once side B is known, so a failed seed here is never reported as an error.
      },
    )
  }
}

// "Show the trade" = re-project the draft into the site's builder (idempotent full replay,
// navigating back to the Trade Machine page).
export function viewTradeOnSite(
  dispatch: AppDispatch,
  draft: TradeDraft,
  ctx: { players: Player[]; draftPicks: DraftPick[]; teams: Team[] },
): Promise<boolean> {
  return runSiteView(dispatch, async () => {
    await syncBuilder(draftToPlan(draft, ctx))
  })
}

// --- Trade building (local state; legality always comes from /trades/validate) ---

export function startTrade(dispatch: AppDispatch, teamA: Team, teamB: Team, source: ActionSource): void {
  dispatch({
    type: 'TRADE_STARTED',
    teamA: { id: teamA.id, label: templates.teamLabel(teamA) },
    teamB: { id: teamB.id, label: templates.teamLabel(teamB) },
    source,
  })
}

// A fully-resolved one-message proposal (controller has already resolved every entity and
// routed each asset to its owner's side) — dispatches one atomic draft-building event.
export function proposeTrade(
  dispatch: AppDispatch,
  proposal: { teamA: Team; teamB: Team; sides: TradeDraft['sides']; summary: string },
  source: ActionSource,
): void {
  dispatch({
    type: 'TRADE_PROPOSED',
    teamA: { id: proposal.teamA.id, label: templates.teamLabel(proposal.teamA) },
    teamB: { id: proposal.teamB.id, label: templates.teamLabel(proposal.teamB) },
    sides: proposal.sides,
    summary: proposal.summary,
    source,
  })
}

export function addPlayerToTrade(
  dispatch: AppDispatch,
  player: Player,
  fromTeam: Team,
  toTeam: Team,
  source: ActionSource,
): void {
  const asset: TradeAssetRef = {
    type: 'player',
    id: player.id,
    label: `${player.name} (${templates.fmtMoney(player.salary)}/yr)`,
  }
  dispatch({
    type: 'TRADE_ASSET_ADDED',
    fromTeamId: fromTeam.id,
    fromTeamLabel: templates.teamLabel(fromTeam),
    toTeamLabel: templates.teamLabel(toTeam),
    asset,
    source,
  })
}

export function addPickToTrade(
  dispatch: AppDispatch,
  pick: DraftPick,
  fromTeam: Team,
  toTeam: Team,
  source: ActionSource,
): void {
  const asset: TradeAssetRef = {
    type: 'pick',
    id: pick.id,
    label: `${pick.currentTeamName} ${templates.pickLabel(pick)}`,
  }
  dispatch({
    type: 'TRADE_ASSET_ADDED',
    fromTeamId: fromTeam.id,
    fromTeamLabel: templates.teamLabel(fromTeam),
    toTeamLabel: templates.teamLabel(toTeam),
    asset,
    source,
  })
}

export function removeAssetFromTrade(
  dispatch: AppDispatch,
  fromTeamId: number,
  asset: TradeAssetRef,
  source: ActionSource,
): void {
  dispatch({ type: 'TRADE_ASSET_REMOVED', fromTeamId, asset, source })
}

export function clearTrade(dispatch: AppDispatch, source: ActionSource): void {
  dispatch({ type: 'TRADE_CLEARED', source })
}

// --- Committing a trade to the REAL site (guarded by a confirmation card) ---

// Does NOT execute the commit — creates the pending card; only an explicit UI
// confirmation click runs confirmPendingCommit.
export function requestCommitTrade(
  dispatch: AppDispatch,
  draft: TradeDraft,
  summary: string,
  source: ActionSource,
): void {
  const pending: PendingCommitTradeAction = { kind: 'commit_trade', draft, summary }
  dispatch({ type: 'PENDING_COMMIT_CREATED', pending, source })
}

export async function confirmPendingCommit(
  dispatch: AppDispatch,
  pending: PendingCommitTradeAction,
  currentDraft: TradeDraft | null,
  basePlayers: Player[],
  draftPicks: DraftPick[],
  teams: Team[],
  source: ActionSource,
): Promise<void> {
  // If the draft changed while the card was open, cancel and require a fresh request
  // (same guardrail as signing — plan/notes.md Architecture #6, step 4).
  if (!currentDraft || JSON.stringify(currentDraft) !== JSON.stringify(pending.draft)) {
    dispatch({ type: 'PENDING_COMMIT_CANCELLED', pending, reason: 'state_changed', source })
    return
  }
  const finishCommit = () =>
    dispatch({
      type: 'TRADE_COMMITTED',
      summary: pending.summary,
      effectivePlayers: effectiveView(dispatch, basePlayers, teams),
      source,
    })

  // Native path: replay the draft into the site's builder (idempotent — it should already
  // match) and click the site's own "Keep Trade". The site writes its storage and
  // re-renders live, so there is nothing to reload; we only re-baseline the poller so our
  // own commit isn't narrated back as site activity.
  try {
    await applyPlanToBuilder(draftToPlan(pending.draft, { players: basePlayers, draftPicks, teams }))
    await commitViaSiteButton()
    acknowledgeExternalWrite()
    markBuilderSynced(null) // the site cleared its builder — no reset replay needed
    finishCommit()
    return
  } catch (err) {
    if (!(err instanceof DriverError)) {
      dispatch({ type: 'PENDING_COMMIT_CANCELLED', pending, reason: 'user', source })
      reportError(dispatch, err)
      return
    }
    // DOM drift degrades UX (a reload), never breaks committing — fall through, loudly.
    dispatch({
      type: 'BOT_MESSAGE',
      text:
        `The site's trade builder couldn't be driven directly (${err.message}) — ` +
        "applying the trade through the site's stored data and reloading the view instead.",
    })
  }
  try {
    applyTradeToSite(pending.draft)
    markBuilderSynced(null)
    finishCommit()
    reloadSiteFrame()
  } catch (err) {
    dispatch({ type: 'PENDING_COMMIT_CANCELLED', pending, reason: 'user', source })
    reportError(dispatch, err)
  }
}

export function cancelPendingCommit(
  dispatch: AppDispatch,
  pending: PendingCommitTradeAction,
  source: ActionSource,
): void {
  dispatch({ type: 'PENDING_COMMIT_CANCELLED', pending, reason: 'user', source })
}

export function tradeDraftToRequest(draft: TradeDraft): TradeValidationRequest {
  const [a, b] = draft.sides
  return {
    teams: [
      {
        teamId: a.teamId,
        sendingPlayerIds: a.playersOut,
        receivingPlayerIds: b.playersOut,
        sendingPickIds: a.picksOut,
        receivingPickIds: b.picksOut,
      },
      {
        teamId: b.teamId,
        sendingPlayerIds: b.playersOut,
        receivingPlayerIds: a.playersOut,
        sendingPickIds: b.picksOut,
        receivingPickIds: a.picksOut,
      },
    ],
  }
}

// A POST, but read-only in effect — a pure legality check, so no confirmation card.
// Trade rules live upstream only; we never re-implement CBA logic locally (decision #2).
export async function validateTradeDraft(
  dispatch: AppDispatch,
  draft: TradeDraft,
  source: ActionSource,
): Promise<void> {
  try {
    const result = await bballGmClient.validateTrade(tradeDraftToRequest(draft))
    dispatch({ type: 'TRADE_VALIDATED', result, source })
  } catch (err) {
    reportError(dispatch, err)
  }
}
