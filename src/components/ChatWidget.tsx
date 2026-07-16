import { useEffect, useRef, useState } from 'react'
import { cancelPendingSign, confirmPendingSign } from '../actions/actionLayer'
import { handleUserMessage } from '../chat/controller'
import { fmtMoney } from '../chat/templates'
import { useAppDispatch, useAppState } from '../state/appReducer'

// The confirmation card (plan/notes.md Architecture #6): the ONLY way a pending write
// action executes is the explicit Confirm button below — never free-text "yes".
function PendingCard() {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const pending = state.pendingAction
  if (!pending) return null
  return (
    <div className="pending-card">
      <strong>Confirm signing</strong>
      <p>
        {pending.playerName} — {pending.tierLabel}, {pending.years} yr{pending.years === 1 ? '' : 's'},{' '}
        {fmtMoney(pending.firstYearSalary)} first-year salary
      </p>
      <div className="pending-card-buttons">
        <button className="confirm" onClick={() => void confirmPendingSign(dispatch, pending, 'ui')}>
          Confirm
        </button>
        <button onClick={() => cancelPendingSign(dispatch, pending, 'ui')}>Cancel</button>
      </div>
    </div>
  )
}

export function ChatWidget() {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const feedRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight })
  }, [state.messages, state.pendingAction])

  async function send() {
    const text = input.trim()
    if (!text || busy) return
    setInput('')
    setBusy(true)
    try {
      await handleUserMessage(text, state, dispatch)
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside className="chat-widget">
      <header className="chat-header">Roee's gambit's onboard task</header>
      <div className="chat-feed" ref={feedRef}>
        {state.messages.length === 0 && (
          <div className="msg msg-bot">Hi! I'm the trade machine assistant. Type "help" to see what I can do.</div>
        )}
        {state.messages.map((m) => (
          <div key={m.id} className={`msg msg-${m.kind}`}>
            {m.text}
            {m.details && (
              <details>
                <summary>Details</summary>
                <pre>{m.details}</pre>
              </details>
            )}
          </div>
        ))}
        <PendingCard />
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Try "start a trade between the Celtics and the Lakers"'
          aria-label="Chat message"
        />
        <button type="submit" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </aside>
  )
}
