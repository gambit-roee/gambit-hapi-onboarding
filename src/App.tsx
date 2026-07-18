import { useEffect, useRef } from 'react'
import { loadInitialData } from './actions/actionLayer'
import { ChatWidget } from './components/ChatWidget'
import { SiteFrame } from './components/SiteFrame'
import { TradeTray } from './components/TradeTray'
import { applySiteStateToPlayers, readSiteState, subscribeSiteChanges } from './services/siteBridge'
import { teamLabel } from './chat/templates'
import { AppProvider, useAppDispatch, useAppState } from './state/appReducer'
import { useSiteBuilderSync } from './state/useSiteBuilderSync'

function AppShell() {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    void loadInitialData(dispatch)
  }, [dispatch])

  // Project every draft change into the real site's trade builder (chat → site sync).
  useSiteBuilderSync(state, dispatch)

  // Narrate changes the user makes directly in the real site's UI (site → chat sync).
  useEffect(() => {
    if (state.loading) return
    return subscribeSiteChanges(
      (changes) => {
        const current = stateRef.current
        let effectivePlayers = current.players
        try {
          effectivePlayers = applySiteStateToPlayers(
            current.basePlayers,
            current.teams,
            readSiteState(),
          )
        } catch {
          // schema mismatch — keep the previous view; the poller already reported it
        }
        dispatch({
          type: 'SITE_CHANGED',
          descriptions: changes.map((c) => c.description),
          effectivePlayers,
        })
      },
      {
        teamLabel: (id) => {
          const team = stateRef.current.teams.find((t) => t.id === id)
          return team ? teamLabel(team) : `team #${id}`
        },
        playerLabel: (id) =>
          stateRef.current.players.find((p) => p.id === id)?.name ?? `player #${id}`,
      },
    )
  }, [dispatch, state.loading])

  if (state.loading) return <div className="center-note">Loading league data from bball-gm.com…</div>
  if (state.loadError)
    return (
      <div className="center-note error">
        Couldn't load league data: {state.loadError}
        <br />
        <button onClick={() => window.location.reload()}>Retry</button>
      </div>
    )

  return (
    <div className="layout">
      <main className="site-area">
        <SiteFrame />
        <TradeTray />
      </main>
      <ChatWidget />
    </div>
  )
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  )
}
