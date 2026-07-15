import type {
  DraftPick,
  Player,
  SalaryCapInfo,
  Team,
  TradeDraft,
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

// A state-changing action waiting for an explicit UI confirmation click (guardrail —
// plan/notes.md Architecture #6). Only sign_player hits a mutating remote endpoint today.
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

export interface TradeAssetRef {
  type: 'player' | 'pick'
  id: number
  label: string
}

export type AppEvent =
  | {
      type: 'INIT_DATA_LOADED'
      teams: Team[]
      players: Player[]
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
      refreshedTeams: Team[]
      source: ActionSource
    }
  | {
      type: 'TRADE_STARTED'
      teamA: { id: number; label: string }
      teamB: { id: number; label: string }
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

export interface AppState {
  loading: boolean
  loadError: string | null
  teams: Team[]
  players: Player[]
  salaryCap: SalaryCapInfo | null
  draftPicks: DraftPick[]
  selectedTeamId: number | null
  tradeDraft: TradeDraft | null
  pendingAction: PendingSignAction | null
  messages: ChatMessage[]
}

export const initialState: AppState = {
  loading: true,
  loadError: null,
  teams: [],
  players: [],
  salaryCap: null,
  draftPicks: [],
  selectedTeamId: null,
  tradeDraft: null,
  pendingAction: null,
  messages: [],
}
