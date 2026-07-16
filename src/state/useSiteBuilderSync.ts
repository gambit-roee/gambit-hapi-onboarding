// Projects the chat's trade draft into the REAL site's trade builder. A state subscriber,
// not per-action wiring: watching tradeDraft.sides covers propose/add/remove/clear (and the
// post-commit reset) without touching the action layer. Replays are debounced, serialized
// latest-wins by the driver, and fail-loud via SITE_BUILDER_SYNC_FAILED.

import { useEffect, useRef, type Dispatch } from 'react'
import { draftToPlan, syncBuilder } from '../services/siteDriver'
import type { AppEvent, AppState } from './types'

// The last draft shape the builder is known to reflect. Module-level so the commit flow
// (which leaves the builder clean via the site's own button) can mark it without a replay.
let lastSyncedKey: string | null = null

export function markBuilderSynced(key: string | null): void {
  lastSyncedKey = key
}

export function draftSidesKey(draft: AppState['tradeDraft']): string | null {
  return draft ? JSON.stringify(draft.sides) : null
}

const REPLAY_DEBOUNCE_MS = 250

export function useSiteBuilderSync(state: AppState, dispatch: Dispatch<AppEvent>): void {
  const stateRef = useRef(state)
  stateRef.current = state
  const sidesKey = draftSidesKey(state.tradeDraft)

  useEffect(() => {
    if (state.loading) return
    if (sidesKey === lastSyncedKey) return // the builder already shows this draft
    const timer = setTimeout(() => {
      void (async () => {
        const current = stateRef.current
        dispatch({ type: 'SITE_BUILDER_SYNC_STARTED' })
        try {
          const plan = current.tradeDraft
            ? draftToPlan(current.tradeDraft, {
                players: current.players,
                draftPicks: current.draftPicks,
                teams: current.teams,
              })
            : null
          const result = await syncBuilder(plan)
          if (result === 'applied') {
            markBuilderSynced(draftSidesKey(current.tradeDraft))
            dispatch({ type: 'SITE_BUILDER_SYNCED' })
          }
          // 'superseded': a newer draft is being applied — that call reports the outcome.
        } catch (err) {
          dispatch({
            type: 'SITE_BUILDER_SYNC_FAILED',
            reason: err instanceof Error ? err.message : String(err),
          })
        }
      })()
    }, REPLAY_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [dispatch, state.loading, sidesKey])
}
