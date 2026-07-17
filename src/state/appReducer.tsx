// The single shared state: one reducer, one context. Dispatching a domain event both
// updates app state and appends its narration line, so the chat feed and the main UI
// can never disagree (plan/notes.md Architecture #1, decision #4).

import { createContext, useContext, useReducer, type Dispatch, type ReactNode } from 'react'
import type { TradeDraft, TradeSide } from '../types/domain'
import { narrate } from '../chat/narrator'
import { initialState, type AppEvent, type AppState, type ChatMessage } from './types'

let messageSeq = 0
function makeMessage(kind: ChatMessage['kind'], text: string, details?: string): ChatMessage {
  messageSeq += 1
  return { id: `m${messageSeq}`, kind, text, details, timestamp: Date.now() }
}

function withNarration(state: AppState, event: AppEvent): ChatMessage[] {
  const text = narrate(event)
  return text ? [...state.messages, makeMessage('event', text)] : state.messages
}

function updateSide(draft: TradeDraft, teamId: number, fn: (side: TradeSide) => TradeSide): TradeDraft {
  return {
    ...draft,
    lastValidation: null, // any change invalidates the previous validation
    sides: draft.sides.map((s) => (s.teamId === teamId ? fn(s) : s)) as TradeDraft['sides'],
  }
}

export function appReducer(state: AppState, event: AppEvent): AppState {
  switch (event.type) {
    case 'INIT_DATA_LOADED':
      return {
        ...state,
        loading: false,
        loadError: null,
        teams: event.teams,
        basePlayers: event.players,
        players: event.effectivePlayers,
        salaryCap: event.salaryCap,
        draftPicks: event.draftPicks,
        selectedTeamId: state.selectedTeamId ?? event.teams[0]?.id ?? null,
      }
    case 'INIT_FAILED':
      return { ...state, loading: false, loadError: event.message }
    case 'TEAM_SELECTED':
      return { ...state, selectedTeamId: event.teamId, messages: withNarration(state, event) }
    case 'USER_MESSAGE':
      return { ...state, messages: [...state.messages, makeMessage('user', event.text)] }
    case 'BOT_MESSAGE':
      return {
        ...state,
        messages: [
          ...state.messages,
          makeMessage(event.isError ? 'error' : 'bot', event.text, event.details),
        ],
      }
    case 'PENDING_SIGN_CREATED':
      return { ...state, pendingAction: event.pending, messages: withNarration(state, event) }
    case 'PENDING_SIGN_CANCELLED':
      return { ...state, pendingAction: null, messages: withNarration(state, event) }
    case 'PLAYER_SIGNED':
      return {
        ...state,
        pendingAction: null,
        basePlayers: event.refreshedPlayers,
        players: event.effectivePlayers,
        teams: event.refreshedTeams,
        messages: withNarration(state, event),
      }
    case 'PENDING_COMMIT_CREATED':
      return { ...state, pendingAction: event.pending, messages: withNarration(state, event) }
    case 'PENDING_COMMIT_CANCELLED':
      return { ...state, pendingAction: null, messages: withNarration(state, event) }
    case 'TRADE_COMMITTED':
      return {
        ...state,
        pendingAction: null,
        tradeDraft: null,
        chatFocus: null, // the trade conversation is over
        players: event.effectivePlayers,
        messages: withNarration(state, event),
      }
    case 'SITE_CHANGED':
      return { ...state, players: event.effectivePlayers, messages: withNarration(state, event) }
    case 'TRADE_STARTED':
      return {
        ...state,
        tradeDraft: {
          sides: [
            { teamId: event.teamA.id, playersOut: [], picksOut: [] },
            { teamId: event.teamB.id, playersOut: [], picksOut: [] },
          ],
          lastValidation: null,
        },
        messages: withNarration(state, event),
      }
    case 'TRADE_MACHINE_OPENED':
      return { ...state, chatFocus: 'trade', messages: withNarration(state, event) }
    case 'TRADE_PROPOSED':
      return {
        ...state,
        tradeDraft: { sides: event.sides, lastValidation: null },
        pendingTradeSeed: null, // the real two-sided draft now exists — the seed is spent
        messages: withNarration(state, event),
      }
    case 'TRADE_ASSET_ADDED': {
      if (!state.tradeDraft) return state
      const draft = updateSide(state.tradeDraft, event.fromTeamId, (side) =>
        event.asset.type === 'player'
          ? { ...side, playersOut: [...new Set([...side.playersOut, event.asset.id])] }
          : { ...side, picksOut: [...new Set([...side.picksOut, event.asset.id])] },
      )
      return {
        ...state,
        tradeDraft: draft,
        lastAddedAsset: { fromTeamId: event.fromTeamId, asset: event.asset },
        messages: withNarration(state, event),
      }
    }
    case 'TRADE_ASSET_REMOVED': {
      if (!state.tradeDraft) return state
      const draft = updateSide(state.tradeDraft, event.fromTeamId, (side) =>
        event.asset.type === 'player'
          ? { ...side, playersOut: side.playersOut.filter((id) => id !== event.asset.id) }
          : { ...side, picksOut: side.picksOut.filter((id) => id !== event.asset.id) },
      )
      return { ...state, tradeDraft: draft, lastAddedAsset: null, messages: withNarration(state, event) }
    }
    case 'TRADE_VALIDATED': {
      if (!state.tradeDraft) return state
      return {
        ...state,
        tradeDraft: { ...state.tradeDraft, lastValidation: event.result },
        messages: withNarration(state, event),
      }
    }
    case 'TRADE_CLEARED':
      return {
        ...state,
        tradeDraft: null,
        chatFocus: null,
        pendingTradeSeed: null,
        lastAddedAsset: null,
        messages: withNarration(state, event),
      }
    case 'SUGGESTION_OFFERED':
      return { ...state, pendingSuggestion: event.corrected }
    case 'SUGGESTION_CLEARED':
      return { ...state, pendingSuggestion: null }
    case 'INTENT_CHOICE_OFFERED':
      return { ...state, pendingIntentChoice: event.choice }
    case 'INTENT_CHOICE_CLEARED':
      return { ...state, pendingIntentChoice: null }
    case 'TRADE_SEED_STARTED':
      return { ...state, pendingTradeSeed: event.seed, chatFocus: 'trade', messages: withNarration(state, event) }
    case 'TRADE_SEED_CLEARED':
      return { ...state, pendingTradeSeed: null }
    case 'PLAYER_MENTIONED':
      return { ...state, lastMentionedPlayer: event.player }
    case 'SITE_BUILDER_SYNC_STARTED':
      return { ...state, siteSync: 'syncing' }
    case 'SITE_BUILDER_SYNCED':
      return { ...state, siteSync: 'synced' }
    case 'SITE_BUILDER_SYNC_FAILED':
      return {
        ...state,
        siteSync: 'failed',
        messages: [
          ...state.messages,
          makeMessage(
            'error',
            `I couldn't operate the site's trade builder (${event.reason}). ` +
              'Your chat-side trade is intact, but the site view may be out of sync — it will retry on the next change.',
          ),
        ],
      }
    default:
      return state
  }
}

const StateContext = createContext<AppState | null>(null)
const DispatchContext = createContext<Dispatch<AppEvent> | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(appReducer, initialState)
  return (
    <StateContext.Provider value={state}>
      <DispatchContext.Provider value={dispatch}>{children}</DispatchContext.Provider>
    </StateContext.Provider>
  )
}

export function useAppState(): AppState {
  const state = useContext(StateContext)
  if (!state) throw new Error('useAppState must be used inside AppProvider')
  return state
}

export function useAppDispatch(): Dispatch<AppEvent> {
  const dispatch = useContext(DispatchContext)
  if (!dispatch) throw new Error('useAppDispatch must be used inside AppProvider')
  return dispatch
}
