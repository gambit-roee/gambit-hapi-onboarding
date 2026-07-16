import { useEffect } from 'react'
import { loadInitialData } from './actions/actionLayer'
import { ChatWidget } from './components/ChatWidget'
import { Roster } from './components/Roster'
import { SalaryCapView } from './components/SalaryCapView'
import { TradeBuilder } from './components/TradeBuilder'
import { AppProvider, useAppDispatch, useAppState } from './state/appReducer'

function AppShell() {
  const state = useAppState()
  const dispatch = useAppDispatch()

  useEffect(() => {
    void loadInitialData(dispatch)
  }, [dispatch])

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
      <header className="app-header">
        <h1>Trade Machine</h1>
        <span className="muted">bball-gm.com · season 2026-27</span>
      </header>
      <main className="panels">
        <Roster />
        <div className="panels-col">
          <TradeBuilder />
          <SalaryCapView />
        </div>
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
