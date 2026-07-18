import type {
  DraftPick,
  Player,
  SalaryCapInfo,
  Team,
  TradeDraft,
  TradeSide,
  TradeValidationResult,
} from '../types/domain'

// Where an action originated. Both sources flow through the same events, so the chat
// feed narrates UI clicks and chat commands alike.
export type ActionSource = 'ui' | 'chat'

export type ChatMessageKind = 'user' | 'bot' | 'event' | 'error'

export interface ChatMessage {
  id: string
  kind: ChatMessageKind
  text: string
  // Structured details shown in an expandable section (used for unrecognized API errors —
  // the "show details, never guess a phrasing" fallback).
  details?: string
  timestamp: number
}

// State-changing actions waiting for an explicit UI confirmation click (guardrail —
// plan/notes.md Architecture #6): signing hits the mutating remote endpoint; committing a
// trade permanently alters the real site's stored league state.
export interface PendingSignAction {
  kind: 'sign_player'
  playerId: number
  playerName: string
  teamName: string
  tierLabel: string
  years: number
  firstYearSalary: number
  // Snapshot taken when the card was created; re-checked on confirm. If it no longer
  // matches, the action is cancelled and must be re-requested.
  snapshot: {
    signingStatus: Player['signingStatus']
    teamId: number
  }
}

export interface PendingCommitTradeAction {
  kind: 'commit_trade'
  // Snapshot of the draft at card creation; if the live draft changed by confirm time,
  // the commit is cancelled and must be re-requested.
  draft: TradeDraft
  summary: string
}

export type PendingAction = PendingSignAction | PendingCommitTradeAction

export interface TradeAssetRef {
  type: 'player' | 'pick'
  id: number
  label: string
}

// A single bare name in trade context is ambiguous ("add to the trade" vs. "just show me
// their info") — offered as an explicit two-way choice, resolved the same "any other reply
// discards it" way as pendingSuggestion, never guessed.
export interface PendingIntentChoice {
  player: Player
  raw: string
}

// "Side A is known (a player's own team), waiting for the other side" — deliberately NOT a
// change to TradeDraft's fixed two-team schema. Cleared once the real draft is built, or by
// clearing the trade, or replaced by naming a different single player before it resolves.
export interface PendingTradeSeed {
  teamId: number
  player: Player
}

export interface LastAddedAsset {
  fromTeamId: number
  asset: TradeAssetRef
}

export type AppEvent =
  | {
      type: 'INIT_DATA_LOADED'
      teams: Team[]
      players: Player[] // base API data
      effectivePlayers: Player[] // base + the site's local mutations applied
      salaryCap: SalaryCapInfo
      draftPicks: DraftPick[]
    }
  | { type: 'INIT_FAILED'; message: string }
  | { type: 'TEAM_SELECTED'; teamId: number; teamLabel: string; source: ActionSource }
  | { type: 'USER_MESSAGE'; text: string }
  | { type: 'BOT_MESSAGE'; text: string; details?: string; isError?: boolean }
  | { type: 'PENDING_SIGN_CREATED'; pending: PendingSignAction; source: ActionSource }
  | {
      type: 'PENDING_SIGN_CANCELLED'
      pending: PendingSignAction
      reason: 'user' | 'state_changed'
      explanation?: string
      source: ActionSource
    }
  | {
      type: 'PLAYER_SIGNED'
      pending: PendingSignAction
      refreshedPlayers: Player[]
      effectivePlayers: Player[]
      refreshedTeams: Team[]
      source: ActionSource
    }
  | { type: 'PENDING_COMMIT_CREATED'; pending: PendingCommitTradeAction; source: ActionSource }
  | {
      type: 'PENDING_COMMIT_CANCELLED'
      pending: PendingCommitTradeAction
      reason: 'user' | 'state_changed'
      source: ActionSource
    }
  | {
      type: 'TRADE_COMMITTED'
      summary: string
      effectivePlayers: Player[]
      source: ActionSource
    }
  | { type: 'SITE_CHANGED'; descriptions: string[]; effectivePlayers: Player[] }
  | {
      type: 'TRADE_STARTED'
      teamA: { id: number; label: string }
      teamB: { id: number; label: string }
      source: ActionSource
    }
  // Bare "trade" — opens the site's trade machine and enters the chat's trade context.
  | { type: 'TRADE_MACHINE_OPENED'; source: ActionSource }
  // A whole trade proposed in one message ("trade X and Y to Boston for Z") — builds the
  // complete draft atomically so narration and the stale-commit guard see one change.
  | {
      type: 'TRADE_PROPOSED'
      teamA: { id: number; label: string }
      teamB: { id: number; label: string }
      sides: [TradeSide, TradeSide]
      summary: string
      source: ActionSource
    }
  | {
      type: 'TRADE_ASSET_ADDED'
      fromTeamId: number
      fromTeamLabel: string
      toTeamLabel: string
      asset: TradeAssetRef
      source: ActionSource
    }
  | {
      type: 'TRADE_ASSET_REMOVED'
      fromTeamId: number
      asset: TradeAssetRef
      source: ActionSource
    }
  | { type: 'TRADE_VALIDATED'; result: TradeValidationResult; source: ActionSource }
  | { type: 'TRADE_CLEARED'; source: ActionSource }
  // A "did you mean …?" offer: the corrected sentence the user can accept by replying "yes".
  // Cleared by ANY next message (accepting runs it; anything else discards it).
  | { type: 'SUGGESTION_OFFERED'; corrected: string }
  | { type: 'SUGGESTION_CLEARED' }
  // A single bare player name in trade context is ambiguous ("add to the trade" vs. "just
  // show me their info") — offered as an explicit two-way choice, same "any other reply
  // discards it" convention as SUGGESTION_OFFERED/CLEARED.
  | { type: 'INTENT_CHOICE_OFFERED'; choice: PendingIntentChoice }
  | { type: 'INTENT_CHOICE_CLEARED' }
  // "Side A is known (a player's own team), waiting for the other side" — a single bare
  // player name starting a trade with no draft open yet.
  | { type: 'TRADE_SEED_STARTED'; seed: PendingTradeSeed; source: ActionSource }
  | { type: 'TRADE_SEED_CLEARED' }
  // A player was uniquely resolved (view card, draft add, or the intent-choice ask) —
  // enables pronoun-style references ("remove him") to the most recently discussed player.
  | { type: 'PLAYER_MENTIONED'; player: Player }
  // Projection of the draft into the real site's trade builder (siteDriver). Failure is
  // fail-loud: the reducer appends a visible error line; chat state itself never rolls back.
  | { type: 'SITE_BUILDER_SYNC_STARTED' }
  | { type: 'SITE_BUILDER_SYNCED' }
  | { type: 'SITE_BUILDER_SYNC_FAILED'; reason: string }

export interface AppState {
  loading: boolean
  loadError: string | null
  teams: Team[]
  // Raw API data; `players` is the effective view (base + the site's local mutations),
  // which is what the gazetteer, templates, and trade logic all read.
  basePlayers: Player[]
  players: Player[]
  salaryCap: SalaryCapInfo | null
  draftPicks: DraftPick[]
  selectedTeamId: number | null
  tradeDraft: TradeDraft | null
  pendingAction: PendingAction | null
  messages: ChatMessage[]
  // Whether the real site's trade builder currently reflects the draft (siteDriver replay).
  siteSync: 'synced' | 'syncing' | 'failed'
  // Outstanding "did you mean …?" corrected sentence, accepted by replying "yes".
  pendingSuggestion: string | null
  // Conversational focus. The chat is in TRADE CONTEXT when this is 'trade' OR a draft
  // exists — bare entity names then read as trade assets instead of view requests.
  chatFocus: 'trade' | null
  // Outstanding "trade or info?" ask for a single bare player name in trade context.
  // Resolved by the next message; any non-matching reply discards it (pendingSuggestion
  // convention).
  pendingIntentChoice: PendingIntentChoice | null
  // "Side A is known, waiting for the other side" — set when a single player starts a
  // trade with no draft open yet. Cleared once the real draft is built, by clearing the
  // trade, or replaced by naming a different single player before it resolves.
  pendingTradeSeed: PendingTradeSeed | null
  // The most recently uniquely-resolved player — enables pronoun references ("remove him").
  lastMentionedPlayer: Player | null
  // The most recently added draft asset — powers plain "undo"/"remove that" and one-message
  // corrections ("no, I meant X"). Cleared on removal or a fresh/cleared trade.
  lastAddedAsset: LastAddedAsset | null
}

export const initialState: AppState = {
  loading: true,
  loadError: null,
  teams: [],
  basePlayers: [],
  players: [],
  salaryCap: null,
  draftPicks: [],
  selectedTeamId: null,
  tradeDraft: null,
  pendingAction: null,
  messages: [],
  siteSync: 'synced',
  pendingSuggestion: null,
  chatFocus: null,
  pendingIntentChoice: null,
  pendingTradeSeed: null,
  lastMentionedPlayer: null,
  lastAddedAsset: null,
}
